import json
import logging
import httpx
from fastapi import APIRouter, HTTPException, Depends
from pydantic import BaseModel, field_validator
from router.db import SessionLocal, AlertRule, AlertEvent
from router.auth import require_user
from datetime import datetime

router = APIRouter()
log = logging.getLogger("routewise")

#

def _validate_webhook_url(url: str):
    import ipaddress
    from urllib.parse import urlparse
    _PRIVATE_RANGES = [
        ipaddress.ip_network("10.0.0.0/8"),
        ipaddress.ip_network("172.16.0.0/12"),
        ipaddress.ip_network("192.168.0.0/16"),
        ipaddress.ip_network("127.0.0.0/8"),
        ipaddress.ip_network("169.254.0.0/16"),
        ipaddress.ip_network("::1/128"),
        ipaddress.ip_network("fc00::/7"),
    ]
    parsed = urlparse(url)
    if parsed.scheme != "https":
        raise ValueError("Webhook URL must use https://")
    host = parsed.hostname
    if not host:
        raise ValueError("Invalid webhook URL")
    try:
        addr = ipaddress.ip_address(host)
        for net in _PRIVATE_RANGES:
            if addr in net:
                raise ValueError("Webhook URL must not point to a private/internal address")
    except ValueError as e:
        if "private" in str(e) or "internal" in str(e):
            raise
        if host.lower() in ("localhost", "metadata.google.internal"):
            raise ValueError("Webhook URL must not point to a private/internal address")


class AlertRuleRequest(BaseModel):
    alert_type: str
    threshold: float
    webhook_url: str

    @field_validator("alert_type")
    @classmethod
    def validate_alert_type(cls, v):
        if v not in ("daily_spend", "error_rate", "latency", "spend_spike", "spend_anomaly", "budget_forecast"):
            raise ValueError("alert_type must be daily_spend, error_rate, latency, spend_spike, spend_anomaly, or budget_forecast")
        return v

    @field_validator("threshold")
    @classmethod
    def validate_threshold_positive(cls, v):
        if v <= 0:
            raise ValueError("threshold must be positive")
        return v

    @field_validator("webhook_url")
    @classmethod
    def validate_webhook(cls, v):
        _validate_webhook_url(v)
        return v


@router.get("/alerts")
def get_alerts(user_id: str = Depends(require_user)):
    session = SessionLocal()
    try:
        rows = session.query(AlertRule).filter(AlertRule.user_id == user_id, AlertRule.is_active == True).all()
        return [
            {
                "id": r.id, "alert_type": r.alert_type, "threshold": r.threshold,
                "webhook_url": r.webhook_url,
                "last_fired_at": r.last_fired_at.isoformat() if r.last_fired_at else None,
                "created_at": r.created_at.isoformat(),
            }
            for r in rows
        ]
    finally:
        session.close()


@router.get("/alerts/history")
def get_alert_history(limit: int = 50, user_id: str = Depends(require_user)):
    """Recent alert fires for this user, newest first, with delivery outcome.

    This is a feed of what actually happened, independent of the rules that
    produced it -- deleting a rule does not erase its history.
    """
    limit = max(1, min(limit, 200))
    session = SessionLocal()
    try:
        rows = (
            session.query(AlertEvent)
            .filter(AlertEvent.user_id == user_id)
            .order_by(AlertEvent.fired_at.desc())
            .limit(limit)
            .all()
        )
        events = []
        for r in rows:
            try:
                payload = json.loads(r.payload) if r.payload else {}
            except (TypeError, ValueError):
                payload = {}
            events.append({
                "id": r.id,
                "rule_id": r.rule_id,
                "alert_type": r.alert_type,
                "threshold": r.threshold,
                "webhook_url": r.webhook_url,
                "message": r.message,
                "delivered": bool(r.delivered),
                "status_code": r.status_code,
                "error": r.error,
                "is_test": bool(r.is_test),
                "fired_at": r.fired_at.isoformat() if r.fired_at else None,
                "payload": payload,
            })
        return events
    finally:
        session.close()


@router.post("/alerts")
def create_alert(req: AlertRuleRequest, user_id: str = Depends(require_user)):
    session = SessionLocal()
    try:
        rule = AlertRule(user_id=user_id, alert_type=req.alert_type, threshold=req.threshold, webhook_url=req.webhook_url)
        session.add(rule)
        session.commit()
        session.refresh(rule)
        return {"id": rule.id, "alert_type": rule.alert_type, "threshold": rule.threshold, "webhook_url": rule.webhook_url}
    finally:
        session.close()


@router.post("/alerts/{alert_id}/test")
def test_alert(alert_id: int, user_id: str = Depends(require_user)):
    """Send one sample payload to a rule's webhook so setup can be verified.

    A test is deliberately not a real fire: it does not set last_fired_at and
    therefore cannot swallow a genuine alert through the cooldown. It *is*
    recorded in the history feed, marked is_test, so the delivery result is
    still visible after the request returns.
    """
    session = SessionLocal()
    try:
        rule = (
            session.query(AlertRule)
            .filter(AlertRule.id == alert_id, AlertRule.user_id == user_id, AlertRule.is_active == True)
            .first()
        )
        if not rule:
            raise HTTPException(status_code=404, detail="Alert rule not found")
        try:
            _validate_webhook_url(rule.webhook_url)
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))

        now = datetime.utcnow()
        payload = {
            "alert_type": rule.alert_type,
            "threshold": float(rule.threshold),
            "current_value": float(rule.threshold),
            "message": f"Test alert: the {rule.alert_type} rule is configured correctly.",
            "test": True,
        }
        delivered = False
        status_code = None
        error = None
        try:
            resp = httpx.post(rule.webhook_url, json=payload, timeout=5, follow_redirects=False)
            status_code = resp.status_code if isinstance(resp.status_code, int) else None
            delivered = bool(resp.is_success) if status_code is not None else False
            if not delivered:
                error = f"webhook returned HTTP {status_code}" if status_code is not None else "webhook returned no status"
        except Exception as e:
            error = str(e)

        session.add(AlertEvent(
            rule_id=rule.id,
            user_id=rule.user_id,
            alert_type=rule.alert_type,
            threshold=float(rule.threshold),
            webhook_url=rule.webhook_url,
            message=payload["message"],
            payload=json.dumps(payload, default=str),
            delivered=delivered,
            status_code=status_code,
            error=error,
            is_test=True,
            fired_at=now,
        ))
        session.commit()
        return {"delivered": delivered, "status_code": status_code, "error": error}
    finally:
        session.close()


@router.delete("/alerts/{alert_id}")
def delete_alert(alert_id: int, user_id: str = Depends(require_user)):
    session = SessionLocal()
    try:
        rule = session.query(AlertRule).filter(AlertRule.id == alert_id, AlertRule.user_id == user_id).first()
        if not rule:
            raise HTTPException(status_code=404, detail="Alert rule not found")
        rule.is_active = False
        session.commit()
        return {"deleted": alert_id}
    finally:
        session.close()
