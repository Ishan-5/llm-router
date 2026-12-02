"""Budget-forecast alerts: warn before a monthly cap runs out.

The alert is a projection, not a spend threshold, so the interesting cases are
(a) a budget that is clearly going to run out inside the requested runway and
(b) a comfortable budget that must stay quiet.
"""
from datetime import datetime
from unittest.mock import MagicMock, patch

from router.db import AlertRule, ApiKey, RequestLog, SessionLocal
from router.main import _check_and_fire_alerts

WEBHOOK = "https://example.com/hooks/routewise"


def _user(prefix):
    return f"{prefix}-{datetime.utcnow().timestamp()}"


def _make_key(user_id, *, name, budget, spend):
    session = SessionLocal()
    key = ApiKey(
        key=f"rw_{user_id}_{name}",
        name=name,
        user_id=user_id,
        monthly_budget_usd=budget,
        is_active=True,
    )
    session.add(key)
    session.commit()
    session.refresh(key)
    if spend:
        session.add(RequestLog(
            api_key_id=key.id,
            user_id=user_id,
            query="chargeback test",
            intended_tier="cheap",
            tier="cheap",
            model_id="test-model",
            cost_usd=spend,
            input_tokens=10,
            output_tokens=10,
            latency_ms=10.0,
            created_at=datetime.utcnow(),
        ))
        session.commit()
    key_id = key.id
    session.close()
    return key_id


def _make_rule(user_id, threshold):
    session = SessionLocal()
    rule = AlertRule(
        user_id=user_id,
        alert_type="budget_forecast",
        threshold=threshold,
        webhook_url=WEBHOOK,
        is_active=True,
    )
    session.add(rule)
    session.commit()
    rule_id = rule.id
    session.close()
    return rule_id


def _forecast_calls(post):
    return [
        call.kwargs["json"]
        for call in post.call_args_list
        if call.kwargs.get("json", {}).get("alert_type") == "budget_forecast"
    ]


def test_budget_forecast_fires_when_runway_is_short():
    user_id = _user("forecast-short")
    _make_key(user_id, name="support-bot", budget=10.0, spend=9.0)
    _make_rule(user_id, threshold=7)

    with patch("router.main.httpx.post") as post:
        post.return_value = MagicMock(status_code=200, is_success=True)
        _check_and_fire_alerts()

    payloads = _forecast_calls(post)
    assert payloads, "expected a budget_forecast webhook"
    payload = payloads[-1]
    assert payload["scope"] == "key"
    assert payload["target"] == "support-bot"
    assert payload["budget_usd"] == 10.0
    assert payload["spent_usd"] == 9.0
    assert payload["will_exceed_budget"] is True
    assert "Budget forecast" in payload["message"]


def test_budget_forecast_stays_quiet_when_budget_is_comfortable():
    user_id = _user("forecast-calm")
    _make_key(user_id, name="healthy-bot", budget=1000.0, spend=1.0)
    _make_rule(user_id, threshold=7)

    with patch("router.main.httpx.post") as post:
        _check_and_fire_alerts()

    assert not _forecast_calls(post)
