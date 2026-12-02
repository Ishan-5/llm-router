import asyncio
import json
import logging
import httpx
import ipaddress
from urllib.parse import urlparse
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from fastapi import FastAPI, Header, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import func, String
from router.db import SessionLocal, RequestLog, ApiKey, AlertRule, AlertEvent, Team
from router.budgets import key_spend, month_start, team_spend
from router.config import ALLOWED_ORIGINS, METRICS_BASIC_PASSWORD, METRICS_BASIC_USER
from router.openai_compat import router as openai_compat_router
from router.routes.route import router as route_router
from router.routes.keys import router as keys_router
from router.routes.teams import router as teams_router
from router.routes.config import router as config_router
from router.routes.stats import router as stats_router
from router.routes.alerts import router as alerts_router
from router.routes.admin import router as admin_router
from router.routes.settings import router as settings_router
from router.routes.news import router as news_router
from router.routes.demo import router as demo_router
from router.routes.calculator import router as calculator_router
from router.routes.providers import router as providers_router
from router.metrics import PrometheusMiddleware, basic_auth_ok, metrics_response, set_model_info
from router.security import SecurityHeadersMiddleware

log = logging.getLogger("routewise")

# re-export for test patches that reference router.main.*
from router.routes.route import check_cache, get_tier, add_to_cache, call_with_failover  # noqa: F401

ALERT_COOLDOWN_SECONDS = 3600


def _check_and_fire_alerts():
    session = SessionLocal()
    try:
        rules = session.query(AlertRule).filter(AlertRule.is_active == True).all()
        if not rules:
            return
        now = datetime.utcnow()
        today_start = datetime.combine(now.date(), datetime.min.time())
        hour_ago = now - timedelta(hours=1)

        for rule in rules:
            if rule.last_fired_at and (now - rule.last_fired_at).total_seconds() < ALERT_COOLDOWN_SECONDS:
                continue
            breached = False
            payload = {"alert_type": rule.alert_type, "threshold": rule.threshold}

            if rule.alert_type == "daily_spend":
                key_ids = [k.id for k in session.query(ApiKey.id).filter(func.cast(ApiKey.user_id, String) == rule.user_id, ApiKey.is_active == True).all()]
                spent = float(session.query(func.sum(RequestLog.cost_usd)).filter(RequestLog.api_key_id.in_(key_ids), RequestLog.created_at >= today_start).scalar() or 0.0)
                payload["current_value"] = round(spent, 6)
                payload["message"] = f"Daily spend ${spent:.4f} exceeded threshold ${rule.threshold:.4f}"
                breached = spent >= rule.threshold

            elif rule.alert_type == "error_rate":
                key_ids = [k.id for k in session.query(ApiKey.id).filter(func.cast(ApiKey.user_id, String) == rule.user_id, ApiKey.is_active == True).all()]
                total = session.query(func.count(RequestLog.id)).filter(RequestLog.api_key_id.in_(key_ids), RequestLog.created_at >= hour_ago).scalar() or 0
                errors = session.query(func.count(RequestLog.id)).filter(RequestLog.api_key_id.in_(key_ids), RequestLog.created_at >= hour_ago, RequestLog.tier == "failed").scalar() or 0
                rate = (errors / total * 100) if total > 0 else 0.0
                payload["current_value"] = round(rate, 2)
                payload["message"] = f"Error rate {rate:.1f}% exceeded threshold {rule.threshold:.1f}%"
                breached = rate >= rule.threshold

            elif rule.alert_type == "latency":
                key_ids = [k.id for k in session.query(ApiKey.id).filter(func.cast(ApiKey.user_id, String) == rule.user_id, ApiKey.is_active == True).all()]
                avg_latency = float(session.query(func.avg(RequestLog.latency_ms)).filter(RequestLog.api_key_id.in_(key_ids), RequestLog.created_at >= hour_ago, RequestLog.tier != "failed").scalar() or 0.0)
                payload["current_value"] = round(avg_latency, 1)
                payload["message"] = f"Avg latency {avg_latency:.0f}ms exceeded threshold {rule.threshold:.0f}ms"
                breached = avg_latency >= rule.threshold

            elif rule.alert_type == "spend_spike":
                key_ids = [k.id for k in session.query(ApiKey.id).filter(func.cast(ApiKey.user_id, String) == rule.user_id, ApiKey.is_active == True).all()]
                if not key_ids:
                    continue
                last_hour = float(
                    session.query(func.sum(RequestLog.cost_usd))
                    .filter(RequestLog.api_key_id.in_(key_ids), RequestLog.created_at >= hour_ago)
                    .scalar()
                    or 0.0
                )
                baseline_start = now - timedelta(hours=24)
                prev_window_start = baseline_start
                prev_window_end = hour_ago
                prev_spend = float(
                    session.query(func.sum(RequestLog.cost_usd))
                    .filter(
                        RequestLog.api_key_id.in_(key_ids),
                        RequestLog.created_at >= prev_window_start,
                        RequestLog.created_at < prev_window_end,
                    )
                    .scalar()
                    or 0.0
                )
                baseline_hours = max(1.0, (prev_window_end - prev_window_start).total_seconds() / 3600)
                avg_hourly = prev_spend / baseline_hours
                # Threshold is percent above baseline (e.g. 100 => 2x baseline). If baseline is
                # near-zero, require a small absolute floor to avoid noisy fires on first dollars.
                limit = avg_hourly * (1.0 + (float(rule.threshold) / 100.0))
                floor = 0.01
                trigger_limit = max(limit, floor if avg_hourly <= 0 else limit)
                pct_above = ((last_hour - avg_hourly) / avg_hourly * 100.0) if avg_hourly > 0 else None
                payload["current_value"] = round(last_hour, 6)
                payload["baseline_hourly_usd"] = round(avg_hourly, 6)
                payload["percent_above_baseline"] = round(pct_above, 1) if pct_above is not None else None
                payload["message"] = (
                    f"Spend spike: ${last_hour:.4f} in last hour vs ${avg_hourly:.4f}/hr baseline"
                    + (f" ({pct_above:.0f}% above baseline, threshold {rule.threshold:.0f}%)" if pct_above is not None else f" (threshold {rule.threshold:.0f}%)")
                )
                breached = last_hour >= trigger_limit and (avg_hourly > 0 or last_hour >= floor)

            elif rule.alert_type == "spend_anomaly":
                # Unlike spend_spike (hourly, account-wide), this compares each
                # key and team's last 24h against its own prior 7-day daily
                # average. A single busy key stands out even when the rest of
                # the account is quiet.
                key_ids = [k.id for k in session.query(ApiKey.id).filter(func.cast(ApiKey.user_id, String) == rule.user_id, ApiKey.is_active == True).all()]
                if not key_ids:
                    continue
                last24_start = now - timedelta(hours=24)
                baseline_start = now - timedelta(days=8)
                baseline_end = now - timedelta(hours=24)
                targets = []
                keys = session.query(ApiKey).filter(func.cast(ApiKey.user_id, String) == rule.user_id, ApiKey.is_active == True).all()
                for k in keys:
                    last24 = float(key_spend(session, k.id, last24_start))
                    window = float(key_spend(session, k.id, baseline_start)) - float(key_spend(session, k.id, baseline_end))
                    targets.append({"scope": "key", "name": k.name or f"key {k.id}", "last24": last24, "baseline": window / 7.0})
                teams = session.query(Team).filter(func.cast(Team.user_id, String) == rule.user_id, Team.is_active == True).all()
                for t in teams:
                    last24 = float(team_spend(session, t.id, last24_start))
                    window = float(team_spend(session, t.id, baseline_start)) - float(team_spend(session, t.id, baseline_end))
                    targets.append({"scope": "team", "name": t.name, "last24": last24, "baseline": window / 7.0})

                candidates = [t for t in targets if t["baseline"] > 0 and t["last24"] >= 0.01]
                if not candidates:
                    continue
                for t in candidates:
                    t["ratio"] = t["last24"] / t["baseline"]
                worst = max(candidates, key=lambda t: t["ratio"])
                threshold_pct = float(rule.threshold)
                pct_above = (worst["ratio"] - 1) * 100
                breached = pct_above >= threshold_pct
                payload["scope"] = worst["scope"]
                payload["target"] = worst["name"]
                payload["last_24h_usd"] = round(worst["last24"], 6)
                payload["baseline_daily_usd"] = round(worst["baseline"], 6)
                payload["percent_above_baseline"] = round(pct_above, 1)
                payload["current_value"] = round(worst["last24"], 6)
                payload["message"] = (
                    f"Spend anomaly: {worst['scope']} '{worst['name']}' spent "
                    f"${worst['last24']:.2f} in the last 24h, {pct_above:.0f}% above its "
                    f"${worst['baseline']:.2f}/day 7-day baseline (threshold {threshold_pct:.0f}%)"
                )

            elif rule.alert_type == "budget_forecast":
                # threshold is a runway in days. Fire when any key or team budget
                # is already over its monthly cap, is projected to end the month
                # over it, or will run out within that many days.
                key_ids = [k.id for k in session.query(ApiKey.id).filter(func.cast(ApiKey.user_id, String) == rule.user_id, ApiKey.is_active == True).all()]
                if not key_ids:
                    continue
                lookback = now - timedelta(days=7)
                month = month_start(now)
                next_month = datetime(
                    month.year + (1 if month.month == 12 else 0),
                    1 if month.month == 12 else month.month + 1,
                    1,
                )
                days_remaining = max(0, (next_month - month).days - ((now - month).days + 1))

                targets = []
                keys = session.query(ApiKey).filter(func.cast(ApiKey.user_id, String) == rule.user_id, ApiKey.is_active == True).all()
                for k in keys:
                    if k.monthly_budget_usd is None:
                        continue
                    targets.append({
                        "scope": "key",
                        "name": k.name or f"key {k.id}",
                        "budget": float(k.monthly_budget_usd),
                        "spent": key_spend(session, k.id, month),
                        "recent": key_spend(session, k.id, lookback),
                    })
                teams = session.query(Team).filter(func.cast(Team.user_id, String) == rule.user_id, Team.is_active == True).all()
                for t in teams:
                    if t.monthly_budget_usd is None:
                        continue
                    targets.append({
                        "scope": "team",
                        "name": t.name,
                        "budget": float(t.monthly_budget_usd),
                        "spent": team_spend(session, t.id, month),
                        "recent": team_spend(session, t.id, lookback),
                    })
                if not targets:
                    continue

                for t in targets:
                    t["burn"] = float(t["recent"]) / 7.0
                    t["remaining"] = max(0.0, t["budget"] - t["spent"])
                    t["runway"] = (t["remaining"] / t["burn"]) if t["burn"] > 0 else None
                    t["projected"] = float(t["spent"]) + t["burn"] * days_remaining

                # Report the most urgent budget: already over, then projected
                # over, then the shortest runway.
                def _urgency(t):
                    return (
                        1 if t["spent"] >= t["budget"] else 0,
                        1 if t["projected"] > t["budget"] else 0,
                        -(t["runway"] if t["runway"] is not None else 1e9),
                    )

                worst = max(targets, key=_urgency)
                threshold_days = float(rule.threshold)
                breached = (
                    worst["spent"] >= worst["budget"]
                    or worst["projected"] > worst["budget"]
                    or (worst["runway"] is not None and worst["runway"] <= threshold_days)
                )
                label = f"{worst['scope']} '{worst['name']}'"
                if worst["spent"] >= worst["budget"]:
                    status = f"already used ${worst['spent']:.2f} of ${worst['budget']:.2f}"
                elif worst["projected"] > worst["budget"]:
                    status = f"projected ${worst['projected']:.2f} vs ${worst['budget']:.2f}"
                else:
                    runway_text = f"{worst['runway']:.1f}d" if worst["runway"] is not None else "unknown"
                    status = f"runway {runway_text} at ${worst['burn']:.4f}/day"
                payload["current_value"] = round(worst["runway"] if worst["runway"] is not None else 0.0, 1)
                payload["scope"] = worst["scope"]
                payload["target"] = worst["name"]
                payload["budget_usd"] = round(worst["budget"], 6)
                payload["spent_usd"] = round(worst["spent"], 6)
                payload["projected_month_end_usd"] = round(worst["projected"], 6)
                payload["daily_burn_usd"] = round(worst["burn"], 6)
                payload["runway_days"] = round(worst["runway"], 1) if worst["runway"] is not None else None
                payload["will_exceed_budget"] = bool(worst["projected"] > worst["budget"])
                payload["message"] = (
                    f"Budget forecast: {label} {status} "
                    f"(threshold {threshold_days:.0f} days runway)"
                )

            if breached:
                delivered = False
                status_code = None
                error = None
                try:
                    resp = httpx.post(rule.webhook_url, json=payload, timeout=5, follow_redirects=False)
                    status_code = resp.status_code if isinstance(resp.status_code, int) else None
                    delivered = bool(resp.is_success) if status_code is not None else False
                    if not delivered:
                        error = f"webhook returned HTTP {status_code}" if status_code is not None else "webhook returned no status"
                        log.warning("Webhook rejected alert for rule %s: %s", rule.id, error)
                    else:
                        rule.last_fired_at = now
                        log.info("Alert fired: %s for user %s", rule.alert_type, rule.user_id)
                except Exception as e:
                    error = str(e)
                    log.warning("Webhook delivery failed for rule %s: %s", rule.id, e)
                # Record the attempt whether or not delivery succeeded. A failed
                # webhook is exactly the thing a user needs to see in the feed,
                # and last_fired_at alone would hide it.
                session.add(AlertEvent(
                    rule_id=rule.id,
                    user_id=rule.user_id,
                    alert_type=rule.alert_type,
                    threshold=float(rule.threshold),
                    webhook_url=rule.webhook_url,
                    message=payload.get("message"),
                    payload=json.dumps(payload, default=str),
                    delivered=delivered,
                    status_code=status_code,
                    error=error,
                    fired_at=now,
                ))
                session.commit()
    except Exception as e:
        log.warning("Alert checker error: %s", e)
    finally:
        session.close()


# ThreadPoolExecutor for running blocking tasks in the background
executor = ThreadPoolExecutor()

# Lifespan event to preload ML models and start alert loop

@asynccontextmanager
async def lifespan(app):
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(name)s] %(levelname)s: %(message)s")
    try:
        import sys
        sys.path.insert(0, str(__import__('pathlib').Path(__file__).resolve().parent.parent / 'src'))
        from predict_difficulty import preload_models, _load
        preload_models()
        set_model_info(_load()[0].get("model_name", "unknown"))
        log.info("ML models loaded successfully")
    except Exception as e:
        log.warning("ML model preload failed: %s", e)

    async def _alert_loop():
        while True:
            await asyncio.sleep(300)
            try:
                loop = asyncio.get_event_loop()
                await loop.run_in_executor(executor, _check_and_fire_alerts)
            except Exception as e:
                log.warning("Alert loop error: %s", e)

    task = asyncio.create_task(_alert_loop())
    yield
    task.cancel()


app = FastAPI(lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"],
    allow_headers=["*"],
)

# Baseline security headers on every response, including 4xx/5xx and SSE.
# Sits inside PrometheusMiddleware (added next, so it stays outermost) but
# outside CORS, so CORS's own responses are covered too.
app.add_middleware(SecurityHeadersMiddleware)

# Added after CORS so it is the outermost layer and times the whole request.
app.add_middleware(PrometheusMiddleware)

app.include_router(openai_compat_router)
app.include_router(route_router)
app.include_router(keys_router)
app.include_router(teams_router)
app.include_router(config_router)
app.include_router(stats_router)
app.include_router(alerts_router)
app.include_router(admin_router)
app.include_router(settings_router)
app.include_router(news_router)
app.include_router(demo_router)
app.include_router(calculator_router)
app.include_router(providers_router)


@app.api_route("/health", methods=["GET", "HEAD"])
def health():
    return {"status": "ok"}


@app.get("/health/live")
def health_live():
    """Liveness: the process is up. Never touches a dependency."""
    return {"status": "ok"}


@app.get("/health/ready")
def health_ready(response: Response):
    """Readiness: the process can serve traffic (its database answers)."""
    from sqlalchemy import text
    checks = {}
    ready = True
    session = SessionLocal()
    try:
        session.execute(text("SELECT 1"))
        checks["database"] = "ok"
    except Exception as e:  # pragma: no cover - depends on the environment
        ready = False
        checks["database"] = f"error: {type(e).__name__}"
        log.warning("Readiness check failed: %s", e)
    finally:
        session.close()
    if not ready:
        response.status_code = 503
    return {"status": "ready" if ready else "not ready", "checks": checks}


@app.get("/metrics/prometheus")
def metrics_prometheus(authorization: str | None = Header(default=None)):
    """Prometheus text exposition. The JSON rollup stays at GET /metrics.

    Gated behind HTTP Basic only when METRICS_BASIC_USER is configured. Grafana
    Cloud's Metrics Endpoint integration will not scrape a URL that answers
    anonymous requests, so production sets the credentials and the scrape then
    has to authenticate; local runs and tests leave the gate off.
    """
    if METRICS_BASIC_USER and not basic_auth_ok(
        authorization, METRICS_BASIC_USER, METRICS_BASIC_PASSWORD
    ):
        raise HTTPException(
            status_code=401,
            detail="Metrics require HTTP Basic authentication",
            headers={"WWW-Authenticate": 'Basic realm="routewise-metrics"'},
        )
    return metrics_response()


@app.get("/metrics")
def metrics():
    from router.db import SessionLocal, RequestLog
    from router.circuit_breaker import get_all_stats
    from router.load_balancer import get_pool_stats
    from sqlalchemy import func
    from datetime import datetime, timedelta
    session = SessionLocal()
    try:
        now = datetime.utcnow()
        hour_ago = now - timedelta(hours=1)
        total = session.query(func.count(RequestLog.id)).scalar() or 0
        total_1h = session.query(func.count(RequestLog.id)).filter(RequestLog.created_at >= hour_ago).scalar() or 0
        errors_1h = session.query(func.count(RequestLog.id)).filter(RequestLog.created_at >= hour_ago, RequestLog.tier == "failed").scalar() or 0
        cache_hits_1h = session.query(func.count(RequestLog.id)).filter(RequestLog.created_at >= hour_ago, RequestLog.cache_hit == True).scalar() or 0
        avg_latency = float(session.query(func.avg(RequestLog.latency_ms)).filter(RequestLog.created_at >= hour_ago, RequestLog.tier != "failed").scalar() or 0)
        total_cost = float(session.query(func.sum(RequestLog.cost_usd)).scalar() or 0)
        tier_counts_1h = dict(session.query(RequestLog.tier, func.count(RequestLog.id)).filter(RequestLog.created_at >= hour_ago).group_by(RequestLog.tier).all())
        return {
            "requests_total": total,
            "requests_1h": total_1h,
            "errors_1h": errors_1h,
            "error_rate_1h_pct": round(errors_1h / total_1h * 100, 2) if total_1h else 0,
            "cache_hits_1h": cache_hits_1h,
            "cache_hit_rate_1h_pct": round(cache_hits_1h / total_1h * 100, 2) if total_1h else 0,
            "avg_latency_ms_1h": round(avg_latency, 1),
            "total_cost_usd": round(total_cost, 6),
            "tier_counts_1h": tier_counts_1h,
            "circuit_breakers": get_all_stats(),
            "key_pools": get_pool_stats(),
        }
    finally:
        session.close()
