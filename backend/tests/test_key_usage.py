"""Per-key usage: last used, recent traffic, and stale-key detection.

A key that nobody has called in a month is a key someone forgot to revoke, so
the key list has to say which keys are actually in use. These tests pin the
30-day window, the failed-request count, and the "a brand-new key is not stale"
rule.
"""
from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from router.auth import invalidate_key_cache
from router.db import ApiKey, RequestLog, SessionLocal
from router.main import app
from router.routes import keys as keys_module

client = TestClient(app)

USER_ID = "usage-user-1"


@pytest.fixture(autouse=True)
def _as_signed_in_user():
    app.dependency_overrides[keys_module.require_user] = lambda: USER_ID
    yield
    app.dependency_overrides.pop(keys_module.require_user, None)
    invalidate_key_cache()


def _key(name, created_at=None):
    session = SessionLocal()
    try:
        key = ApiKey(
            key=f"rw_usage_{name}",
            name=name,
            user_id=USER_ID,
            is_active=True,
            created_at=created_at or datetime.utcnow(),
        )
        session.add(key)
        session.commit()
        session.refresh(key)
        return key.id
    finally:
        session.close()


def _log(key_id, *, cost=0.01, tier="cheap", created_at=None):
    session = SessionLocal()
    try:
        session.add(RequestLog(
            api_key_id=key_id,
            user_id=USER_ID,
            query="usage test",
            intended_tier=tier,
            tier=tier,
            model_id="test-model",
            cost_usd=cost,
            input_tokens=10,
            output_tokens=10,
            latency_ms=10.0,
            created_at=created_at or datetime.utcnow(),
        ))
        session.commit()
    finally:
        session.close()


def _usage(key_id):
    rows = client.get("/keys").json()
    return next(r for r in rows if r["id"] == key_id)["usage"]


def test_recent_requests_are_counted_with_cost_and_errors():
    key_id = _key("busy")
    _log(key_id, cost=0.5)
    _log(key_id, cost=0.25, tier="failed")

    usage = _usage(key_id)

    assert usage["requests_total"] == 2
    assert usage["requests_30d"] == 2
    assert usage["errors_30d"] == 1
    assert usage["error_rate_30d"] == 50.0
    assert usage["cost_30d"] == 0.75
    assert usage["last_used_at"] is not None
    assert usage["window_days"] == 30
    assert usage["stale"] is False


def test_old_traffic_counts_in_total_but_not_in_the_recent_window():
    key_id = _key("old-traffic", created_at=datetime.utcnow() - timedelta(days=60))
    _log(key_id, created_at=datetime.utcnow() - timedelta(days=45))

    usage = _usage(key_id)

    assert usage["requests_total"] == 1
    assert usage["requests_30d"] == 0
    assert usage["cost_30d"] == 0.0
    # The only request is outside the window, so the key is dormant.
    assert usage["stale"] is True


def test_never_used_but_new_key_is_not_stale():
    key_id = _key("brand-new")

    usage = _usage(key_id)

    assert usage["requests_total"] == 0
    assert usage["requests_30d"] == 0
    assert usage["last_used_at"] is None
    assert usage["stale"] is False


def test_old_but_recently_used_key_is_not_stale():
    key_id = _key("revived", created_at=datetime.utcnow() - timedelta(days=60))
    _log(key_id)

    usage = _usage(key_id)

    assert usage["requests_30d"] == 1
    assert usage["stale"] is False
