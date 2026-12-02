import logging
from collections import defaultdict
from datetime import datetime, timedelta
import csv
import io

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import and_, case, func
from router.db import SessionLocal, RequestLog, ApiKey, UserSettings
from router.auth import require_api_key, require_any_auth
from router.budgets import budget_status, month_start
from router.config import MODEL_CONFIG
from router.auth import is_admin_user_id
from predict_difficulty import score_to_tier, predict_difficulty

router = APIRouter()
log = logging.getLogger("routewise")


def _team_breakdown(session, base_filter, frontier_cfg, limit=25):
    """Spend grouped by team tag, which is the thing a budget belongs to.

    The comparison is the same one /analytics uses at the top level: what these
    requests actually cost versus what the same tokens would have cost on the
    frontier tier. Cache hits log zero tokens and zero cost, so they contribute
    to neither side and cannot invent savings for a team.

    Groups are ordered by spend because the expensive team is the one someone
    will be asked about. The list is capped and the true count returned with it:
    tags are caller-supplied on a public endpoint, so the number of distinct
    values is not something this query should be allowed to grow without bound.
    """
    price_in = frontier_cfg["price_per_m_input"]
    price_out = frontier_cfg["price_per_m_output"]

    rows = (
        session.query(
            RequestLog.team_id,
            func.count(RequestLog.id),
            func.sum(RequestLog.cost_usd),
            func.sum(RequestLog.input_tokens),
            func.sum(RequestLog.output_tokens),
        )
        .filter(*base_filter)
        .group_by(RequestLog.team_id)
        .all()
    )
    cache_hits_by_team = dict(
        session.query(RequestLog.team_id, func.count(RequestLog.id))
        .filter(*base_filter, RequestLog.cache_hit == True)
        .group_by(RequestLog.team_id)
        .all()
    )

    teams = []
    for team_id, requests, cost, in_tok, out_tok in rows:
        cost = float(cost or 0.0)
        hypothetical = (
            (in_tok or 0) / 1_000_000 * price_in
            + (out_tok or 0) / 1_000_000 * price_out
        )
        teams.append({
            "team_id": team_id,
            "requests": int(requests or 0),
            "cost_usd": round(cost, 6),
            "hypothetical_cost_usd": round(hypothetical, 6),
            "saved_usd": round(max(0.0, hypothetical - cost), 6),
            "savings_pct": round((1 - cost / hypothetical) * 100, 1) if hypothetical > 0 else 0.0,
            "cache_hits": int(cache_hits_by_team.get(team_id, 0)),
        })

    teams.sort(key=lambda team: team["cost_usd"], reverse=True)
    return teams[:limit], len(teams)



def _auth_base_filter(auth, session):
    """Turn a require_any_auth identity into request-log filters.

    Returns None when the identity owns no keys, so callers can answer with an
    empty result instead of an unbounded query.
    """
    if auth["type"] == "api_key" and auth["record"]:
        return [RequestLog.api_key_id == auth["record"].id]
    key_ids = [
        k.id for k in session.query(ApiKey.id)
        .filter(ApiKey.user_id == auth["user_id"], ApiKey.is_active == True)
        .all()
    ]
    return [RequestLog.api_key_id.in_(key_ids)] if key_ids else None


@router.get("/logs")
def get_logs(
    limit: int = 50,
    team_id: str | None = None,
    feature_tag: str | None = None,
    tier: str | None = None,
    cache_hit: bool | None = None,
    budget_capped: bool | None = None,
    q: str | None = None,
    api_key: ApiKey = Depends(require_api_key),
):
    limit = max(1, min(limit, 100))
    session = SessionLocal()
    try:
        filters = [RequestLog.api_key_id == api_key.id]
        if team_id:
            filters.append(RequestLog.team_id == team_id)
        if feature_tag:
            filters.append(RequestLog.feature_tag == feature_tag)
        if tier:
            filters.append(RequestLog.tier == tier)
        if cache_hit is not None:
            filters.append(RequestLog.cache_hit == bool(cache_hit))
        if budget_capped is not None:
            filters.append(RequestLog.budget_capped == bool(budget_capped))
        if q and q.strip():
            filters.append(RequestLog.query.ilike(f"%{q.strip()[:120]}%"))
        rows = (
            session.query(RequestLog)
            .filter(*filters)
            .order_by(RequestLog.created_at.desc())
            .limit(limit)
            .all()
        )
        return [
            {
                "id": r.id, "query": r.query,
                "team_id": r.team_id, "feature_tag": r.feature_tag,
                "response": (r.response[:500] + "...") if r.response and len(r.response) > 500 else r.response,
                "tier": r.tier, "intended_tier": r.intended_tier, "model_id": r.model_id,
                "difficulty_score": r.difficulty_score, "input_tokens": r.input_tokens,
                "output_tokens": r.output_tokens, "cost_usd": r.cost_usd, "latency_ms": r.latency_ms,
                "cache_hit": r.cache_hit, "cache_similarity": r.cache_similarity,
                "fallback_used": r.fallback_used, "tokens_saved_usd": r.tokens_saved_usd,
                "budget_capped": bool(r.budget_capped), "budget_scope": r.budget_scope,
                "route_reason": r.route_reason,
                "llm_difficulty_score": r.llm_difficulty_score, "llm_predicted_tier": r.llm_predicted_tier,
                "feedback": r.feedback, "feedback_reason": r.feedback_reason,
                "expected_tier": r.expected_tier,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in rows
        ]
    finally:
        session.close()


@router.get("/export/logs.csv")
def export_logs_csv(
    limit: int = 1000,
    team_id: str | None = None,
    feature_tag: str | None = None,
    tier: str | None = None,
    cache_hit: bool | None = None,
    budget_capped: bool | None = None,
    q: str | None = None,
    api_key: ApiKey = Depends(require_api_key),
):
    """Export filtered request logs as CSV for audit/chargeback review."""
    limit = max(1, min(limit, 5000))
    session = SessionLocal()
    try:
        filters = [RequestLog.api_key_id == api_key.id]
        if team_id:
            filters.append(RequestLog.team_id == team_id)
        if feature_tag:
            filters.append(RequestLog.feature_tag == feature_tag)
        if tier:
            filters.append(RequestLog.tier == tier)
        if cache_hit is not None:
            filters.append(RequestLog.cache_hit == bool(cache_hit))
        if budget_capped is not None:
            filters.append(RequestLog.budget_capped == bool(budget_capped))
        if q and q.strip():
            filters.append(RequestLog.query.ilike(f"%{q.strip()[:120]}%"))
        rows = (
            session.query(RequestLog)
            .filter(*filters)
            .order_by(RequestLog.created_at.desc())
            .limit(limit)
            .all()
        )
        data = []
        for r in rows:
            query = r.query or ""
            data.append({
                "id": r.id,
                "created_at": r.created_at.isoformat() if r.created_at else "",
                "team_id": r.team_id or "",
                "feature_tag": r.feature_tag or "",
                "tier": r.tier or "",
                "intended_tier": r.intended_tier or "",
                "model_id": r.model_id or "",
                "difficulty_score": r.difficulty_score if r.difficulty_score is not None else "",
                "cost_usd": r.cost_usd if r.cost_usd is not None else "",
                "latency_ms": r.latency_ms if r.latency_ms is not None else "",
                "input_tokens": r.input_tokens if r.input_tokens is not None else "",
                "output_tokens": r.output_tokens if r.output_tokens is not None else "",
                "cache_hit": bool(r.cache_hit),
                "fallback_used": bool(r.fallback_used),
                "budget_capped": bool(r.budget_capped),
                "budget_scope": r.budget_scope or "",
                "route_reason": r.route_reason or "",
                "tokens_saved_usd": r.tokens_saved_usd if r.tokens_saved_usd is not None else "",
                "query": query[:500],
            })
        return _csv_response(
            "routewise-logs.csv",
            ["id", "created_at", "team_id", "feature_tag", "tier", "intended_tier", "model_id", "difficulty_score", "cost_usd", "latency_ms", "input_tokens", "output_tokens", "cache_hit", "fallback_used", "budget_capped", "budget_scope", "route_reason", "tokens_saved_usd", "query"],
            data,
        )
    finally:
        session.close()


@router.get("/logs/{log_id}")
def get_log_detail(log_id: int, api_key: ApiKey = Depends(require_api_key)):
    session = SessionLocal()
    try:
        r = session.query(RequestLog).filter(RequestLog.id == log_id, RequestLog.api_key_id == api_key.id).first()
        if not r:
            raise HTTPException(status_code=404, detail="Log entry not found")
        return {
            "id": r.id, "query": r.query, "response": r.response,
            "team_id": r.team_id, "feature_tag": r.feature_tag,
            "tier": r.tier, "intended_tier": r.intended_tier, "model_id": r.model_id,
            "difficulty_score": r.difficulty_score, "input_tokens": r.input_tokens,
            "output_tokens": r.output_tokens, "cost_usd": r.cost_usd, "latency_ms": r.latency_ms,
            "cache_hit": r.cache_hit, "cache_similarity": r.cache_similarity,
            "fallback_used": r.fallback_used, "tokens_saved_usd": r.tokens_saved_usd,
            "budget_capped": bool(r.budget_capped), "budget_scope": r.budget_scope,
            "route_reason": r.route_reason,
            "llm_difficulty_score": r.llm_difficulty_score, "llm_predicted_tier": r.llm_predicted_tier,
            "feedback": r.feedback, "feedback_reason": r.feedback_reason,
            "expected_tier": r.expected_tier,
            "created_at": r.created_at.isoformat() if r.created_at else None,
        }
    finally:
        session.close()


@router.get("/labeling/queue")
def labeling_queue(limit: int = 25, api_key: ApiKey = Depends(require_api_key)):
    """Requests worth reviewing, with the human tier correction next to them.

    Down-voted and unlabeled requests float to the top so the queue is a
    to-do list rather than another reverse-chronological log dump.
    """
    limit = max(1, min(limit, 100))
    session = SessionLocal()
    try:
        base = RequestLog.api_key_id == api_key.id
        total, labeled, agree = session.query(
            func.count(RequestLog.id),
            func.sum(case((RequestLog.expected_tier.isnot(None), 1), else_=0)),
            func.sum(case(
                (and_(RequestLog.expected_tier.isnot(None), RequestLog.expected_tier == RequestLog.tier), 1),
                else_=0,
            )),
        ).filter(base).first()
        total = int(total or 0)
        labeled = int(labeled or 0)
        agree = int(agree or 0)

        rows = (
            session.query(RequestLog)
            .filter(base)
            .order_by(
                case((RequestLog.feedback == "down", 0), else_=1),
                case((RequestLog.expected_tier.is_(None), 0), else_=1),
                RequestLog.created_at.desc(),
            )
            .limit(limit)
            .all()
        )
        items = [
            {
                "id": r.id,
                "query": r.query,
                "tier": r.tier,
                "intended_tier": r.intended_tier,
                "difficulty_score": r.difficulty_score,
                "cost_usd": r.cost_usd,
                "model_id": r.model_id,
                "feature_tag": r.feature_tag,
                "feedback": r.feedback,
                "feedback_reason": r.feedback_reason,
                "expected_tier": r.expected_tier,
                "route_reason": r.route_reason,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in rows
        ]
        return {
            "stats": {
                "requests_total": total,
                "labeled": labeled,
                "agrees": agree,
                "agreement_pct": round(agree / labeled * 100, 1) if labeled else None,
                "unlabeled": max(0, total - labeled),
            },
            "items": items,
        }
    finally:
        session.close()


@router.get("/stats")
def get_stats(api_key: ApiKey = Depends(require_api_key)):
    session = SessionLocal()
    try:
        is_admin = is_admin_user_id(api_key.user_id)
        base_filter = [] if is_admin else [RequestLog.api_key_id == api_key.id]

        total_requests = session.query(func.count(RequestLog.id)).filter(*base_filter).scalar() or 0
        tier_counts = dict(session.query(RequestLog.tier, func.count(RequestLog.id)).filter(*base_filter).group_by(RequestLog.tier).all())
        tier_costs = {
            tier: float(cost or 0.0)
            for tier, cost in session.query(RequestLog.tier, func.sum(RequestLog.cost_usd)).filter(*base_filter).group_by(RequestLog.tier).all()
            if tier
        }
        total_actual_cost = float(session.query(func.sum(RequestLog.cost_usd)).filter(*base_filter).scalar() or 0.0)
        cache_hits = session.query(func.count(RequestLog.id)).filter(RequestLog.cache_hit == True, *base_filter).scalar() or 0
        cache_hit_rate = (cache_hits / total_requests) if total_requests else 0.0
        fallback_count = session.query(func.count(RequestLog.id)).filter(RequestLog.fallback_used == True, *base_filter).scalar() or 0

        frontier_cfg = MODEL_CONFIG["frontier"]
        token_rows = session.query(RequestLog.input_tokens, RequestLog.output_tokens, RequestLog.created_at).filter(*base_filter).all()

        total_hypothetical_cost = 0.0
        hyp_by_day = defaultdict(float)
        for in_tok, out_tok, created_at in token_rows:
            hyp_cost = (
                (in_tok or 0) / 1_000_000 * frontier_cfg["price_per_m_input"]
                + (out_tok or 0) / 1_000_000 * frontier_cfg["price_per_m_output"]
            )
            total_hypothetical_cost += hyp_cost
            day = created_at.date().isoformat() if created_at else "unknown"
            hyp_by_day[day] += hyp_cost

        avg_latency_by_tier = {
            tier: float(avg) for tier, avg in
            session.query(RequestLog.tier, func.avg(RequestLog.latency_ms)).filter(
                *base_filter, RequestLog.cache_hit == False,
            ).group_by(RequestLog.tier).all()
            if tier and avg is not None
        }
        # Cache hits are excluded above. routes/route.py logs a hit against the
        # tier it WOULD have served from, with the near-instant lookup time, so
        # including them silently compared "model call + cache lookup" against
        # "model call" and made the chart unreadable as a tier comparison.
        # avg_latency_ms below stays request-weighted across everything served,
        # which is the number a user actually waits for.
        #
        # These figures are wall-clock provider time, not model capability: they
        # are dominated by provider queueing and 429 backoff. Groq's LPUs in
        # particular make the cheap tier look slower than the frontier tier, which
        # says nothing about answer quality and should not be read as if it did.
        cache_hit_latency_ms = float(
            session.query(func.avg(RequestLog.latency_ms)).filter(
                *base_filter, RequestLog.cache_hit == True,
            ).scalar() or 0.0
        )
        # Request-weighted mean across every logged request. Averaging the per-tier
        # means instead would over-weight a tier with only a handful of requests.
        avg_latency_ms = float(session.query(func.avg(RequestLog.latency_ms)).filter(*base_filter).scalar() or 0.0)
        daily_actual = session.query(func.date(RequestLog.created_at).label("day"), func.sum(RequestLog.cost_usd)).filter(*base_filter).group_by("day").order_by("day").all()
        daily_costs = [
            {"date": str(day), "actual_cost": float(actual or 0), "hypothetical_cost": hyp_by_day.get(str(day), 0.0)}
            for day, actual in daily_actual
        ]
        cache_savings_usd = float(session.query(func.sum(RequestLog.tokens_saved_usd)).filter(RequestLog.cache_hit == True, *base_filter).scalar() or 0.0)
        routing_savings_usd = max(0.0, round(total_hypothetical_cost - total_actual_cost, 6))
        total_savings_usd = round(cache_savings_usd + routing_savings_usd, 6)
        # Cache hits log 0 tokens and $0, so they contribute nothing to either
        # hypothetical or actual cost. The two savings components are therefore
        # disjoint, and the percentage is taken against hypothetical + cache
        # savings so it agrees with total_savings_usd above.
        savings_baseline = total_hypothetical_cost + cache_savings_usd
        savings_pct = round((1 - total_actual_cost / savings_baseline) * 100, 1) if savings_baseline > 0 else 0.0
        # A fallback is a *successful* answer served by another tier, so it must not
        # count against success. AllTiersFailedError rows are logged as tier
        # "failed" (see routes/route.py), which is the real failure signal.
        failed_count = session.query(func.count(RequestLog.id)).filter(RequestLog.tier == "failed", *base_filter).scalar() or 0
        success_rate_pct = round((total_requests - failed_count) / total_requests * 100, 1) if total_requests else 100.0
        quality_judged_count = session.query(func.count(RequestLog.id)).filter(*base_filter, RequestLog.quality_judged == True).scalar() or 0
        judged_quality_avg = float(session.query(func.avg(RequestLog.quality_score)).filter(*base_filter, RequestLog.quality_judged == True).scalar() or 0.0)
        feedback_counts = dict(session.query(RequestLog.feedback, func.count(RequestLog.id)).filter(*base_filter, RequestLog.feedback.in_(("up", "down"))).group_by(RequestLog.feedback).all())
        feedback_total = int(feedback_counts.get("up", 0) + feedback_counts.get("down", 0))

        label_rows = session.query(RequestLog.difficulty_score, RequestLog.llm_difficulty_score).filter(
            *base_filter, RequestLog.llm_difficulty_score.isnot(None),
            RequestLog.difficulty_score.isnot(None),
            RequestLog.cache_hit == False, RequestLog.tier != "web",
        ).all()
        tier_rank = {"cheap": 0, "mid": 1, "frontier": 2}
        labeled_count = len(label_rows)
        agree = under_routed = over_routed = 0
        score_diffs = []
        for ml_score, llm_score in label_rows:
            ml_tier = score_to_tier(ml_score, margin=1.0)[0]
            llm_tier = score_to_tier(llm_score, margin=1.0)[0]
            score_diffs.append(abs(ml_score - llm_score))
            if ml_tier == llm_tier:
                agree += 1
            elif tier_rank.get(ml_tier, 1) < tier_rank.get(llm_tier, 1):
                under_routed += 1  # ML routed cheaper than the LLM says it should have
            else:
                over_routed += 1  # ML routed more expensively than needed
        labeling = {
            "labeled_count": labeled_count,
            "agreement_pct": round(agree / labeled_count * 100, 1) if labeled_count else None,
            "under_routed": under_routed,
            "over_routed": over_routed,
            "under_routed_pct": round(under_routed / labeled_count * 100, 1) if labeled_count else None,
            "over_routed_pct": round(over_routed / labeled_count * 100, 1) if labeled_count else None,
            "mae": round(sum(score_diffs) / len(score_diffs), 4) if score_diffs else None,
        }

        return {
            "total_requests": total_requests, "tier_counts": tier_counts, "tier_costs": tier_costs,
            "total_actual_cost": total_actual_cost, "total_hypothetical_cost": total_hypothetical_cost,
            "cache_hit_rate": cache_hit_rate, "fallback_count": fallback_count,
            "failed_count": failed_count, "success_rate_pct": success_rate_pct,
            "avg_latency_by_tier": avg_latency_by_tier, "avg_latency_ms": round(avg_latency_ms, 1),
        "cache_hit_latency_ms": round(cache_hit_latency_ms, 1),
            "daily_costs": daily_costs,
            "cache_savings_usd": cache_savings_usd, "routing_savings_usd": routing_savings_usd,
            "total_savings_usd": total_savings_usd, "savings_pct": savings_pct,
            "quality_judged_count": quality_judged_count, "judged_quality_avg": round(judged_quality_avg, 4),
            "feedback_counts": {"up": int(feedback_counts.get("up", 0)), "down": int(feedback_counts.get("down", 0))},
            "feedback_total": feedback_total,
            "labeling": labeling,
            "is_global": is_admin,
        }
    finally:
        session.close()


@router.get("/analytics")
def get_analytics(api_key: ApiKey = Depends(require_api_key)):
    session = SessionLocal()
    try:
        base_filter = [RequestLog.api_key_id == api_key.id]
        total_requests = session.query(func.count(RequestLog.id)).filter(*base_filter).scalar() or 0
        tier_costs = dict(session.query(RequestLog.tier, func.sum(RequestLog.cost_usd)).filter(*base_filter).group_by(RequestLog.tier).all())
        model_costs = dict(session.query(RequestLog.model_id, func.sum(RequestLog.cost_usd)).filter(*base_filter).group_by(RequestLog.model_id).all())
        tier_tokens = {}
        for tier, in_tok, out_tok in session.query(RequestLog.tier, func.sum(RequestLog.input_tokens), func.sum(RequestLog.output_tokens)).filter(*base_filter).group_by(RequestLog.tier).all():
            tier_tokens[tier] = {"input": in_tok or 0, "output": out_tok or 0}
        daily_rows = session.query(func.date(RequestLog.created_at).label("day"), func.sum(RequestLog.cost_usd), func.count(RequestLog.id), func.avg(RequestLog.latency_ms)).filter(*base_filter).group_by("day").order_by(func.date(RequestLog.created_at).desc()).limit(30).all()
        daily = [{"date": str(day), "cost": float(cost or 0), "requests": count, "avg_latency": round(float(avg or 0), 1)} for day, cost, count, avg in reversed(daily_rows)]
        cache_hits = session.query(func.count(RequestLog.id)).filter(*base_filter, RequestLog.cache_hit == True).scalar() or 0
        cache_savings = float(session.query(func.sum(RequestLog.tokens_saved_usd)).filter(*base_filter, RequestLog.cache_hit == True).scalar() or 0.0)
        fallbacks = session.query(func.count(RequestLog.id)).filter(*base_filter, RequestLog.fallback_used == True).scalar() or 0
        latency_by_tier = dict(session.query(RequestLog.tier, func.avg(RequestLog.latency_ms)).filter(*base_filter).group_by(RequestLog.tier).all())
        top_expensive = session.query(RequestLog.id, RequestLog.query, RequestLog.tier, RequestLog.model_id, RequestLog.cost_usd, RequestLog.input_tokens, RequestLog.output_tokens, RequestLog.created_at, RequestLog.team_id).filter(*base_filter).order_by(RequestLog.cost_usd.desc()).limit(5).all()
        top_expensive_list = [{"id": r.id, "query": r.query[:100] + "..." if r.query and len(r.query) > 100 else r.query, "tier": r.tier, "model": r.model_id, "cost": float(r.cost_usd or 0), "tokens": (r.input_tokens or 0) + (r.output_tokens or 0), "team_id": r.team_id, "created_at": r.created_at.isoformat() if r.created_at else None} for r in top_expensive]
        total_cost = float(session.query(func.sum(RequestLog.cost_usd)).filter(*base_filter).scalar() or 0.0)
        frontier_cfg = MODEL_CONFIG["frontier"]
        token_rows = session.query(RequestLog.input_tokens, RequestLog.output_tokens).filter(*base_filter).all()
        hypothetical = sum((in_tok or 0) / 1_000_000 * frontier_cfg["price_per_m_input"] + (out_tok or 0) / 1_000_000 * frontier_cfg["price_per_m_output"] for in_tok, out_tok in token_rows)
        teams, team_count = _team_breakdown(session, base_filter, frontier_cfg)
        budget = budget_status(api_key, session)
        downgraded = (
            session.query(func.count(RequestLog.id))
            .filter(
                *base_filter,
                RequestLog.created_at >= month_start(),
                RequestLog.budget_capped == True,
            )
            .scalar()
            or 0
        )

        # Forecast: recent burn rate -> projected month-end spend/runway. Uses the
        # last 7 days (or less if the key is new) so a quiet first week doesn't
        # understate a busy current day.
        now = datetime.utcnow()
        lookback_days = 7
        since = now - timedelta(days=lookback_days)
        recent_rows = (
            session.query(func.date(RequestLog.created_at).label("day"), func.sum(RequestLog.cost_usd))
            .filter(*base_filter, RequestLog.created_at >= since)
            .group_by("day")
            .all()
        )
        by_day = {str(day): float(cost or 0) for day, cost in recent_rows}
        recent_daily = []
        for i in range(lookback_days - 1, -1, -1):
            day = (now.date() - timedelta(days=i)).isoformat()
            recent_daily.append({"date": day, "cost": round(by_day.get(day, 0.0), 6)})
        recent_total = sum(d["cost"] for d in recent_daily)
        active_days = max(1, len([d for d in recent_daily if d["cost"] > 0]) or 1)
        # Use elapsed days in window for burn rate, but never below 1.
        elapsed_window_days = max(1.0, min(lookback_days, (now - since).total_seconds() / 86400))
        daily_burn = recent_total / elapsed_window_days
        month = month_start(now)
        next_month = datetime(month.year + (1 if month.month == 12 else 0), 1 if month.month == 12 else month.month + 1, 1)
        days_in_month = (next_month - month).days
        day_of_month = (now - month).days + 1
        days_remaining = max(0, days_in_month - day_of_month)
        month_to_date = sum(float(cost or 0) for day, cost, _, _ in daily_rows if str(day) >= month.date().isoformat())
        # daily_rows is limited to 30 days desc; for month-to-date use direct query.
        month_to_date = float(
            session.query(func.sum(RequestLog.cost_usd))
            .filter(*base_filter, RequestLog.created_at >= month)
            .scalar()
            or 0.0
        )
        projected_month_end = month_to_date + daily_burn * days_remaining
        budget_limit = budget.budget_usd if budget.budget_usd is not None else None
        runway_days = None
        if budget_limit is not None and daily_burn > 0:
            remaining = max(0.0, budget_limit - month_to_date)
            runway_days = round(remaining / daily_burn, 1)
        forecast = {
            "window_days": lookback_days,
            "daily_burn_usd": round(daily_burn, 6),
            "month_to_date_usd": round(month_to_date, 6),
            "projected_month_end_usd": round(projected_month_end, 6),
            "days_remaining_in_month": days_remaining,
            "budget_usd": budget_limit,
            "runway_days": runway_days,
            "will_exceed_budget": bool(budget_limit is not None and projected_month_end > budget_limit),
            "recent_daily": recent_daily,
        }
        return {
            "summary": {
                "total_requests": total_requests, "total_cost": round(total_cost, 6),
                "hypothetical_cost": round(hypothetical, 6), "savings": round(max(0, hypothetical - total_cost), 6),
                "savings_pct": round((1 - total_cost / hypothetical) * 100, 1) if hypothetical > 0 else 0,
                "cache_hit_rate": round(cache_hits / total_requests * 100, 1) if total_requests else 0,
                "cache_savings": round(cache_savings, 6),
                "fallback_rate": round(fallbacks / total_requests * 100, 1) if total_requests else 0,
            },
            "tier_costs": {k: round(float(v or 0), 6) for k, v in tier_costs.items()},
            "model_costs": {k: round(float(v or 0), 6) for k, v in model_costs.items()},
            "tier_tokens": tier_tokens, "daily": daily,
            "latency_by_tier": {k: round(float(v or 0), 1) for k, v in latency_by_tier.items()},
            "top_expensive": top_expensive_list,
            "teams": teams, "team_count": team_count,
            "budget": budget.as_dict(),
            "budget_downgrades_this_month": int(downgraded),
            "forecast": forecast,
        }
    finally:
        session.close()


def _csv_response(filename: str, fieldnames: list[str], rows: list[dict]) -> Response:
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=fieldnames, extrasaction="ignore")
    writer.writeheader()
    for row in rows:
        writer.writerow({k: ("" if row.get(k) is None else row.get(k)) for k in fieldnames})
    return Response(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/export/chargeback.csv")
def export_chargeback(days: int = 30, auth=Depends(require_any_auth)):
    """Download spend breakdown for finance/chargeback. No PII beyond team/key/tag labels."""
    days = max(1, min(days, 365))
    since = datetime.utcnow() - timedelta(days=days)
    session = SessionLocal()
    try:
        if auth["type"] == "api_key" and auth["record"]:
            base_filter = [RequestLog.api_key_id == auth["record"].id, RequestLog.created_at >= since]
            key_name_map = {auth["record"].id: auth["record"].name or f"key-{auth['record'].id}"}
        else:
            keys = (
                session.query(ApiKey.id, ApiKey.name)
                .filter(ApiKey.user_id == auth["user_id"], ApiKey.is_active == True)
                .all()
            )
            key_ids = [k.id for k in keys]
            key_name_map = {k.id: k.name or f"key-{k.id}" for k in keys}
            if not key_ids:
                return _csv_response(f"routewise-chargeback-{days}d.csv", ["group_type", "group", "requests", "cost_usd", "hypothetical_frontier_usd", "savings_usd"], [])
            base_filter = [RequestLog.api_key_id.in_(key_ids), RequestLog.created_at >= since]

        frontier_cfg = MODEL_CONFIG["frontier"]
        price_in = frontier_cfg["price_per_m_input"]
        price_out = frontier_cfg["price_per_m_output"]
        rows = []

        def add_group(group_type, group, requests, cost, in_tok, out_tok, cache_hits=0):
            cost = float(cost or 0.0)
            hypothetical = (int(in_tok or 0) / 1_000_000 * price_in) + (int(out_tok or 0) / 1_000_000 * price_out)
            rows.append({
                "group_type": group_type,
                "group": group,
                "requests": int(requests or 0),
                "cache_hits": int(cache_hits or 0),
                "cost_usd": round(cost, 6),
                "hypothetical_frontier_usd": round(hypothetical, 6),
                "savings_usd": round(max(0.0, hypothetical - cost), 6),
            })

        # By team
        team_rows = (
            session.query(
                RequestLog.team_id,
                func.count(RequestLog.id),
                func.sum(RequestLog.cost_usd),
                func.sum(RequestLog.input_tokens),
                func.sum(RequestLog.output_tokens),
            )
            .filter(*base_filter)
            .group_by(RequestLog.team_id)
            .all()
        )
        # SQLite/Postgres compatible cache hit count per group
        team_cache = dict(
            session.query(RequestLog.team_id, func.count(RequestLog.id))
            .filter(*base_filter, RequestLog.cache_hit == True)
            .group_by(RequestLog.team_id)
            .all()
        )
        for team_id, requests, cost, in_tok, out_tok, _ in team_rows:
            add_group("team", team_id or "(untagged)", requests, cost, in_tok, out_tok, team_cache.get(team_id, 0))

        # By feature tag
        tag_rows = (
            session.query(
                RequestLog.feature_tag,
                func.count(RequestLog.id),
                func.sum(RequestLog.cost_usd),
                func.sum(RequestLog.input_tokens),
                func.sum(RequestLog.output_tokens),
            )
            .filter(*base_filter)
            .group_by(RequestLog.feature_tag)
            .all()
        )
        tag_cache = dict(
            session.query(RequestLog.feature_tag, func.count(RequestLog.id))
            .filter(*base_filter, RequestLog.cache_hit == True)
            .group_by(RequestLog.feature_tag)
            .all()
        )
        for tag, requests, cost, in_tok, out_tok in tag_rows:
            add_group("feature_tag", tag or "(untagged)", requests, cost, in_tok, out_tok, tag_cache.get(tag, 0))

        # By key (owner view only; API key auth gets only its own key anyway)
        key_rows = (
            session.query(
                RequestLog.api_key_id,
                func.count(RequestLog.id),
                func.sum(RequestLog.cost_usd),
                func.sum(RequestLog.input_tokens),
                func.sum(RequestLog.output_tokens),
            )
            .filter(*base_filter)
            .group_by(RequestLog.api_key_id)
            .all()
        )
        key_cache = dict(
            session.query(RequestLog.api_key_id, func.count(RequestLog.id))
            .filter(*base_filter, RequestLog.cache_hit == True)
            .group_by(RequestLog.api_key_id)
            .all()
        )
        for key_id, requests, cost, in_tok, out_tok in key_rows:
            add_group("api_key", key_name_map.get(key_id, f"key-{key_id}"), requests, cost, in_tok, out_tok, key_cache.get(key_id, 0))

        rows.sort(key=lambda r: (r["group_type"], -r["cost_usd"], r["group"]))
        return _csv_response(
            f"routewise-chargeback-{days}d.csv",
            ["group_type", "group", "requests", "cache_hits", "cost_usd", "hypothetical_frontier_usd", "savings_usd"],
            rows,
        )
    finally:
        session.close()


@router.get("/spend-insights")
def spend_insights(window_hours: int = 24, auth=Depends(require_any_auth)):
    """Explain spend changes: current window vs previous window, broken down by drivers."""
    window_hours = max(1, min(int(window_hours), 168))
    now = datetime.utcnow()
    cur_start = now - timedelta(hours=window_hours)
    prev_start = now - timedelta(hours=window_hours * 2)

    session = SessionLocal()
    try:
        if auth["type"] == "api_key" and auth["record"]:
            base_filter = [RequestLog.api_key_id == auth["record"].id]
        else:
            key_ids = [
                k.id for k in session.query(ApiKey.id)
                .filter(ApiKey.user_id == auth["user_id"], ApiKey.is_active == True)
                .all()
            ]
            if not key_ids:
                return {"window_hours": window_hours, "current": None, "previous": None, "deltas": {}, "drivers": {}}
            base_filter = [RequestLog.api_key_id.in_(key_ids)]

        def summarize(start, end):
            row = session.query(
                func.count(RequestLog.id),
                func.sum(RequestLog.cost_usd),
                func.sum(case((RequestLog.cache_hit.is_(True), 1), else_=0)),
                func.sum(case((RequestLog.budget_capped.is_(True), 1), else_=0)),
                func.sum(case((RequestLog.fallback_used.is_(True), 1), else_=0)),
                func.avg(RequestLog.latency_ms),
            ).filter(*base_filter, RequestLog.created_at >= start, RequestLog.created_at < end).first()
            requests = int(row[0] or 0)
            cost = float(row[1] or 0.0)
            cache_hits = int(row[2] or 0)
            budget_capped = int(row[3] or 0)
            fallbacks = int(row[4] or 0)
            avg_latency = float(row[5] or 0.0)
            return {
                "requests": requests,
                "cost_usd": round(cost, 6),
                "avg_cost_per_request_usd": round(cost / requests, 6) if requests else 0.0,
                "cache_hits": cache_hits,
                "cache_hit_rate_pct": round(cache_hits / requests * 100, 1) if requests else 0.0,
                "budget_capped": budget_capped,
                "fallbacks": fallbacks,
                "avg_latency_ms": round(avg_latency, 1),
            }

        current = summarize(cur_start, now)
        previous = summarize(prev_start, cur_start)

        def pct_delta(cur, prev):
            if prev == 0:
                return None if cur == 0 else 100.0
            return round((cur - prev) / prev * 100, 1)

        deltas = {
            "cost_pct": pct_delta(current["cost_usd"], previous["cost_usd"]),
            "requests_pct": pct_delta(current["requests"], previous["requests"]),
            "avg_cost_per_request_pct": pct_delta(current["avg_cost_per_request_usd"], previous["avg_cost_per_request_usd"]),
            "cache_hit_rate_pp": round(current["cache_hit_rate_pct"] - previous["cache_hit_rate_pct"], 1),
            "budget_capped_delta": current["budget_capped"] - previous["budget_capped"],
        }

        def group_driver(col, label, limit=6):
            def rows_for(start, end):
                q = session.query(
                    col,
                    func.count(RequestLog.id),
                    func.sum(RequestLog.cost_usd),
                ).filter(*base_filter, RequestLog.created_at >= start, RequestLog.created_at < end).group_by(col).all()
                out = {}
                for key, requests, cost in q:
                    name = key if key not in (None, "") else "(untagged)"
                    out[str(name)] = {"requests": int(requests or 0), "cost_usd": float(cost or 0.0)}
                return out
            cur = rows_for(cur_start, now)
            prev = rows_for(prev_start, cur_start)
            keys = set(cur) | set(prev)
            items = []
            for k in keys:
                c = cur.get(k, {"requests": 0, "cost_usd": 0.0})
                p = prev.get(k, {"requests": 0, "cost_usd": 0.0})
                delta_cost = c["cost_usd"] - p["cost_usd"]
                items.append({
                    label: k,
                    "current_requests": c["requests"],
                    "previous_requests": p["requests"],
                    "current_cost_usd": round(c["cost_usd"], 6),
                    "previous_cost_usd": round(p["cost_usd"], 6),
                    "delta_cost_usd": round(delta_cost, 6),
                })
            items.sort(key=lambda x: abs(x["delta_cost_usd"]), reverse=True)
            return items[:limit]

        drivers = {
            "teams": group_driver(RequestLog.team_id, "team"),
            "feature_tags": group_driver(RequestLog.feature_tag, "feature_tag"),
            "tiers": group_driver(RequestLog.tier, "tier"),
            "models": group_driver(RequestLog.model_id, "model"),
        }

        # Simple human-readable highlights
        highlights = []
        if deltas["cost_pct"] is not None:
            direction = "up" if deltas["cost_pct"] > 0 else "down" if deltas["cost_pct"] < 0 else "flat"
            highlights.append(f"Cost {direction} {abs(deltas['cost_pct'])}% vs previous {window_hours}h.")
        if deltas["cache_hit_rate_pp"] != 0:
            highlights.append(f"Cache hit rate {'up' if deltas['cache_hit_rate_pp'] > 0 else 'down'} {abs(deltas['cache_hit_rate_pp'])}pp.")
        top_team = drivers["teams"][0] if drivers["teams"] else None
        if top_team and abs(top_team["delta_cost_usd"]) >= 0.0001:
            sign = "+" if top_team["delta_cost_usd"] > 0 else "-"
            highlights.append(f"Largest team cost driver: {top_team['team']} ({sign}${abs(top_team['delta_cost_usd']):.4f}).")
        top_tag = drivers["feature_tags"][0] if drivers["feature_tags"] else None
        if top_tag and abs(top_tag["delta_cost_usd"]) >= 0.0001:
            sign = "+" if top_tag["delta_cost_usd"] > 0 else "-"
            highlights.append(f"Largest feature-tag driver: {top_tag['feature_tag']} ({sign}${abs(top_tag['delta_cost_usd']):.4f}).")

        recommendations = []
        if current["cache_hit_rate_pct"] < previous["cache_hit_rate_pct"] - 5 and current["cost_usd"] > previous["cost_usd"]:
            recommendations.append("Cache hit rate dropped while spend rose. Check repeated prompts, cache bypass flags, or new uncacheable traffic.")
        if current["budget_capped"] > previous["budget_capped"]:
            recommendations.append("More requests hit budget caps. Review team/key budgets or expected spend growth before users see more cheap-tier downgrades.")
        for team in drivers["teams"][:2]:
            if team["delta_cost_usd"] > 0.01:
                recommendations.append(f"Review team '{team['team']}' spend (+${team['delta_cost_usd']:.4f}); set/adjust team budget or inspect its top features.")
        for tag in drivers["feature_tags"][:2]:
            if tag["delta_cost_usd"] > 0.01:
                recommendations.append(f"Feature '{tag['feature_tag']}' spend increased (+${tag['delta_cost_usd']:.4f}); consider prompt caching, cheaper default tier, or cap.")
        if not recommendations:
            recommendations.append("No major spend anomaly detected. Keep monitoring cache hit rate and top team/tag drivers.")

        return {
            "window_hours": window_hours,
            "current_window": {"start": cur_start.isoformat(), "end": now.isoformat()},
            "previous_window": {"start": prev_start.isoformat(), "end": cur_start.isoformat()},
            "current": current,
            "previous": previous,
            "deltas": deltas,
            "drivers": drivers,
            "highlights": highlights,
            "recommendations": recommendations[:5],
        }
    finally:
        session.close()


@router.get("/analytics/tags")
def analytics_tags(days: int = 30, auth=Depends(require_any_auth)):
    """Spend and routing mix grouped by feature tag.

    Tags already flow through every request; this is the view that makes them
    actionable: which feature burns budget, how much caching it gets, and how it
    would compare against an always-frontier bill.
    """
    days = max(1, min(days, 365))
    since = datetime.utcnow() - timedelta(days=days)
    frontier_cfg = MODEL_CONFIG["frontier"]
    session = SessionLocal()
    try:
        filters = _auth_base_filter(auth, session)
        if filters is None:
            return {"window_days": days, "total_requests": 0, "tag_count": 0, "tags": []}
        filters = [*filters, RequestLog.created_at >= since]

        rows = (
            session.query(
                RequestLog.feature_tag,
                func.count(RequestLog.id),
                func.sum(RequestLog.cost_usd),
                func.sum(func.coalesce(RequestLog.input_tokens, 0)),
                func.sum(func.coalesce(RequestLog.output_tokens, 0)),
                func.sum(case((RequestLog.cache_hit.is_(True), 1), else_=0)),
                func.avg(RequestLog.latency_ms),
            )
            .filter(*filters)
            .group_by(RequestLog.feature_tag)
            .all()
        )
        tier_rows = (
            session.query(RequestLog.feature_tag, RequestLog.tier, func.count(RequestLog.id))
            .filter(*filters)
            .group_by(RequestLog.feature_tag, RequestLog.tier)
            .all()
        )
        tier_mix = defaultdict(dict)
        for tag, tier, count in tier_rows:
            tier_mix[tag][tier or "unknown"] = int(count or 0)

        tags = []
        for tag, requests, cost, in_tok, out_tok, cache_hits, avg_latency in rows:
            requests = int(requests or 0)
            cost = float(cost or 0.0)
            cache_hits = int(cache_hits or 0)
            hypothetical = (
                float(in_tok or 0) / 1_000_000 * frontier_cfg["price_per_m_input"]
                + float(out_tok or 0) / 1_000_000 * frontier_cfg["price_per_m_output"]
            )
            tags.append({
                "tag": tag or "(untagged)",
                "requests": requests,
                "cost_usd": round(cost, 6),
                "hypothetical_frontier_usd": round(hypothetical, 6),
                "savings_usd": round(max(0.0, hypothetical - cost), 6),
                "savings_pct": round((1 - cost / hypothetical) * 100, 1) if hypothetical > 0 else 0.0,
                "cache_hits": cache_hits,
                "cache_hit_rate_pct": round(cache_hits / requests * 100, 1) if requests else 0.0,
                "avg_latency_ms": round(float(avg_latency or 0.0), 1),
                "tier_mix": tier_mix.get(tag, {}),
            })
        tags.sort(key=lambda t: t["cost_usd"], reverse=True)
        return {
            "window_days": days,
            "total_requests": sum(t["requests"] for t in tags),
            "tag_count": len(tags),
            "tags": tags[:50],
        }
    finally:
        session.close()


@router.get("/report/savings")
def savings_report(days: int = 30, auth=Depends(require_any_auth)):
    """A shareable snapshot of what routing saved over a window."""
    days = max(1, min(days, 365))
    now = datetime.utcnow()
    since = now - timedelta(days=days)
    frontier_cfg = MODEL_CONFIG["frontier"]
    session = SessionLocal()
    try:
        filters = _auth_base_filter(auth, session)
        if filters is None:
            filters = [RequestLog.id == -1]
        filters = [*filters, RequestLog.created_at >= since]

        row = session.query(
            func.count(RequestLog.id),
            func.sum(RequestLog.cost_usd),
            func.sum(func.coalesce(RequestLog.input_tokens, 0)),
            func.sum(func.coalesce(RequestLog.output_tokens, 0)),
            func.sum(case((RequestLog.cache_hit.is_(True), 1), else_=0)),
            func.sum(RequestLog.tokens_saved_usd),
            func.sum(case((RequestLog.fallback_used.is_(True), 1), else_=0)),
            func.sum(case((RequestLog.budget_capped.is_(True), 1), else_=0)),
            func.avg(RequestLog.latency_ms),
        ).filter(*filters).first()

        requests = int(row[0] or 0)
        cost = float(row[1] or 0.0)
        in_tok = float(row[2] or 0.0)
        out_tok = float(row[3] or 0.0)
        cache_hits = int(row[4] or 0)
        cache_savings = float(row[5] or 0.0)
        fallbacks = int(row[6] or 0)
        budget_capped = int(row[7] or 0)
        avg_latency = float(row[8] or 0.0)
        hypothetical = (
            in_tok / 1_000_000 * frontier_cfg["price_per_m_input"]
            + out_tok / 1_000_000 * frontier_cfg["price_per_m_output"]
        )
        savings = max(0.0, hypothetical - cost)

        def grouped(col, label):
            out = []
            for key, count, total in (
                session.query(col, func.count(RequestLog.id), func.sum(RequestLog.cost_usd))
                .filter(*filters)
                .group_by(col)
                .all()
            ):
                out.append({
                    label: key or "(untagged)",
                    "requests": int(count or 0),
                    "cost_usd": round(float(total or 0.0), 6),
                })
            out.sort(key=lambda r: r["cost_usd"], reverse=True)
            return out[:10]

        by_tier_rows = (
            session.query(RequestLog.tier, func.count(RequestLog.id), func.sum(RequestLog.cost_usd))
            .filter(*filters)
            .group_by(RequestLog.tier)
            .all()
        )
        by_tier = sorted(
            [
                {"tier": tier or "unknown", "requests": int(count or 0), "cost_usd": round(float(total or 0.0), 6)}
                for tier, count, total in by_tier_rows
            ],
            key=lambda r: r["cost_usd"],
            reverse=True,
        )
        downgraded = int(
            session.query(func.count(RequestLog.id)).filter(
                *filters,
                RequestLog.cache_hit == False,
                RequestLog.tier != "web",
                RequestLog.intended_tier.isnot(None),
                RequestLog.intended_tier != RequestLog.tier,
            ).scalar()
            or 0
        )
        savings_pct = round(savings / hypothetical * 100, 1) if hypothetical > 0 else 0.0

        return {
            "generated_at": now.isoformat(),
            "window_days": days,
            "window_start": since.isoformat(),
            "headline": (
                f"RouteWise saved ${savings:.2f} ({savings_pct}%) versus an always-frontier bill "
                f"across {requests} requests in the last {days} days."
            ),
            "summary": {
                "requests": requests,
                "cost_usd": round(cost, 6),
                "hypothetical_frontier_usd": round(hypothetical, 6),
                "savings_usd": round(savings, 6),
                "savings_pct": savings_pct,
                "cache_hits": cache_hits,
                "cache_hit_rate_pct": round(cache_hits / requests * 100, 1) if requests else 0.0,
                "cache_savings_usd": round(cache_savings, 6),
                "fallback_rate_pct": round(fallbacks / requests * 100, 1) if requests else 0.0,
                "budget_capped": budget_capped,
                "avg_latency_ms": round(avg_latency, 1),
            },
            "downgraded_requests": downgraded,
            "downgrade_rate_pct": round(downgraded / requests * 100, 1) if requests else 0.0,
            "by_tier": by_tier,
            "top_teams": grouped(RequestLog.team_id, "team"),
            "top_tags": grouped(RequestLog.feature_tag, "tag"),
        }
    finally:
        session.close()


@router.get("/calibrate")
def calibrate(auth=Depends(require_any_auth)):
    session = SessionLocal()
    try:
        if auth["type"] == "api_key" and auth["record"]:
            base_filter = [RequestLog.api_key_id == auth["record"].id, RequestLog.cache_hit == False, RequestLog.tier != "web", RequestLog.difficulty_score.isnot(None)]
        else:
            key_ids = [k.id for k in session.query(ApiKey.id).filter(ApiKey.user_id == auth["user_id"], ApiKey.is_active == True).all()]
            if not key_ids:
                return {"message": "No API keys found. Create one in Settings first.", "modes": []}
            base_filter = [RequestLog.api_key_id.in_(key_ids), RequestLog.cache_hit == False, RequestLog.tier != "web", RequestLog.difficulty_score.isnot(None)]
        rows = session.query(RequestLog.difficulty_score, RequestLog.input_tokens, RequestLog.output_tokens).filter(*base_filter).order_by(RequestLog.created_at.desc()).limit(200).all()
        if not rows:
            return {"message": "Not enough data yet. Send some routed requests first.", "recommendation": None}

        margins = [("economy", 0.0), ("balanced", 1.0), ("quality", 2.0)]
        results = []
        for mode_name, margin in margins:
            cheap_count = mid_count = frontier_count = 0
            total_cost = 0.0
            for score, in_tok, out_tok in rows:
                tier, _, _ = score_to_tier(score, margin=margin)
                if tier == "frontier":
                    frontier_count += 1
                    tier_prices = MODEL_CONFIG["frontier"]
                elif tier == "cheap":
                    cheap_count += 1
                    tier_prices = MODEL_CONFIG["cheap"]
                else:
                    mid_count += 1
                    tier_prices = MODEL_CONFIG["mid"]
                total_cost += (in_tok or 0) / 1_000_000 * tier_prices["price_per_m_input"]
                total_cost += (out_tok or 0) / 1_000_000 * tier_prices["price_per_m_output"]
            frontier_cost = sum((in_tok or 0) / 1_000_000 * MODEL_CONFIG["frontier"]["price_per_m_input"] + (out_tok or 0) / 1_000_000 * MODEL_CONFIG["frontier"]["price_per_m_output"] for _, in_tok, out_tok in rows)
            savings_pct = round((1 - total_cost / frontier_cost) * 100, 1) if frontier_cost > 0 else 0
            results.append({"mode": mode_name, "margin": margin, "cheap_pct": round(cheap_count / len(rows) * 100, 1), "mid_pct": round(mid_count / len(rows) * 100, 1), "frontier_pct": round(frontier_count / len(rows) * 100, 1), "estimated_cost": round(total_cost, 6), "savings_pct": savings_pct})
        return {"analyzed_requests": len(rows), "modes": results}
    finally:
        session.close()


@router.get("/compare")
def compare(auth=Depends(require_any_auth)):
    session = SessionLocal()
    try:
        if auth["type"] == "api_key" and auth["record"]:
            base_filter = [RequestLog.api_key_id == auth["record"].id, RequestLog.cache_hit == False, RequestLog.tier != "web", RequestLog.difficulty_score.isnot(None)]
        else:
            key_ids = [k.id for k in session.query(ApiKey.id).filter(ApiKey.user_id == auth["user_id"], ApiKey.is_active == True).all()]
            if not key_ids:
                return {"message": "No API keys found.", "modes": []}
            base_filter = [RequestLog.api_key_id.in_(key_ids), RequestLog.cache_hit == False, RequestLog.tier != "web", RequestLog.difficulty_score.isnot(None)]
        rows = session.query(RequestLog.difficulty_score, RequestLog.input_tokens, RequestLog.output_tokens, RequestLog.created_at).filter(*base_filter).order_by(RequestLog.created_at.desc()).limit(500).all()
        if not rows:
            return {"message": "Not enough data.", "modes": []}

        ranges = [("economy", 0.0), ("balanced", 1.0), ("quality", 2.0)]
        results = []
        for mode_name, margin in ranges:
            total_cost = 0.0
            for score, in_tok, out_tok, _ in rows:
                tier, _, _ = score_to_tier(score, margin=margin)
                tier_prices = MODEL_CONFIG["frontier"] if tier == "frontier" else MODEL_CONFIG["cheap"] if tier == "cheap" else MODEL_CONFIG["mid"]
                total_cost += (in_tok or 0) / 1_000_000 * tier_prices["price_per_m_input"]
                total_cost += (out_tok or 0) / 1_000_000 * tier_prices["price_per_m_output"]
            baseline_cost = sum((in_tok or 0) / 1_000_000 * MODEL_CONFIG["frontier"]["price_per_m_input"] + (out_tok or 0) / 1_000_000 * MODEL_CONFIG["frontier"]["price_per_m_output"] for _, in_tok, out_tok, _ in rows)
            savings_vs_frontier = round((1 - total_cost / baseline_cost) * 100, 1) if baseline_cost > 0 else 0
            results.append({"mode": mode_name, "margin": margin, "estimated_cost": round(total_cost, 6), "frontier_baseline_cost": round(baseline_cost, 6), "savings_pct": savings_vs_frontier})
        return {"analyzed_requests": len(rows), "modes": results}
    finally:
        session.close()


# Honest eval numbers for the generic (emma) model. These live in MODEL_SPEC.md
# as prose, not in a loadable artifact, so they are pinned here rather than
# pretending lisa/kate's train-on-17,600-tickets numbers are comparable -- they
# are measured on a different holdout (783 Claude-gold general rows).
GENERIC_EVAL = {
    "mae": 1.018,
    "spearman": 0.861,
    "exact_acc_pct": 77.5,
    "recall_frontier_pct": 58.0,
    "cheap_precision_pct": 94.0,
    "holdout_rows": 783,
    "source": "MODEL_SPEC.md — 783 held-out Claude-gold general rows, balanced thresholds (cheap ≤ 4.5 / frontier ≥ 6.0)",
}


class SimulateRequest(BaseModel):
    source: str = "logs"  # logs | queries
    limit: int = Field(default=100, ge=1, le=500)
    queries: list[str] = Field(default_factory=list, max_length=50)
    policy: str = "generic"  # generic | 3tier | 2tier
    threshold: float = Field(default=1.0, ge=0.0, le=2.0)
    max_tier: str | None = None

    @field_validator("source")
    @classmethod
    def _source(cls, v):
        if v not in ("logs", "queries"):
            raise ValueError("source must be logs or queries")
        return v

    @field_validator("policy")
    @classmethod
    def _policy(cls, v):
        if v not in ("generic", "2tier", "3tier"):
            raise ValueError("policy must be generic, 2tier, or 3tier")
        return v

    @field_validator("max_tier")
    @classmethod
    def _max_tier(cls, v):
        if v is not None and v not in ("cheap", "mid", "frontier"):
            raise ValueError("max_tier must be cheap, mid, or frontier")
        return v


def _simulate_tier(score: float, policy: str, threshold: float, max_tier: str | None):
    if policy == "generic":
        tier, cheap_ceil, frontier_floor = score_to_tier(score, margin=threshold)
    else:
        from router.support_policy import _get_policy

        p = _get_policy(policy)
        tier = p.tier_for(score)
        cheap_ceil, frontier_floor = p.cheap_ceil, p.frontier_floor

    available = ["cheap", "frontier"] if policy == "2tier" else ["cheap", "mid", "frontier"]
    rank = {"cheap": 0, "mid": 1, "frontier": 2}
    if max_tier:
        cap = rank[max_tier]
        available = [t for t in available if rank[t] <= cap] or [available[0]]
    capped = tier not in available
    if capped:
        tier = available[-1]
    return tier, capped, round(float(cheap_ceil), 3), round(float(frontier_floor), 3)


def _simulate_cost(tier: str, in_tok: int, out_tok: int) -> float:
    prices = MODEL_CONFIG.get(tier) or MODEL_CONFIG["cheap"]
    return (in_tok or 0) / 1_000_000 * prices["price_per_m_input"] + (out_tok or 0) / 1_000_000 * prices["price_per_m_output"]


@router.post("/simulate")
def simulate(req: SimulateRequest, auth=Depends(require_any_auth)):
    """Replay logged traffic or sample queries through a policy without calling any LLM."""
    session = SessionLocal()
    try:
        rows = []
        if req.source == "logs":
            if auth["type"] == "api_key" and auth["record"]:
                base_filter = [
                    RequestLog.api_key_id == auth["record"].id,
                    RequestLog.cache_hit == False,
                    RequestLog.tier != "web",
                    RequestLog.difficulty_score.isnot(None),
                ]
            else:
                key_ids = [
                    k.id
                    for k in session.query(ApiKey.id)
                    .filter(ApiKey.user_id == auth["user_id"], ApiKey.is_active == True)
                    .all()
                ]
                if not key_ids:
                    return {"message": "No API keys found.", "rows": [], "summary": None}
                base_filter = [
                    RequestLog.api_key_id.in_(key_ids),
                    RequestLog.cache_hit == False,
                    RequestLog.tier != "web",
                    RequestLog.difficulty_score.isnot(None),
                ]
            logs = (
                session.query(
                    RequestLog.id,
                    RequestLog.query,
                    RequestLog.difficulty_score,
                    RequestLog.tier,
                    RequestLog.intended_tier,
                    RequestLog.cost_usd,
                    RequestLog.input_tokens,
                    RequestLog.output_tokens,
                    RequestLog.created_at,
                    RequestLog.team_id,
                    RequestLog.feature_tag,
                )
                .filter(*base_filter)
                .order_by(RequestLog.created_at.desc())
                .limit(req.limit)
                .all()
            )
            for r in logs:
                rows.append(
                    {
                        "id": r.id,
                        "query": (r.query or "")[:220],
                        "actual_tier": r.tier,
                        "actual_cost_usd": float(r.cost_usd or 0),
                        "input_tokens": int(r.input_tokens or 0),
                        "output_tokens": int(r.output_tokens or 0),
                        "created_at": r.created_at.isoformat() if r.created_at else None,
                        "team_id": r.team_id,
                        "feature_tag": r.feature_tag,
                    }
                )
        else:
            queries = [q.strip() for q in req.queries if q and q.strip()][:50]
            if not queries:
                raise HTTPException(status_code=400, detail="queries is required when source=queries")
            for i, q in enumerate(queries):
                rows.append(
                    {
                        "id": f"q{i+1}",
                        "query": q[:220],
                        "actual_tier": None,
                        "actual_cost_usd": None,
                        "input_tokens": 400,
                        "output_tokens": 150,
                        "created_at": None,
                        "team_id": None,
                        "feature_tag": None,
                    }
                )
    finally:
        session.close()

    if not rows:
        return {"message": "No routable requests found to replay.", "rows": [], "summary": None}

    out = []
    actual_total = 0.0
    projected_total = 0.0
    frontier_total = 0.0
    tier_changes = 0
    escalations = 0
    deescalations = 0
    projected_counts = defaultdict(int)
    rank = {"cheap": 0, "mid": 1, "frontier": 2}

    for row in rows:
        if req.policy == "generic":
            score = float(predict_difficulty(row["query"]))
        else:
            from router.support_policy import score_query

            score = float(score_query(row["query"], support_mode=req.policy))

        projected_tier, capped, cheap_ceil, frontier_floor = _simulate_tier(score, req.policy, req.threshold, req.max_tier)
        projected_cost = _simulate_cost(projected_tier, row["input_tokens"], row["output_tokens"])
        frontier_cost = _simulate_cost("frontier", row["input_tokens"], row["output_tokens"])
        projected_total += projected_cost
        frontier_total += frontier_cost
        projected_counts[projected_tier] += 1

        actual_cost = row["actual_cost_usd"]
        if actual_cost is not None:
            actual_total += actual_cost

        changed = row["actual_tier"] is not None and row["actual_tier"] != projected_tier
        if changed:
            tier_changes += 1
            if rank.get(projected_tier, 0) > rank.get(row["actual_tier"], 0):
                escalations += 1
            elif rank.get(projected_tier, 0) < rank.get(row["actual_tier"], 0):
                deescalations += 1

        out.append(
            {
                **row,
                "difficulty_score": round(score, 3),
                "projected_tier": projected_tier,
                "projected_cost_usd": round(projected_cost, 6),
                "frontier_cost_usd": round(frontier_cost, 6),
                "saved_vs_frontier_usd": round(max(0, frontier_cost - projected_cost), 6),
                "changed": changed,
                "capped_by_max_tier": capped,
                "cheap_ceil": cheap_ceil,
                "frontier_floor": frontier_floor,
            }
        )

    has_actual = any(r["actual_cost_usd"] is not None for r in rows)
    summary = {
        "requests": len(out),
        "policy": req.policy,
        "threshold": req.threshold,
        "max_tier": req.max_tier,
        "actual_cost_usd": round(actual_total, 6) if has_actual else None,
        "projected_cost_usd": round(projected_total, 6),
        "frontier_cost_usd": round(frontier_total, 6),
        "delta_vs_actual_usd": round(projected_total - actual_total, 6) if has_actual else None,
        "saved_vs_frontier_usd": round(max(0, frontier_total - projected_total), 6),
        "savings_vs_frontier_pct": round((1 - projected_total / frontier_total) * 100, 1) if frontier_total > 0 else 0.0,
        "tier_changes": tier_changes,
        "escalations": escalations,
        "deescalations": deescalations,
        "projected_tier_counts": dict(projected_counts),
    }
    return {
        "is_estimate": True,
        "source": req.source,
        "summary": summary,
        "rows": out,
        "note": "Replay scores the stored query text with the selected policy. It does not call any LLM, and it does not reproduce cache hits or live provider failures.",
    }


@router.get("/policy-analytics")
def policy_analytics(auth=Depends(require_any_auth)):
    """Per-policy cost & frontier-escape comparison over real logged traffic.

    request_logs has no support_mode column, so this is a replay estimate: the
    stored difficulty_score of each non-cache, non-web request is handed to each
    policy's own tier rule under today's pricing. It answers "what would my last
    500 requests have cost under emma vs lisa vs kate, and how much traffic
    would each have sent to the frontier?" -- the same trick /compare and
    /calibrate use for the three sliders.
    """
    import feature_builder as _fb  # same path dance route.py uses

    session = SessionLocal()
    try:
        if auth["type"] == "api_key" and auth["record"]:
            base_filter = [RequestLog.api_key_id == auth["record"].id, RequestLog.cache_hit == False, RequestLog.tier != "web", RequestLog.difficulty_score.isnot(None)]
        else:
            key_ids = [k.id for k in session.query(ApiKey.id).filter(ApiKey.user_id == auth["user_id"], ApiKey.is_active == True).all()]
            if not key_ids:
                return {"message": "No API keys found.", "analyzed_requests": 0, "models": []}
            base_filter = [RequestLog.api_key_id.in_(key_ids), RequestLog.cache_hit == False, RequestLog.tier != "web", RequestLog.difficulty_score.isnot(None)]
        rows = session.query(RequestLog.difficulty_score, RequestLog.input_tokens, RequestLog.output_tokens).filter(*base_filter).order_by(RequestLog.created_at.desc()).limit(500).all()
        if not rows:
            return {"message": "Not enough data yet. Send some routed requests first.", "analyzed_requests": 0, "models": []}

        def _cost(tier, in_tok, out_tok):
            prices = MODEL_CONFIG["frontier"] if tier == "frontier" else MODEL_CONFIG["cheap"] if tier == "cheap" else MODEL_CONFIG["mid"]
            return (in_tok or 0) / 1_000_000 * prices["price_per_m_input"] + (out_tok or 0) / 1_000_000 * prices["price_per_m_output"]

        # (product id, support_mode, generic margin for emma only)
        specs = [
            ("emma", "generic", None),
            ("lisa", "3tier", None),
            ("kate", "2tier", None),
        ]
        policies = {}
        for pid in ("3tier", "2tier"):
            try:
                policies[pid] = _fb.load_policy(pid)
            except Exception:
                policies[pid] = None

        frontier_baseline = sum(_cost("frontier", in_tok, out_tok) for _, in_tok, out_tok in rows)
        models = []
        for model_id, support_mode, _margin in specs:
            policy = None if support_mode == "generic" else policies.get(support_mode)
            if support_mode != "generic" and policy is None:
                models.append({"id": model_id, "support_mode": support_mode, "available": False})
                continue

            counts = {"cheap": 0, "mid": 0, "frontier": 0}
            cost = 0.0
            for score, in_tok, out_tok in rows:
                if support_mode == "generic":
                    tier = score_to_tier(score, margin=1.0)[0]
                else:
                    tier = policy.tier_for(score)
                counts[tier] = counts.get(tier, 0) + 1
                cost += _cost(tier, in_tok, out_tok)

            n = len(rows)
            traffic = {t: round(cnt / n, 4) for t, cnt in counts.items() if cnt}
            saved = round((1 - cost / frontier_baseline) * 100, 1) if frontier_baseline > 0 else 0.0

            if support_mode == "generic":
                _, cheap_ceil, frontier_floor = score_to_tier(0.0, margin=1.0)
                cuts = {"cheap": round(cheap_ceil, 1), "frontier": round(frontier_floor, 1)}
                tiers = ["cheap", "mid", "frontier"]
                eval_block = dict(GENERIC_EVAL)
            else:
                ev = policy.honest_eval
                cuts = {"cheap": round(policy.cheap_ceil, 1), "frontier": round(policy.frontier_floor, 1)}
                tiers = list(policy.tiers)
                recall_frontier = ev.get("recall_frontier")
                eval_block = {
                    "mae": ev.get("mae_mean"),
                    "mae_worst": ev.get("mae_worst"),
                    "spearman": ev.get("spearman_mean"),
                    "recall_frontier_pct": round(recall_frontier * 100, 1) if recall_frontier is not None else None,
                    # Escape rate = complement of frontier recall: the share of
                    # gold-frontier requests the policy would have let slip.
                    "frontier_escape_pct": round((1 - recall_frontier) * 100, 1) if recall_frontier is not None else None,
                    "traffic": ev.get("traffic"),
                    "source": f"{policy.n_tiers}-tier policy on 17,600 labeled support tickets, mean of 3 batch-level splits",
                }

            models.append(
                {
                    "id": model_id,
                    "support_mode": support_mode,
                    "available": True,
                    "tiers": tiers,
                    "cuts": cuts,
                    "traffic": traffic,
                    "counts": counts,
                    "cost_usd": round(cost, 6),
                    "cost_per_request": round(cost / n, 6),
                    "frontier_baseline_cost_usd": round(frontier_baseline, 6),
                    "savings_pct": saved,
                    "eval": eval_block,
                }
            )

        return {
            "analyzed_requests": n,
            "is_estimate": True,
            "caveat": (
                f"Replayed your last {n} routed requests (cache hits and web answers excluded) through each policy "
                "under today's pricing. The offline eval numbers use each model's own holdout, so they are directional, "
                "not apples-to-apples."
            ),
            "frontier_baseline_cost_usd": round(frontier_baseline, 6),
            "models": models,
        }
    finally:
        session.close()


class EvaluateRequest(BaseModel):
    # Each query costs a real embedding plus a forward pass, and this route is
    # unauthenticated, so an unbounded list would be a free compute endpoint.
    queries: list[str] = Field(..., max_length=50)


@router.post("/evaluate")
def evaluate(req: EvaluateRequest):
    from predict_difficulty import predict_difficulty, score_to_tier
    from router.support_policy import get_tier_with_mode
    margins = [("economy", 0.0), ("balanced", 1.0), ("quality", 2.0)]
    support_modes = [("emma", None), ("lisa", "3tier"), ("kate", "2tier")]
    results = []
    for q in req.queries:
        score = predict_difficulty(q)
        entry = {"query": q, "difficulty_score": round(score, 4)}
        for mode_name, margin in margins:
            entry[f"tier_{mode_name}"] = score_to_tier(score, margin=margin)[0]
        for model_name, support_mode in support_modes:
            mode = support_mode or "generic"
            try:
                tier = get_tier_with_mode(q, margin=1.0, support_mode=support_mode or "generic")[1]
                entry[f"mode_{mode}"] = tier
            except Exception:
                entry[f"mode_{mode}"] = "unavailable"
        results.append(entry)
    thresholds = [
        {
            "mode": mode_name,
            "cheap_below": score_to_tier(0.0, margin=margin)[1],
            "frontier_above": score_to_tier(0.0, margin=margin)[2],
        }
        for mode_name, margin in margins
    ]
    return {"results": results, "thresholds": thresholds}


# --- Difficulty calibration --------------------------------------------------
#
# Routing turns one number into a price, so that number has to mean something.
# This endpoint answers "when the classifier says 6/10, how hard was the query
# really?" by comparing the predicted score against the independent
# LLM-as-labeler score (llm_difficulty_score) written for a sample of requests,
# and reports how each tier actually performed once it was chosen.
#
# Read-only: it never scores new text and never calls a provider.

_CALIBRATION_BINS = 10  # one bin per point of the 0-10 difficulty scale


@router.get("/stats/reliability")
def reliability(auth=Depends(require_any_auth)):
    session = SessionLocal()
    try:
        if auth["type"] == "api_key" and auth["record"]:
            scope = [RequestLog.api_key_id == auth["record"].id]
        else:
            key_ids = [
                k.id
                for k in session.query(ApiKey.id)
                .filter(ApiKey.user_id == auth["user_id"], ApiKey.is_active == True)
                .all()
            ]
            if not key_ids:
                return {
                    "message": "No API keys found. Create one in Settings first.",
                    "sample": {"total": 0, "scored": 0, "labeled": 0, "judged": 0, "with_feedback": 0},
                }
            scope = [RequestLog.api_key_id.in_(key_ids)]

        rows = (
            session.query(
                RequestLog.difficulty_score,
                RequestLog.llm_difficulty_score,
                RequestLog.intended_tier,
                RequestLog.tier,
                RequestLog.fallback_used,
                RequestLog.cost_usd,
                RequestLog.latency_ms,
                RequestLog.quality_score,
                RequestLog.quality_judged,
                RequestLog.feedback,
            )
            .filter(*scope, RequestLog.cache_hit == False, RequestLog.tier != "web")
            .order_by(RequestLog.created_at.desc())
            .limit(2000)
            .all()
        )

        if not rows:
            return {
                "message": "No routed requests yet. Send a few questions first.",
                "sample": {"total": 0, "scored": 0, "labeled": 0, "judged": 0, "with_feedback": 0},
            }

        _, cheap_ceil, frontier_floor = score_to_tier(0.0, margin=1.0)

        bins = [{"pred": 0.0, "actual": 0.0, "n": 0} for _ in range(_CALIBRATION_BINS)]
        histogram = [0] * _CALIBRATION_BINS
        abs_errors = []
        scored = labeled = judged = with_feedback = borderline = 0
        tiers: dict[str, dict] = {}
        confusion: dict[tuple, int] = {}

        def _bin(value):
            return max(0, min(_CALIBRATION_BINS - 1, int(value)))

        for row in rows:
            (pred, label, intended, served, fell_back, cost,
             latency, quality, is_judged, feedback) = row

            if pred is not None:
                scored += 1
                histogram[_bin(pred)] += 1
                if abs(pred - cheap_ceil) <= 0.25 or abs(pred - frontier_floor) <= 0.25:
                    borderline += 1

            if pred is not None and label is not None:
                labeled += 1
                slot = bins[_bin(pred)]
                slot["pred"] += pred
                slot["actual"] += label
                slot["n"] += 1
                abs_errors.append(abs(pred - label))

            if is_judged and quality is not None:
                judged += 1
            if feedback:
                with_feedback += 1

            name = served or "unknown"
            tier = tiers.setdefault(
                name,
                {
                    "tier": name, "n": 0, "cost": 0.0, "latency": 0.0, "fallbacks": 0,
                    "quality_sum": 0.0, "quality_n": 0, "up": 0, "down": 0,
                },
            )
            tier["n"] += 1
            tier["cost"] += cost or 0.0
            tier["latency"] += latency or 0.0
            if fell_back:
                tier["fallbacks"] += 1
            if is_judged and quality is not None:
                tier["quality_sum"] += quality
                tier["quality_n"] += 1
            if feedback == "up":
                tier["up"] += 1
            elif feedback == "down":
                tier["down"] += 1

            if intended and served:
                confusion[(intended, served)] = confusion.get((intended, served), 0) + 1

        calibration = []
        ece = 0.0
        for i, slot in enumerate(bins):
            if not slot["n"]:
                continue
            mean_pred = slot["pred"] / slot["n"]
            mean_actual = slot["actual"] / slot["n"]
            calibration.append(
                {
                    "bin": f"{i}-{i + 1}",
                    "predicted": round(mean_pred, 2),
                    "actual": round(mean_actual, 2),
                    "n": slot["n"],
                }
            )
            # Expected calibration error: weight each bin by how much of the
            # labelled sample it holds, so it is comparable across runs.
            if labeled:
                ece += (slot["n"] / labeled) * abs(mean_actual - mean_pred)

        tier_rows = [
            {
                "tier": t["tier"],
                "requests": t["n"],
                "avg_cost": round(t["cost"] / t["n"], 6),
                "avg_latency_ms": round(t["latency"] / t["n"], 0),
                "fallback_rate": round(t["fallbacks"] / t["n"], 3),
                "avg_quality": round(t["quality_sum"] / t["quality_n"], 2) if t["quality_n"] else None,
                "feedback_up": t["up"],
                "feedback_down": t["down"],
            }
            for t in sorted(tiers.values(), key=lambda x: x["n"], reverse=True)
        ]

        return {
            "sample": {
                "total": len(rows),
                "scored": scored,
                "labeled": labeled,
                "judged": judged,
                "with_feedback": with_feedback,
            },
            "thresholds": {"cheap_ceil": cheap_ceil, "frontier_floor": frontier_floor},
            "mae": round(sum(abs_errors) / len(abs_errors), 3) if abs_errors else None,
            "ece": round(ece, 3) if labeled else None,
            "borderline_share": round(borderline / scored, 3) if scored else None,
            "reliability": calibration,
            "histogram": [{"score": i, "count": c} for i, c in enumerate(histogram)],
            "tiers": tier_rows,
            "confusion": [
                {"intended": pair[0], "served": pair[1], "requests": n}
                for pair, n in sorted(confusion.items(), key=lambda kv: kv[1], reverse=True)
            ],
        }
    finally:
        session.close()
