"""Parity tests for the Python SDK.

Every public wrapper is a thin HTTP client, so the thing worth testing is the
URL, method and payload it sends. These use a fake ``requests`` module so no
network call is made and the assertions stay at the exact seam a regression
would cross.
"""
import sys
from pathlib import Path

import requests
import pytest

REPO = Path(__file__).resolve().parents[2]
SDK_DIR = REPO / "sdk"
if str(SDK_DIR) not in sys.path:
    sys.path.insert(0, str(SDK_DIR))

from routewise import RouteWiseClient, ValidationError  # noqa: E402


class FakeResponse:
    def __init__(self, payload=None, text="", status_code=200):
        self._payload = payload
        self.text = text
        self.status_code = status_code

    @property
    def ok(self):
        return self.status_code < 400

    def json(self):
        return self._payload


class Recorder:
    def __init__(self):
        self.calls = []
        self.response = FakeResponse({"ok": True})

    def post(self, url, headers=None, json=None, timeout=None, stream=False):
        self.calls.append(
            {
                "method": "POST",
                "url": url,
                "headers": headers,
                "json": json,
                "timeout": timeout,
                "stream": stream,
            }
        )
        return self.response

    def get(self, url, headers=None, params=None, timeout=None, stream=False):
        self.calls.append(
            {
                "method": "GET",
                "url": url,
                "headers": headers,
                "params": params,
                "timeout": timeout,
            }
        )
        return self.response


@pytest.fixture
def rec(monkeypatch):
    recorder = Recorder()
    monkeypatch.setattr(requests, "post", recorder.post)
    monkeypatch.setattr(requests, "get", recorder.get)
    return recorder


@pytest.fixture
def client():
    return RouteWiseClient(api_key="rw_test", base_url="https://example.com")


def test_explain_posts_to_route_explain(client, rec):
    client.explain("q", threshold=2, model="lisa", override_tier="frontier")
    call = rec.calls[-1]
    assert call["method"] == "POST"
    assert call["url"] == "https://example.com/route/explain"
    assert call["json"] == {
        "query": "q",
        "threshold": 2,
        "override_tier": "frontier",
        "support_mode": "3tier",
    }


def test_feedback_posts_reason_and_label(client, rec):
    client.feedback(7, "down", reason="wrong tier", expected_tier="mid")
    call = rec.calls[-1]
    assert call["url"] == "https://example.com/route/feedback"
    assert call["json"] == {
        "request_log_id": 7,
        "feedback": "down",
        "reason": "wrong tier",
        "expected_tier": "mid",
    }


def test_feedback_rejects_unknown_sentiment(client):
    with pytest.raises(ValidationError):
        client.feedback(1, "maybe")


def test_label_posts_expected_tier_and_allows_clear(client, rec):
    client.label(3, "frontier")
    assert rec.calls[-1]["json"] == {"request_log_id": 3, "expected_tier": "frontier"}
    client.label(3, None)
    assert rec.calls[-1]["json"] == {"request_log_id": 3, "expected_tier": None}


def test_evaluate_trims_and_caps_queries(client, rec):
    client.evaluate(["  a ", "", "b"] + [f"q{i}" for i in range(60)])
    call = rec.calls[-1]
    assert call["url"] == "https://example.com/evaluate"
    assert call["json"]["queries"][:2] == ["a", "b"]
    assert len(call["json"]["queries"]) == 50


def test_evaluate_rejects_all_blank(client):
    with pytest.raises(ValidationError):
        client.evaluate([" ", ""])


def test_get_logs_forwards_every_filter(client, rec):
    client.get_logs(
        limit=500,
        team="growth",
        feature="onboarding",
        tier="cheap",
        cache_hit=False,
        budget_capped=True,
        query="refund",
    )
    call = rec.calls[-1]
    assert call["url"] == "https://example.com/logs"
    assert call["params"] == {
        "limit": 100,
        "team_id": "growth",
        "feature_tag": "onboarding",
        "tier": "cheap",
        "cache_hit": "false",
        "budget_capped": "true",
        "q": "refund",
    }


def test_export_logs_csv_returns_text(client, rec):
    rec.response = FakeResponse(text="id,tier\n1,cheap\n")
    body = client.export_logs_csv(limit=9999, team="growth")
    call = rec.calls[-1]
    assert call["url"] == "https://example.com/export/logs.csv"
    assert call["params"] == {"limit": 5000, "team_id": "growth"}
    assert body == "id,tier\n1,cheap\n"


def test_export_chargeback_csv_clamps_days(client, rec):
    rec.response = FakeResponse(text="group,cost\n")
    client.export_chargeback_csv(days=999)
    assert rec.calls[-1]["url"] == "https://example.com/export/chargeback.csv"
    assert rec.calls[-1]["params"] == {"days": 365}


def test_reporting_endpoints_hit_their_paths(client, rec):
    client.get_savings_report(days=7)
    assert rec.calls[-1]["url"] == "https://example.com/report/savings"
    assert rec.calls[-1]["params"] == {"days": 7}

    client.get_spend_insights(window_hours=999)
    assert rec.calls[-1]["url"] == "https://example.com/spend-insights"
    assert rec.calls[-1]["params"] == {"window_hours": 168}

    client.get_tag_analytics(days=0)
    assert rec.calls[-1]["url"] == "https://example.com/analytics/tags"
    assert rec.calls[-1]["params"] == {"days": 1}

    client.get_policy_analytics()
    assert rec.calls[-1]["url"] == "https://example.com/policy-analytics"

    client.get_reliability()
    assert rec.calls[-1]["url"] == "https://example.com/stats/reliability"

    client.get_compare()
    assert rec.calls[-1]["url"] == "https://example.com/compare"

    client.get_calibrate()
    assert rec.calls[-1]["url"] == "https://example.com/calibrate"


def test_labeling_queue_clamps_limit(client, rec):
    client.get_labeling_queue(limit=500)
    assert rec.calls[-1]["url"] == "https://example.com/labeling/queue"
    assert rec.calls[-1]["params"] == {"limit": 100}


def test_simulate_posts_a_clamped_estimate_request(client, rec):
    client.simulate(
        source="queries",
        queries=["  a ", "b"],
        policy="3tier",
        threshold=5,
        max_tier="mid",
        limit=9999,
    )
    call = rec.calls[-1]
    assert call["url"] == "https://example.com/simulate"
    assert call["json"] == {
        "source": "queries",
        "limit": 500,
        "policy": "3tier",
        "threshold": 2.0,
        "queries": ["a", "b"],
        "max_tier": "mid",
    }


def test_simulate_rejects_bad_policy(client):
    with pytest.raises(ValidationError):
        client.simulate(policy="4tier")


def test_provider_health_and_timeline(client, rec):
    client.get_provider_health()
    assert rec.calls[-1]["url"] == "https://example.com/providers/health"

    client.get_provider_timeline(limit=999, hours=0)
    assert rec.calls[-1]["url"] == "https://example.com/providers/timeline"
    assert rec.calls[-1]["params"] == {"limit": 200, "hours": 1}


def test_api_key_and_spend_tags_are_sent_as_headers(client, rec):
    client.explain("q", team="growth", feature="onboarding")
    headers = rec.calls[-1]["headers"]
    assert headers["Authorization"] == "Bearer rw_test"
    assert headers["X-RouteWise-Team"] == "growth"
    assert headers["X-RouteWise-Feature"] == "onboarding"
