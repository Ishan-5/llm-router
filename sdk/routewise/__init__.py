"""
routewise -- Python client for the routewise LLM router.
Wraps HTTP calls to /route, /route/stream, /route/explain, /v1/chat/completions,
plus logging, evaluation, savings and provider-health endpoints.
"""
import json
import requests
from typing import Optional

DEFAULT_BASE_URL = "https://llm-router-d2b2.onrender.com"

# Friendly product names → backend support_mode. "emma" is the generic router
# (the default), "lisa" is the 3-tier customer-support policy, "kate" is the
# 2-tier customer-support policy.
MODELS = {
    "emma": None,      # generic — regular difficulty routing
    "lisa": "3tier",   # support · cheap / mid / frontier
    "kate": "2tier",   # support · cheap / frontier only
}


class _ModelMapping:
    """Validates the product names accepted by ask()/ask_stream()."""

    @staticmethod
    def resolve(model: str | None, support_mode: str | None) -> str | None:
        if support_mode:
            if support_mode not in ("generic", "2tier", "3tier"):
                raise ValidationError(f"[400] support_mode must be one of generic, 2tier, 3tier")
            return None if support_mode == "generic" else support_mode
        if model:
            key = model.strip().lower()
            if key not in MODELS:
                raise ValidationError(f"[400] model must be one of {', '.join(MODELS)}")
            return MODELS[key]
        return None


class RouteWiseError(Exception):
    """Raised when the API returns a non-2xx response."""
    pass


class ValidationError(RouteWiseError):
    """Raised when the API rejects the request due to invalid input (400)."""
    pass


class AuthError(RouteWiseError):
    """Raised when the API key is missing, invalid, or rate-limited (401/429)."""
    pass


class AllTiersFailedError(RouteWiseError):
    """Raised when every provider tier failed and no response could be returned (503)."""
    pass


def _raise_for_status(response: requests.Response):
    if response.ok:
        return
    try:
        detail = response.json().get("detail", response.text)
    except Exception:
        detail = response.text

    if response.status_code == 400:
        raise ValidationError(f"[400] {detail}")
    elif response.status_code in (401, 403):
        raise AuthError(f"[{response.status_code}] {detail}")
    elif response.status_code == 429:
        raise AuthError(f"[429] {detail}")
    elif response.status_code == 503:
        raise AllTiersFailedError(f"[503] {detail}")
    else:
        raise RouteWiseError(f"[{response.status_code}] {detail}")


class RouteWiseClient:
    def __init__(self, api_key: str, base_url: str = DEFAULT_BASE_URL, timeout: int = 30,
                 team: Optional[str] = None, feature: Optional[str] = None):
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self.team = team
        self.feature = feature
        self._byom_config: dict = {}

    def _headers(self, team: Optional[str] = None, feature: Optional[str] = None) -> dict:
        """Auth plus the optional spend tags.

        Tags are sent as headers, not fields, so the request payload stays
        byte-identical to what a caller would send without them. A per-call
        value wins over the client-level default, and an empty one is omitted
        entirely rather than sent blank.
        """
        headers = {"Authorization": f"Bearer {self.api_key}"}
        resolved_team = team if team is not None else self.team
        resolved_feature = feature if feature is not None else self.feature
        if resolved_team:
            headers["X-RouteWise-Team"] = resolved_team
        if resolved_feature:
            headers["X-RouteWise-Feature"] = resolved_feature
        return headers

    def _apply_byom(self, payload: dict, user_api_keys: dict | None = None):
        """Merge in-memory BYOM config (set via configure()) into a request payload.
        byom_config carries provider + model per tier; user_api_keys carries the keys."""
        if self._byom_config:
            payload["byom_config"] = {
                tier: {"provider": cfg["provider"], "model_id": cfg["model_id"]}
                for tier, cfg in self._byom_config.items()
                if cfg.get("provider") and cfg.get("model_id")
            }
        keys = {
            tier: cfg["api_key"]
            for tier, cfg in self._byom_config.items()
            if cfg.get("api_key")
        }
        keys = {**keys, **(user_api_keys or {})}
        if keys:
            payload["user_api_keys"] = keys

    def _get_text(self, path: str, params: dict | None = None) -> str:
        """GET an endpoint that returns text (CSV) instead of JSON."""
        response = requests.get(
            f"{self.base_url}{path}",
            headers=self._headers(),
            params=params,
            timeout=self.timeout,
        )
        _raise_for_status(response)
        return response.text

    def ask(
        self,
        query: str,
        override_tier: Optional[str] = None,
        bypass_cache: bool = False,
        user_api_keys: Optional[dict] = None,
        model: Optional[str] = None,
        support_mode: Optional[str] = None,
        team: Optional[str] = None,
        feature: Optional[str] = None,
    ) -> dict:
        """
        Send a query through the router. Returns the full response dict
        (response text, tier used, cost, latency, cache_hit, etc.)

        override_tier: optionally force "cheap", "mid", or "frontier"
        bypass_cache: skip semantic cache for this request
        user_api_keys: { "cheap": "key", "mid": "key", "frontier": "key" }
                       overrides keys for this single request only.
                       If not passed, uses keys set via configure().
        model: product name to pick a difficulty policy —
               "emma" (generic, default), "lisa" (3-tier support), "kate" (2-tier support)
        support_mode: raw policy id ("generic", "2tier", "3tier"). If given it
                      wins over model.
        team / feature: optional spend tags, so the dashboard can group this
                        request's cost. Client-level defaults are used if omitted.
        """
        payload = {"query": query}
        if override_tier:
            payload["override_tier"] = override_tier
        if bypass_cache:
            payload["bypass_cache"] = True

        resolved = _ModelMapping.resolve(model, support_mode)
        if resolved:
            payload["support_mode"] = resolved

        self._apply_byom(payload, user_api_keys)

        response = requests.post(
            f"{self.base_url}/route",
            headers=self._headers(team, feature),
            json=payload,
            timeout=self.timeout,
        )
        _raise_for_status(response)
        return response.json()

    def ask_stream(
        self,
        query: str,
        override_tier: Optional[str] = None,
        bypass_cache: bool = False,
        user_api_keys: Optional[dict] = None,
        model: Optional[str] = None,
        support_mode: Optional[str] = None,
        team: Optional[str] = None,
        feature: Optional[str] = None,
    ):
        """
        Streaming version of ask(). Yields text chunks, then a final dict
        with metadata (tier, cost, model_id, tokens).

        model: "emma" (generic), "lisa" (3-tier support), "kate" (2-tier support), or None.
        support_mode: raw policy id ("generic", "2tier", "3tier"); wins over model.

        Usage:
            for item in client.ask_stream("Explain quantum computing"):
                if isinstance(item, str):
                    print(item, end="", flush=True)
                else:
                    print(f"\n--- {item['tier']} | ${item['cost_usd']:.4f} ---")
        """
        payload = {"query": query}
        if override_tier:
            payload["override_tier"] = override_tier
        if bypass_cache:
            payload["bypass_cache"] = True

        resolved = _ModelMapping.resolve(model, support_mode)
        if resolved:
            payload["support_mode"] = resolved

        self._apply_byom(payload, user_api_keys)

        response = requests.post(
            f"{self.base_url}/route/stream",
            headers=self._headers(team, feature),
            json=payload,
            timeout=self.timeout,
            stream=True,
        )
        _raise_for_status(response)

        for line in response.iter_lines():
            if not line:
                continue
            decoded = line.decode()
            if not decoded.startswith("data: "):
                continue
            try:
                event = json.loads(decoded[6:])
            except json.JSONDecodeError:
                continue

            if event.get("type") == "chunk":
                yield event.get("text", "")
            elif event.get("type") == "done":
                yield {
                    "tier": event.get("routed_to"),
                    "model_id": event.get("model_id", event.get("routed_to")),
                    "cost_usd": event.get("cost_usd", 0),
                    "latency_ms": event.get("latency_ms", 0),
                    "cache_hit": event.get("cache_hit", False),
                    "difficulty_score": event.get("difficulty_score"),
                    "support_mode": event.get("support_mode"),
                }
                return
            elif event.get("type") == "error":
                raise RouteWiseError(event.get("detail", "Stream error"))
            elif event.get("type") == "meta":
                pass  # intermediate metadata, skip

    def chat(
        self,
        messages: list,
        model: str = "auto",
        stream: bool = False,
        max_tokens: Optional[int] = None,
        temperature: Optional[float] = None,
        team: Optional[str] = None,
        feature: Optional[str] = None,
    ) -> dict:
        """
        OpenAI-compatible /v1/chat/completions endpoint.
        Drop-in replacement for openai.ChatCompletion.create().

        model: "auto" for ML routing, "cheap"/"mid"/"frontier" to force a tier,
               or a product name ("emma"/"lisa"/"kate") to use that difficulty
               policy (generic / 3-tier support / 2-tier support).
        messages: [{"role": "user", "content": "..."}] (same as OpenAI format)
        stream: if True, returns an iterator of chunk dicts
        max_tokens: optional token limit
        temperature: optional temperature
        team / feature: optional spend tags (client defaults apply if omitted)

        Returns a dict matching the OpenAI chat completion response format.
        """
        payload = {"model": model, "messages": messages}
        if max_tokens is not None:
            payload["max_tokens"] = max_tokens
        if temperature is not None:
            payload["temperature"] = temperature
        if stream:
            payload["stream"] = True

        response = requests.post(
            f"{self.base_url}/v1/chat/completions",
            headers={**self._headers(team, feature), "Content-Type": "application/json"},
            json=payload,
            timeout=self.timeout,
            stream=stream,
        )
        _raise_for_status(response)

        if not stream:
            return response.json()

        return self._chat_stream(response)

    def _chat_stream(self, response: requests.Response):
        """Internal generator for streaming chat responses."""
        for line in response.iter_lines():
            if not line:
                continue
            decoded = line.decode()
            if decoded == "data: [DONE]":
                return
            if not decoded.startswith("data: "):
                continue
            try:
                chunk = json.loads(decoded[6:])
                yield chunk
            except json.JSONDecodeError:
                continue

    def configure(
        self,
        cheap: Optional[dict] = None,
        mid: Optional[dict] = None,
        frontier: Optional[dict] = None,
    ) -> dict:
        """
        Set custom provider/model/api_key for any tier (Bring Your Own Model).
        Configure one, two, or all three tiers — tiers you omit keep the server
        defaults (e.g. only frontier for a one-model setup, or cheap+frontier
        for a two-tier stack).

        Each tier dict: { "provider": "openai", "model_id": "gpt-4o", "api_key": "sk-..." }

        Config is stored in memory on the client and applied to every
        subsequent ask()/ask_stream() call via the per-request BYOM fields.
        API keys never touch the server's database.

        Example:
            client.configure(
                frontier={"provider": "openai", "model_id": "gpt-4o", "api_key": "sk-..."}
            )
        """
        saved = {}
        for tier, cfg in {"cheap": cheap, "mid": mid, "frontier": frontier}.items():
            if cfg is None:
                continue
            if not isinstance(cfg, dict) or not cfg.get("api_key"):
                raise ValidationError(f"[400] {tier} config requires an 'api_key'")
            self._byom_config[tier] = {
                "provider": cfg.get("provider"),
                "model_id": cfg.get("model_id"),
                "api_key": cfg["api_key"],
            }
            saved[tier] = {"provider": cfg.get("provider"), "model_id": cfg.get("model_id")}
        return {"saved": saved}

    def get_config(self) -> dict:
        """
        Returns the currently active model config for all tiers
        (user overrides merged with defaults, plus any config set via
        configure()). API keys are never returned.
        """
        response = requests.get(f"{self.base_url}/config", headers=self._headers(), timeout=self.timeout)
        _raise_for_status(response)
        config = response.json()
        for tier, cfg in self._byom_config.items():
            if tier in config:
                config[tier]["provider"] = cfg.get("provider") or config[tier].get("provider")
                config[tier]["model_id"] = cfg.get("model_id") or config[tier].get("model_id")
        return config

    def reset(self) -> dict:
        """
        Clears any in-memory BYOM config and api keys set by configure(),
        reverting all tiers back to the default models.
        """
        self._byom_config.clear()
        return {"reset": True}

    def get_providers(self) -> dict:
        """
        Returns all supported providers and their available models.
        Useful for discovering what you can pass to configure().
        """
        response = requests.get(f"{self.base_url}/providers", headers=self._headers(), timeout=self.timeout)
        _raise_for_status(response)
        return response.json()

    def get_models(self) -> dict:
        """
        Lists the available routing models (emma / lisa / kate) with their
        policies, tier cuts and evaluation metrics.
        """
        response = requests.get(f"{self.base_url}/route/policies", headers=self._headers(), timeout=self.timeout)
        _raise_for_status(response)
        return response.json()

    def stats(self) -> dict:
        """Fetch aggregate usage stats (total requests, cost saved, tier distribution, etc.)"""
        response = requests.get(f"{self.base_url}/stats", headers=self._headers(), timeout=self.timeout)
        _raise_for_status(response)
        return response.json()

    def explain(
        self,
        query: str,
        override_tier: Optional[str] = None,
        threshold: Optional[float] = None,
        model: Optional[str] = None,
        support_mode: Optional[str] = None,
        messages: Optional[list] = None,
        team: Optional[str] = None,
        feature: Optional[str] = None,
    ) -> dict:
        """
        Explain how a query would be routed, without calling a model.

        Uses the same policy, cuts and threshold as ask(), but makes no provider
        call, reads/writes no cache and writes no request-log row. Returns the
        score, chosen tier, both cuts, the deciding boundary and a summary.
        """
        payload = {"query": query}
        if override_tier:
            payload["override_tier"] = override_tier
        if threshold is not None:
            payload["threshold"] = threshold
        if messages:
            payload["messages"] = messages

        resolved = _ModelMapping.resolve(model, support_mode)
        if resolved:
            payload["support_mode"] = resolved

        response = requests.post(
            f"{self.base_url}/route/explain",
            headers=self._headers(team, feature),
            json=payload,
            timeout=self.timeout,
        )
        _raise_for_status(response)
        return response.json()

    def get_logs(
        self,
        limit: int = 50,
        team: Optional[str] = None,
        feature: Optional[str] = None,
        tier: Optional[str] = None,
        cache_hit: Optional[bool] = None,
        budget_capped: Optional[bool] = None,
        query: Optional[str] = None,
    ) -> list[dict]:
        """
        Fetch recent request logs for this API key.
        Returns a list of dicts with query, tier, cost, latency, etc.

        Optional filters match the dashboard: team, feature tag, tier,
        cache_hit, budget_capped, and a substring search on the query text.
        """
        params = {"limit": min(limit, 100)}
        if team:
            params["team_id"] = team
        if feature:
            params["feature_tag"] = feature
        if tier:
            params["tier"] = tier
        if cache_hit is not None:
            params["cache_hit"] = str(cache_hit).lower()
        if budget_capped is not None:
            params["budget_capped"] = str(budget_capped).lower()
        if query:
            params["q"] = query
        response = requests.get(
            f"{self.base_url}/logs",
            headers=self._headers(),
            params=params,
            timeout=self.timeout,
        )
        _raise_for_status(response)
        return response.json()

    def export_logs_csv(
        self,
        limit: int = 1000,
        team: Optional[str] = None,
        feature: Optional[str] = None,
        tier: Optional[str] = None,
        cache_hit: Optional[bool] = None,
        budget_capped: Optional[bool] = None,
        query: Optional[str] = None,
    ) -> str:
        """Filtered request logs as CSV text, for audit or a spreadsheet."""
        params = {"limit": min(limit, 5000)}
        if team:
            params["team_id"] = team
        if feature:
            params["feature_tag"] = feature
        if tier:
            params["tier"] = tier
        if cache_hit is not None:
            params["cache_hit"] = str(cache_hit).lower()
        if budget_capped is not None:
            params["budget_capped"] = str(budget_capped).lower()
        if query:
            params["q"] = query
        return self._get_text("/export/logs.csv", params)

    def export_chargeback_csv(self, days: int = 30) -> str:
        """Spend broken down by team, feature tag and key, as CSV text."""
        return self._get_text("/export/chargeback.csv", {"days": max(1, min(days, 365))})

    def get_labeling_queue(self, limit: int = 25) -> dict:
        """
        Requests worth reviewing, with stats and the human tier correction.

        Down-voted and unlabeled rows float to the top, so this is a to-do list
        rather than another reverse-chronological log dump.
        """
        response = requests.get(
            f"{self.base_url}/labeling/queue",
            headers=self._headers(),
            params={"limit": min(limit, 100)},
            timeout=self.timeout,
        )
        _raise_for_status(response)
        return response.json()

    def get_log_detail(self, log_id: int) -> dict:
        """
        Fetch full detail of a single log entry (including full response text).
        """
        response = requests.get(
            f"{self.base_url}/logs/{log_id}",
            headers=self._headers(),
            timeout=self.timeout,
        )
        _raise_for_status(response)
        return response.json()

    def get_analytics(self) -> dict:
        """
        Fetch detailed cost analytics for this API key:
        tier costs, model costs, daily breakdown, latency, top expensive queries.
        """
        response = requests.get(
            f"{self.base_url}/analytics",
            headers=self._headers(),
            timeout=self.timeout,
        )
        _raise_for_status(response)
        return response.json()

    def feedback(
        self,
        request_log_id: int,
        feedback: str,
        reason: Optional[str] = None,
        expected_tier: Optional[str] = None,
    ) -> dict:
        """
        Record thumbs up/down on an answer, optionally with a reason and the
        tier the request should have used.

        `feedback` is "up" or "down". `expected_tier` is cheap/mid/frontier or
        None. The same call can attach a human label, which is what the review
        queue reads.
        """
        if feedback not in ("up", "down"):
            raise ValidationError("[400] feedback must be 'up' or 'down'")
        if expected_tier is not None and expected_tier not in ("cheap", "mid", "frontier"):
            raise ValidationError("[400] expected_tier must be cheap, mid, frontier, or null")
        payload = {"request_log_id": request_log_id, "feedback": feedback}
        if reason:
            payload["reason"] = reason
        if expected_tier is not None:
            payload["expected_tier"] = expected_tier
        response = requests.post(
            f"{self.base_url}/route/feedback",
            headers=self._headers(),
            json=payload,
            timeout=self.timeout,
        )
        _raise_for_status(response)
        return response.json()

    def label(self, request_log_id: int, expected_tier: Optional[str] = None) -> dict:
        """
        Record (or clear) the tier a person believes a request should have used.

        Separate from feedback: a label can be applied without judging the
        answer. Pass expected_tier=None to clear it.
        """
        if expected_tier is not None and expected_tier not in ("cheap", "mid", "frontier"):
            raise ValidationError("[400] expected_tier must be cheap, mid, frontier, or null")
        response = requests.post(
            f"{self.base_url}/route/label",
            headers=self._headers(),
            json={"request_log_id": request_log_id, "expected_tier": expected_tier},
            timeout=self.timeout,
        )
        _raise_for_status(response)
        return response.json()

    def evaluate(self, queries: list[str]) -> dict:
        """
        Score queries and show which tier each routing mode picks, with no API
        key and no provider call. Up to 50 queries per call.
        """
        clean = [q.strip() for q in queries if q and q.strip()]
        if not clean:
            raise ValidationError("[400] evaluate needs at least one query")
        response = requests.post(
            f"{self.base_url}/evaluate",
            headers=self._headers(),
            json={"queries": clean[:50]},
            timeout=self.timeout,
        )
        _raise_for_status(response)
        return response.json()

    def get_compare(self) -> dict:
        """Estimated cost and savings under the economy/balanced/quality presets."""
        return self._get_json("/compare")

    def get_calibrate(self) -> dict:
        """Recommended sensitivity preset based on this key's recent traffic."""
        return self._get_json("/calibrate")

    def get_savings_report(self, days: int = 30) -> dict:
        """
        A shareable snapshot of what routing saved over a window: headline,
        summary, spend by tier, top teams and top feature tags.
        """
        return self._get_json("/report/savings", {"days": max(1, min(days, 365))})

    def get_spend_insights(self, window_hours: int = 24) -> dict:
        """
        Explain a spend change: the current window versus the previous one,
        broken down by team, feature tag, tier and model, with recommendations.
        """
        return self._get_json(
            "/spend-insights", {"window_hours": max(1, min(window_hours, 168))}
        )

    def get_tag_analytics(self, days: int = 30) -> dict:
        """Spend, savings, cache rate and tier mix grouped by feature tag."""
        return self._get_json("/analytics/tags", {"days": max(1, min(days, 365))})

    def get_policy_analytics(self) -> dict:
        """
        Replay this key's recent routed traffic through emma, lisa and kate
        under today's pricing, without calling any LLM.
        """
        return self._get_json("/policy-analytics")

    def get_reliability(self) -> dict:
        """
        Difficulty calibration and per-tier reliability over recent traffic:
        calibration bins, MAE, ECE, borderline share, tier stats and the
        intended-versus-served confusion matrix.
        """
        return self._get_json("/stats/reliability")

    def simulate(
        self,
        source: str = "logs",
        limit: int = 100,
        queries: Optional[list[str]] = None,
        policy: str = "generic",
        threshold: float = 1.0,
        max_tier: Optional[str] = None,
    ) -> dict:
        """
        Replay logged traffic (`source="logs"`) or sample queries
        (`source="queries"`) through a policy without calling any LLM.

        policy: generic | 2tier | 3tier. max_tier caps the highest tier the
        replay may use (cheap/mid/frontier). Returns per-row projections and a
        cost summary, flagged as an estimate.
        """
        if source not in ("logs", "queries"):
            raise ValidationError("[400] source must be 'logs' or 'queries'")
        if policy not in ("generic", "2tier", "3tier"):
            raise ValidationError("[400] policy must be generic, 2tier, or 3tier")
        if max_tier is not None and max_tier not in ("cheap", "mid", "frontier"):
            raise ValidationError("[400] max_tier must be cheap, mid, frontier, or null")
        payload = {
            "source": source,
            "limit": max(1, min(limit, 500)),
            "policy": policy,
            "threshold": max(0.0, min(float(threshold), 2.0)),
        }
        if queries:
            payload["queries"] = [q.strip() for q in queries if q and q.strip()][:50]
        if max_tier is not None:
            payload["max_tier"] = max_tier
        response = requests.post(
            f"{self.base_url}/simulate",
            headers=self._headers(),
            json=payload,
            timeout=self.timeout,
        )
        _raise_for_status(response)
        return response.json()

    def get_provider_health(self) -> dict:
        """Live circuit-breaker and key-pool state for every provider tier."""
        return self._get_json("/providers/health")

    def get_provider_timeline(self, limit: int = 50, hours: int = 24) -> dict:
        """Circuit transitions merged with real failovers, newest first."""
        return self._get_json(
            "/providers/timeline",
            {"limit": max(1, min(limit, 200)), "hours": max(1, min(hours, 168))},
        )

    def _get_json(self, path: str, params: dict | None = None) -> dict:
        response = requests.get(
            f"{self.base_url}{path}",
            headers=self._headers(),
            params=params,
            timeout=self.timeout,
        )
        _raise_for_status(response)
        return response.json()

    def get_teams(self) -> list[dict]:
        """
        Spend grouped by the team tag, most expensive first.

        Each row: team_id, requests, cost_usd, hypothetical_cost_usd,
        saved_usd, savings_pct, cache_hits. Requests sent without a
        X-RouteWise-Team header are grouped under team_id None.
        """
        return self.get_analytics().get("teams", [])

    def get_budget(self) -> dict:
        """
        Current budget posture for this key.

        Returns the binding cap (`scope`), spend so far (`spent_usd`), what is
        left (`remaining_usd`), the state (ok / warning / exhausted /
        unlimited) and how many requests were downgraded this month.

        The same block is inline on every ask(): result["budget"], and on the
        OpenAI-compatible endpoint as response["x-routewise-budget"].
        """
        analytics = self.get_analytics()
        budget = dict(analytics.get("budget") or {})
        budget["downgrades_this_month"] = analytics.get("budget_downgrades_this_month", 0)
        return budget

    def get_pricing(self) -> list[dict]:
        """
        Fetch all active model pricing rows.
        """
        response = requests.get(f"{self.base_url}/pricing", headers=self._headers(), timeout=self.timeout)
        _raise_for_status(response)
        return response.json()
