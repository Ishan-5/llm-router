"""Per-key / per-team spend anomaly alerts.

``spend_spike`` looks at the whole account hour over hour. That misses the case
the customer actually cares about: one team starts burning budget while the
account total looks normal. This rule compares each key and team's last 24h to
its own prior 7-day daily average, then reports the worst offender.
"""
from datetime import datetime, timedelta
from unittest.mock import MagicMock, patch

from router.db import AlertRule, ApiKey, RequestLog, SessionLocal
from router.main import _check_and_fire_alerts

WEBHOOK = "https://example.com/hooks/routewise"


def _user(prefix):
    return f"{prefix}-{datetime.utcnow().timestamp()}"


def _make_key(user_id, name):
    session = SessionLocal()
    try:
        key = ApiKey(key=f"rw_{user_id}_{name}", name=name, user_id=user_id, is_active=True)
        session.add(key)
        session.commit()
        session.refresh(key)
        return key.id
    finally:
        session.close()


def _spend(key_id, user_id, amount, *, days_ago):
    session = SessionLocal()
    try:
        session.add(RequestLog(
            api_key_id=key_id,
            user_id=user_id,
            query="anomaly test",
            intended_tier="cheap",
            tier="cheap",
            model_id="test-model",
            cost_usd=amount,
            input_tokens=10,
            output_tokens=10,
            latency_ms=10.0,
            created_at=datetime.utcnow() - timedelta(days=days_ago),
        ))
        session.commit()
    finally:
        session.close()


def _make_rule(user_id, threshold=100):
    session = SessionLocal()
    try:
        rule = AlertRule(
            user_id=user_id,
            alert_type="spend_anomaly",
            threshold=threshold,
            webhook_url=WEBHOOK,
            is_active=True,
        )
        session.add(rule)
        session.commit()
        return rule.id
    finally:
        session.close()


def _anomaly_payloads(post):
    return [
        call.kwargs["json"]
        for call in post.call_args_list
        if call.kwargs.get("json", {}).get("alert_type") == "spend_anomaly"
    ]


def test_fires_when_one_key_runs_far_above_its_own_baseline():
    user_id = _user("anomaly-hot")
    key_id = _make_key(user_id, "runaway-key")
    # 7.0 across the prior week => $1/day baseline.
    _spend(key_id, user_id, 7.0, days_ago=3)
    # 5.0 in the last day => 5x baseline (400% above).
    _spend(key_id, user_id, 5.0, days_ago=0.2)
    _make_rule(user_id, threshold=100)

    with patch("router.main.httpx.post") as post:
        post.return_value = MagicMock(status_code=200, is_success=True)
        _check_and_fire_alerts()

    payloads = [p for p in _anomaly_payloads(post) if p.get("target") == "runaway-key"]
    assert payloads, "expected a spend_anomaly webhook for the runaway key"
    payload = payloads[-1]
    assert payload["scope"] == "key"
    assert payload["last_24h_usd"] == 5.0
    assert payload["baseline_daily_usd"] == 1.0
    assert payload["percent_above_baseline"] == 400.0
    assert "Spend anomaly" in payload["message"]


def test_stays_quiet_when_spend_matches_baseline():
    user_id = _user("anomaly-calm")
    key_id = _make_key(user_id, "steady-key")
    _spend(key_id, user_id, 7.0, days_ago=3)
    _spend(key_id, user_id, 1.0, days_ago=0.2)
    _make_rule(user_id, threshold=100)

    with patch("router.main.httpx.post") as post:
        _check_and_fire_alerts()

    assert not [p for p in _anomaly_payloads(post) if p.get("target") == "steady-key"]


def test_another_users_key_cannot_trigger_the_alert():
    user_id = _user("anomaly-owner")
    other_id = _user("anomaly-other")
    owned = _make_key(user_id, "owned-key")
    _spend(owned, user_id, 7.0, days_ago=3)
    _spend(owned, user_id, 1.0, days_ago=0.2)
    # A different account with a huge spike must not appear in this rule.
    foreign = _make_key(other_id, "foreign-key")
    _spend(foreign, other_id, 7.0, days_ago=3)
    _spend(foreign, other_id, 50.0, days_ago=0.2)
    _make_rule(user_id, threshold=100)

    with patch("router.main.httpx.post") as post:
        _check_and_fire_alerts()

    assert not [p for p in _anomaly_payloads(post) if p.get("target") == "foreign-key"]
    assert not [p for p in _anomaly_payloads(post) if p.get("target") == "owned-key"]
