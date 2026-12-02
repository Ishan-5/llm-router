"""Alert history: an alert feed you can inspect, not just a silent webhook.

``last_fired_at`` only proves an alert fired; it cannot show what was sent or
whether the webhook accepted it. These tests drive a real fire and assert the
event is recorded with the delivery outcome, then read it back over HTTP.
"""
from datetime import datetime
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from router.auth import require_user
from router.db import AlertEvent, AlertRule, ApiKey, RequestLog, SessionLocal
from router.main import _check_and_fire_alerts, app

client = TestClient(app)
WEBHOOK = "https://example.com/hooks/routewise"


def _user(prefix):
    return f"{prefix}-{datetime.utcnow().timestamp()}"


def _seed_breaching_rule(user_id):
    """One key with spend over the threshold plus a daily_spend rule."""
    session = SessionLocal()
    try:
        key = ApiKey(
            key=f"rw_{user_id}",
            name="history-test",
            user_id=user_id,
            is_active=True,
        )
        session.add(key)
        session.commit()
        session.refresh(key)
        session.add(RequestLog(
            api_key_id=key.id,
            user_id=user_id,
            query="history test",
            intended_tier="cheap",
            tier="cheap",
            model_id="test-model",
            cost_usd=5.0,
            input_tokens=10,
            output_tokens=10,
            latency_ms=10.0,
            created_at=datetime.utcnow(),
        ))
        rule = AlertRule(
            user_id=user_id,
            alert_type="daily_spend",
            threshold=1.0,
            webhook_url=WEBHOOK,
            is_active=True,
        )
        session.add(rule)
        session.commit()
    finally:
        session.close()


def _events_for(user_id):
    session = SessionLocal()
    try:
        return (
            session.query(AlertEvent)
            .filter(AlertEvent.user_id == user_id)
            .order_by(AlertEvent.fired_at.desc())
            .all()
        )
    finally:
        session.close()


def _seed_rule(user_id):
    session = SessionLocal()
    try:
        rule = AlertRule(
            user_id=user_id,
            alert_type="daily_spend",
            threshold=1.0,
            webhook_url=WEBHOOK,
            is_active=True,
        )
        session.add(rule)
        session.commit()
        session.refresh(rule)
        return rule.id
    finally:
        session.close()


def _post_test(rule_id, user_id, response):
    app.dependency_overrides[require_user] = lambda: user_id
    try:
        with patch("router.routes.alerts.httpx.post") as post:
            post.return_value = response
            return client.post(f"/alerts/{rule_id}/test")
    finally:
        app.dependency_overrides.pop(require_user, None)


def test_successful_delivery_is_recorded_as_delivered():
    user_id = _user("history-ok")
    _seed_breaching_rule(user_id)

    with patch("router.main.httpx.post") as post:
        post.return_value = MagicMock(status_code=200, is_success=True)
        _check_and_fire_alerts()

    events = _events_for(user_id)
    assert len(events) == 1
    event = events[0]
    assert event.alert_type == "daily_spend"
    assert event.delivered is True
    assert event.status_code == 200
    assert event.error is None
    assert "Daily spend" in event.message
    assert event.threshold == 1.0


def test_failed_delivery_is_recorded_with_the_error():
    user_id = _user("history-fail")
    _seed_breaching_rule(user_id)

    with patch("router.main.httpx.post") as post:
        post.return_value = MagicMock(status_code=500, is_success=False)
        _check_and_fire_alerts()

    events = _events_for(user_id)
    assert len(events) == 1
    event = events[0]
    assert event.delivered is False
    assert event.status_code == 500
    assert "500" in event.error


def test_history_endpoint_returns_the_fired_alert():
    user_id = _user("history-api")
    _seed_breaching_rule(user_id)

    with patch("router.main.httpx.post") as post:
        post.return_value = MagicMock(status_code=200, is_success=True)
        _check_and_fire_alerts()

    app.dependency_overrides[require_user] = lambda: user_id
    try:
        resp = client.get("/alerts/history")
    finally:
        app.dependency_overrides.pop(require_user, None)

    assert resp.status_code == 200
    body = resp.json()
    assert len(body) == 1
    assert body[0]["alert_type"] == "daily_spend"
    assert body[0]["delivered"] is True
    assert body[0]["status_code"] == 200
    assert "Daily spend" in body[0]["message"]
    assert body[0]["payload"]["current_value"] == 5.0


def test_test_endpoint_delivers_and_records_a_test_event():
    user_id = _user("history-test-ok")
    rule_id = _seed_rule(user_id)

    resp = _post_test(rule_id, user_id, MagicMock(status_code=204, is_success=True))

    assert resp.status_code == 200
    assert resp.json() == {"delivered": True, "status_code": 204, "error": None}

    events = _events_for(user_id)
    assert len(events) == 1
    assert events[0].is_test is True
    assert events[0].delivered is True
    assert events[0].status_code == 204

    # A manual test must not arm the cooldown on the real rule.
    session = SessionLocal()
    try:
        rule = session.query(AlertRule).filter(AlertRule.id == rule_id).first()
        assert rule.last_fired_at is None
    finally:
        session.close()


def test_test_endpoint_reports_a_failed_delivery():
    user_id = _user("history-test-fail")
    rule_id = _seed_rule(user_id)

    resp = _post_test(rule_id, user_id, MagicMock(status_code=500, is_success=False))

    assert resp.status_code == 200
    assert resp.json() == {
        "delivered": False,
        "status_code": 500,
        "error": "webhook returned HTTP 500",
    }

    events = _events_for(user_id)
    assert len(events) == 1
    assert events[0].is_test is True
    assert events[0].delivered is False
    assert "500" in events[0].error


def test_test_endpoint_will_not_test_another_users_rule():
    owner = _user("history-owner")
    stranger = _user("history-stranger")
    rule_id = _seed_rule(owner)

    app.dependency_overrides[require_user] = lambda: stranger
    try:
        with patch("router.routes.alerts.httpx.post") as post:
            resp = client.post(f"/alerts/{rule_id}/test")
    finally:
        app.dependency_overrides.pop(require_user, None)

    assert resp.status_code == 404
    post.assert_not_called()
    assert _events_for(owner) == []
