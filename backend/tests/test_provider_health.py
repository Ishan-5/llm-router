"""Provider health and the failover timeline.

The circuit breakers were already real; these tests pin the two reads that make
them visible: current state (including simulated outages and key pools) and the
merged timeline of circuit transitions plus the account's real failovers.
"""
from datetime import datetime, timedelta

from fastapi.testclient import TestClient

from router.auth import invalidate_key_cache
from router.circuit_breaker import get_breaker, reset_all, set_chaos
from router.db import ApiKey, RequestLog, SessionLocal
from router.main import app

client = TestClient(app)

USER_ID = "provider-health-user-1"


def _key(name, user_id=USER_ID):
    session = SessionLocal()
    try:
        key = ApiKey(key=f"rw_health_{name}", name=name, user_id=user_id, is_active=True)
        session.add(key)
        session.commit()
        session.refresh(key)
        return key
    finally:
        session.close()


def _log(
    key,
    *,
    intended="mid",
    tier="cheap",
    fallback=True,
    reason="primary tier unavailable",
    created_at=None,
):
    session = SessionLocal()
    try:
        entry = RequestLog(
            api_key_id=key.id,
            user_id=key.user_id,
            query="provider health test",
            intended_tier=intended,
            tier=tier,
            fallback_used=fallback,
            model_id="test-model",
            difficulty_score=5.0,
            cost_usd=0.01,
            input_tokens=10,
            output_tokens=10,
            latency_ms=10.0,
            route_reason=reason,
            created_at=created_at or datetime.utcnow(),
        )
        session.add(entry)
        session.commit()
        session.refresh(entry)
        return entry.id
    finally:
        session.close()


def _headers(key):
    return {"Authorization": f"Bearer {key.key}"}


def _open(tier, failures=3):
    breaker = get_breaker(tier)
    for _ in range(failures):
        breaker.record_failure()


def setup_function():
    invalidate_key_cache()
    set_chaos(False)
    reset_all()


def teardown_function():
    set_chaos(False)
    reset_all()
    invalidate_key_cache()


def test_health_reports_an_open_breaker():
    key = _key("open")
    _open("mid")

    res = client.get("/providers/health", headers=_headers(key))

    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "degraded"
    mid = next(item for item in body["circuits"] if item["tier"] == "mid")
    assert mid["state"] == "open"
    assert mid["failures"] == 3
    assert mid["last_event"]["event"] == "opened"
    assert body["summary"]["open"] >= 1


def test_health_treats_simulated_outage_as_open():
    key = _key("chaos")
    set_chaos(True, ["frontier"])

    body = client.get("/providers/health", headers=_headers(key)).json()

    frontier = next(item for item in body["circuits"] if item["tier"] == "frontier")
    assert frontier["state"] == "open"
    assert frontier["simulated"] is True
    assert frontier["breaker_state"] == "closed"
    assert body["chaos"] == {"active": True, "tiers": ["frontier"]}


def test_health_includes_key_pool_counts():
    key = _key("pools")

    body = client.get("/providers/health", headers=_headers(key)).json()

    assert "key_pools" in body
    assert set(body["summary"]) >= {"tiers", "open", "half_open", "healthy", "keys_total", "keys_available"}


def test_timeline_merges_circuit_events_and_own_failovers():
    key = _key("timeline")
    failover_id = _log(key)
    failed_id = _log(key, intended="frontier", tier="failed", fallback=False, reason="provider 500")
    _open("frontier")

    res = client.get("/providers/timeline?hours=24&limit=50", headers=_headers(key))

    assert res.status_code == 200
    events = res.json()["events"]
    kinds = {(event["kind"], event["event"]) for event in events}
    assert ("circuit", "opened") in kinds
    assert ("request", "failover") in kinds
    assert ("request", "failed") in kinds

    failover = next(event for event in events if event["id"] == failover_id)
    assert failover["detail"]["from"] == "mid"
    assert failover["detail"]["to"] == "cheap"
    assert failover["detail"]["reason"] == "primary tier unavailable"

    failed = next(event for event in events if event["id"] == failed_id)
    assert failed["event"] == "failed"


def test_timeline_hides_another_accounts_failovers():
    owner = _key("owner")
    other = _key("other", user_id="provider-health-user-2")
    own_id = _log(owner)
    other_id = _log(other)

    events = client.get("/providers/timeline?hours=24", headers=_headers(owner)).json()["events"]

    ids = {event["id"] for event in events if event["kind"] == "request"}
    assert own_id in ids
    assert other_id not in ids


def test_timeline_respects_the_window():
    key = _key("window")
    old_id = _log(key, created_at=datetime.utcnow() - timedelta(hours=48))

    last_day = client.get("/providers/timeline?hours=24", headers=_headers(key)).json()["events"]
    last_week = client.get("/providers/timeline?hours=168", headers=_headers(key)).json()["events"]

    assert old_id not in {event["id"] for event in last_day}
    assert old_id in {event["id"] for event in last_week}


def test_timeline_requires_auth():
    res = client.get("/providers/timeline")
    assert res.status_code == 401


def test_health_requires_auth():
    res = client.get("/providers/health")
    assert res.status_code == 401
