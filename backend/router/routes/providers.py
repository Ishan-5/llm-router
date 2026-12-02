"""Provider health and failover timeline.

Circuit breakers and key pools already existed, but they were only visible as
raw JSON on ``/metrics``. These two reads turn them into a dashboard view:

    GET /providers/health    current breaker state, key pools and chaos mode
    GET /providers/timeline  circuit transitions plus this account's failovers

Both are read-only and stay in the free ``/providers`` rate-limit bucket, so
opening the dashboard can never consume the budget real model calls need.
"""
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy import or_

from router.auth import require_any_auth
from router.circuit_breaker import get_all_stats, get_chaos, get_events
from router.db import SessionLocal, RequestLog, ApiKey
from router.load_balancer import get_pool_stats

router = APIRouter()

# Routing tiers first; gemini is the independent last-resort provider.
TIER_ORDER = ("cheap", "mid", "frontier", "gemini")
ROUTING_TIERS = ("cheap", "mid", "frontier")


def _iso(value):
    """Render an epoch or naive UTC datetime as a stable ISO string."""
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.isoformat()
    return (
        datetime.fromtimestamp(value, timezone.utc)
        .replace(tzinfo=None)
        .isoformat()
    )


def _account_filter(auth, session):
    """Request-log filters for this identity, or None when it owns no keys."""
    if auth["type"] == "api_key" and auth["record"]:
        return [RequestLog.api_key_id == auth["record"].id]
    key_ids = [
        key.id
        for key in session.query(ApiKey.id)
        .filter(ApiKey.user_id == auth["user_id"], ApiKey.is_active == True)  # noqa: E712
        .all()
    ]
    if not key_ids:
        return None
    return [RequestLog.api_key_id.in_(key_ids)]


@router.get("/providers/health")
def provider_health(auth=Depends(require_any_auth)):
    """Live circuit and key-pool state, shaped for the Health tab."""
    circuits = get_all_stats()
    pools = get_pool_stats()
    chaos = get_chaos()

    # Newest event per tier, so a card can say what just happened.
    last_by_tier: dict[str, dict] = {}
    for event in get_events(200):
        last_by_tier.setdefault(event["tier"], event)

    tiers = list(TIER_ORDER) + [t for t in circuits if t not in TIER_ORDER]
    items = []
    for tier in tiers:
        stats = circuits.get(tier)
        if stats is None:
            continue
        simulated = bool(stats.get("simulated"))
        reported = stats.get("state")
        items.append(
            {
                "tier": tier,
                # Effective state: chaos simulation short-circuits every call,
                # so the card must look open even though the breaker is closed.
                "state": "open" if simulated else reported,
                "breaker_state": reported,
                "simulated": simulated,
                "failures": stats.get("failures", 0),
                "opened_at": _iso(stats.get("opened_at")),
                "cooldown_seconds": stats.get("cooldown_seconds"),
                "retry_in_seconds": stats.get("retry_in_seconds"),
                "last_event": last_by_tier.get(tier),
                "pool": pools.get(tier),
            }
        )

    routing = [item for item in items if item["tier"] in ROUTING_TIERS]
    routing_down = [item for item in routing if item["state"] == "open"]
    routing_impaired = [item for item in routing if item["state"] in ("open", "half")]
    if routing and len(routing_down) == len(routing):
        status = "outage"
    elif routing_impaired:
        status = "degraded"
    else:
        status = "healthy"

    key_totals = [pool for pool in pools.values() if isinstance(pool, dict)]
    return {
        "status": status,
        "checked_at": datetime.utcnow().isoformat(),
        "chaos": chaos,
        "circuits": items,
        "key_pools": pools,
        "summary": {
            "tiers": len(items),
            "open": sum(1 for item in items if item["state"] == "open"),
            "half_open": sum(1 for item in items if item["state"] == "half"),
            "healthy": sum(1 for item in items if item["state"] == "closed"),
            "keys_total": sum(p.get("total_keys", 0) for p in key_totals),
            "keys_available": sum(p.get("available_keys", 0) for p in key_totals),
        },
    }


@router.get("/providers/timeline")
def provider_timeline(
    limit: int = Query(default=50, ge=1, le=200),
    hours: int = Query(default=24, ge=1, le=168),
    auth=Depends(require_any_auth),
):
    """Circuit transitions merged with real failovers, newest first."""
    session = SessionLocal()
    try:
        request_events = []
        scope = _account_filter(auth, session)
        if scope is not None:
            since = datetime.utcnow() - timedelta(hours=hours)
            rows = (
                session.query(
                    RequestLog.id,
                    RequestLog.created_at,
                    RequestLog.intended_tier,
                    RequestLog.tier,
                    RequestLog.fallback_used,
                    RequestLog.route_reason,
                )
                .filter(
                    *scope,
                    RequestLog.created_at >= since,
                    or_(
                        RequestLog.fallback_used == True,  # noqa: E712
                        RequestLog.tier == "failed",
                    ),
                )
                .order_by(RequestLog.created_at.desc())
                .limit(limit)
                .all()
            )
            for row in rows:
                failed = row.tier == "failed"
                request_events.append(
                    {
                        "kind": "request",
                        "id": row.id,
                        "at": _iso(row.created_at),
                        "tier": row.tier or "unknown",
                        "event": "failed" if failed else "failover",
                        "detail": {
                            "from": row.intended_tier,
                            "to": row.tier,
                            "reason": row.route_reason,
                        },
                    }
                )

        circuit_events = [
            {"kind": "circuit", "id": None, **event}
            for event in get_events(limit)
        ]

        # ISO timestamps sort lexicographically because they share one format.
        events = sorted(
            circuit_events + request_events,
            key=lambda event: event.get("at") or "",
            reverse=True,
        )[:limit]

        return {
            "window_hours": hours,
            "count": len(events),
            "events": events,
        }
    finally:
        session.close()
