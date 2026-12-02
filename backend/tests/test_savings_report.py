"""Shareable savings report and the feature-tag cost explorer.

Both endpoints answer finance questions from the same request log: the report
sums the whole window, the explorer groups it by tag. The important invariants
are that the frontier comparison uses the same token math as analytics, cache
hits do not invent savings, and an empty account returns zeros rather than an
error.
"""
from datetime import datetime
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from router.config import MODEL_CONFIG
from router.db import ApiKey, RequestLog, SessionLocal
from router.main import app

client = TestClient(app)

USER_ID = "report-user-1"


def _key(name):
    session = SessionLocal()
    try:
        key = ApiKey(
            key=f"rw_report_{name}_{uuid4().hex[:8]}",
            name=name,
            user_id=USER_ID,
            is_active=True,
        )
        session.add(key)
        session.commit()
        session.refresh(key)
        return key
    finally:
        session.close()


def _log(key, *, tier, cost, input_tokens=0, output_tokens=0, feature_tag=None,
         cache_hit=False, tokens_saved_usd=None, latency_ms=10.0, user_id=USER_ID):
    session = SessionLocal()
    try:
        session.add(RequestLog(
            api_key_id=key.id,
            user_id=user_id,
            query="report test",
            intended_tier=tier,
            tier=tier,
            model_id="test-model",
            cost_usd=cost,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            feature_tag=feature_tag,
            cache_hit=cache_hit,
            tokens_saved_usd=tokens_saved_usd,
            latency_ms=latency_ms,
            created_at=datetime.utcnow(),
        ))
        session.commit()
    finally:
        session.close()


def _headers(key):
    return {"Authorization": f"Bearer {key.key}"}


@pytest.fixture()
def seeded_key():
    key = _key("seeded")
    _log(key, tier="cheap", cost=0.10, input_tokens=1_000_000, feature_tag="checkout", latency_ms=100.0)
    _log(key, tier="cheap", cost=0.0, cache_hit=True, feature_tag="checkout",
         tokens_saved_usd=0.05, latency_ms=5.0)
    _log(key, tier="frontier", cost=0.50, output_tokens=1_000_000, feature_tag="search", latency_ms=300.0)
    return key


def test_savings_report_sums_spend_and_frontier_equivalent(seeded_key):
    res = client.get("/report/savings?days=30", headers=_headers(seeded_key))

    assert res.status_code == 200
    data = res.json()
    summary = data["summary"]
    frontier = MODEL_CONFIG["frontier"]
    hypothetical = (
        1_000_000 / 1_000_000 * frontier["price_per_m_input"]
        + 1_000_000 / 1_000_000 * frontier["price_per_m_output"]
    )

    assert summary["requests"] == 3
    assert summary["cost_usd"] == pytest.approx(0.60)
    assert summary["hypothetical_frontier_usd"] == pytest.approx(hypothetical)
    assert summary["savings_usd"] == pytest.approx(hypothetical - 0.60)
    assert summary["savings_pct"] == pytest.approx(round((hypothetical - 0.60) / hypothetical * 100, 1))
    assert summary["cache_hits"] == 1
    assert summary["cache_hit_rate_pct"] == pytest.approx(33.3)
    assert summary["cache_savings_usd"] == pytest.approx(0.05)
    assert summary["avg_latency_ms"] == pytest.approx(135.0)
    assert "saved" in data["headline"].lower()
    assert data["window_days"] == 30


def test_savings_report_breaks_down_tiers_teams_and_tags(seeded_key):
    data = client.get("/report/savings", headers=_headers(seeded_key)).json()

    tiers = {row["tier"]: row for row in data["by_tier"]}
    assert tiers["cheap"]["requests"] == 2
    assert tiers["cheap"]["cost_usd"] == pytest.approx(0.10)
    assert tiers["frontier"]["requests"] == 1
    assert tiers["frontier"]["cost_usd"] == pytest.approx(0.50)

    tags = {row["tag"]: row for row in data["top_tags"]}
    assert tags["search"]["cost_usd"] == pytest.approx(0.50)
    assert tags["checkout"]["requests"] == 2


def test_savings_report_is_empty_but_valid_for_a_new_key():
    key = _key("empty")

    data = client.get("/report/savings", headers=_headers(key)).json()

    assert data["summary"]["requests"] == 0
    assert data["summary"]["cost_usd"] == 0.0
    assert data["summary"]["savings_usd"] == 0.0
    assert data["summary"]["cache_hit_rate_pct"] == 0.0
    assert data["by_tier"] == []
    assert "0 requests" in data["headline"]


def test_tag_explorer_groups_spend_cache_and_tier_mix(seeded_key):
    data = client.get("/analytics/tags?days=30", headers=_headers(seeded_key)).json()

    assert data["window_days"] == 30
    assert data["total_requests"] == 3
    assert data["tag_count"] == 2

    tags = {row["tag"]: row for row in data["tags"]}
    checkout = tags["checkout"]
    assert checkout["requests"] == 2
    assert checkout["cost_usd"] == pytest.approx(0.10)
    assert checkout["cache_hits"] == 1
    assert checkout["cache_hit_rate_pct"] == pytest.approx(50.0)
    assert checkout["tier_mix"] == {"cheap": 2}
    assert checkout["hypothetical_frontier_usd"] == pytest.approx(0.27)
    assert checkout["savings_usd"] == pytest.approx(0.17)

    search = tags["search"]
    assert search["requests"] == 1
    assert search["tier_mix"] == {"frontier": 1}
    assert search["hypothetical_frontier_usd"] == pytest.approx(1.10)

    # Most expensive tag first.
    assert data["tags"][0]["tag"] == "search"


def test_tag_explorer_handles_untagged_traffic_and_empty_accounts():
    key = _key("untagged")
    _log(key, tier="cheap", cost=0.02)

    data = client.get("/analytics/tags", headers=_headers(key)).json()

    assert data["tags"][0]["tag"] == "(untagged)"
    assert data["tags"][0]["requests"] == 1

    empty = _key("empty-tags")
    empty_data = client.get("/analytics/tags", headers=_headers(empty)).json()
    assert empty_data["tags"] == []
    assert empty_data["total_requests"] == 0
