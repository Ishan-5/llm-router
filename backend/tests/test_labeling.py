"""Prompt labeling: record the tier a request should have used.

Thumbs up/down judges the answer. A tier label judges the routing decision, and
the queue pairs the two so a human correction can be reviewed later. These tests
pin the write path, the ownership check, clearing a label, and the queue's
ordering and agreement stats.
"""
from datetime import datetime, timedelta

from fastapi.testclient import TestClient

from router.auth import invalidate_key_cache
from router.db import ApiKey, RequestLog, SessionLocal
from router.main import app

client = TestClient(app)

USER_ID = "labeling-user-1"


def _key(name, user_id=USER_ID):
    session = SessionLocal()
    try:
        key = ApiKey(key=f"rw_label_{name}", name=name, user_id=user_id, is_active=True)
        session.add(key)
        session.commit()
        session.refresh(key)
        return key
    finally:
        session.close()


def _log(key, *, tier="cheap", feedback=None, reason=None, created_at=None):
    session = SessionLocal()
    try:
        entry = RequestLog(
            api_key_id=key.id,
            user_id=key.user_id,
            query="should this have been cheap?",
            intended_tier=tier,
            tier=tier,
            model_id="test-model",
            difficulty_score=2.0,
            cost_usd=0.01,
            input_tokens=10,
            output_tokens=10,
            latency_ms=10.0,
            feedback=feedback,
            feedback_reason=reason,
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


def _label(key, log_id, tier):
    return client.post(
        "/route/label",
        headers=_headers(key),
        json={"request_log_id": log_id, "expected_tier": tier},
    )


def setup_function():
    invalidate_key_cache()


def teardown_function():
    invalidate_key_cache()


def test_label_records_expected_tier_and_reports_agreement():
    key = _key("agree")
    log_id = _log(key, tier="cheap")

    res = _label(key, log_id, "cheap")

    assert res.status_code == 200
    body = res.json()
    assert body["expected_tier"] == "cheap"
    assert body["routed_tier"] == "cheap"
    assert body["agrees"] is True


def test_label_can_disagree_with_the_router():
    key = _key("disagree")
    log_id = _log(key, tier="cheap")

    body = _label(key, log_id, "frontier").json()

    assert body["expected_tier"] == "frontier"
    assert body["agrees"] is False


def test_clearing_a_label_removes_it():
    key = _key("clear")
    log_id = _log(key, tier="mid")
    _label(key, log_id, "frontier")

    body = _label(key, log_id, None).json()

    assert body["expected_tier"] is None
    assert body["agrees"] is False


def test_invalid_tier_is_rejected():
    key = _key("invalid")
    log_id = _log(key)

    res = _label(key, log_id, "platinum")

    assert res.status_code == 422


def test_cannot_label_another_keys_request():
    key = _key("owner")
    other = _key("other", user_id="labeling-other")
    log_id = _log(other)

    res = _label(key, log_id, "cheap")

    assert res.status_code == 404


def test_queue_puts_downvoted_and_unlabeled_first_with_agreement_stats():
    key = _key("queue")
    now = datetime.utcnow()
    good = _log(key, tier="cheap", created_at=now - timedelta(minutes=5))
    down = _log(key, tier="cheap", feedback="down", reason="too shallow", created_at=now - timedelta(minutes=4))
    unlabeled = _log(key, tier="mid", created_at=now - timedelta(minutes=3))
    _label(key, good, "cheap")
    _label(key, down, "frontier")

    res = client.get("/labeling/queue", headers=_headers(key))

    assert res.status_code == 200
    data = res.json()
    assert data["stats"]["requests_total"] == 3
    assert data["stats"]["labeled"] == 2
    assert data["stats"]["agrees"] == 1
    assert data["stats"]["agreement_pct"] == 50.0
    assert data["stats"]["unlabeled"] == 1

    ids = [item["id"] for item in data["items"]]
    # Down-voted floats above the unlabeled request even though it is older.
    assert ids.index(down) < ids.index(unlabeled)
    assert unlabeled in ids
    assert data["items"][ids.index(down)]["feedback_reason"] == "too shallow"
    assert data["items"][ids.index(good)]["expected_tier"] == "cheap"
