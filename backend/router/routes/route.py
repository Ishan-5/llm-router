import json
import time
import asyncio
import logging
from concurrent.futures import ThreadPoolExecutor
from fastapi import APIRouter, HTTPException, Depends, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, field_validator
from router.support_policy import available_support_modes, SUPPORT_MODES
# Re-exported: callers and tests import these from this module.
from router.classifier import get_tier
from router.support_policy import get_tier_with_mode
from router.multiturn import build_scoring_context, score_with_context
from router.rate_limiter import call_with_failover, AllTiersFailedError, stream_model_with_failover
from router.cache import check_cache, add_to_cache
from router.db import log_request, SessionLocal, ApiKey, RequestLog, UserSettings
from router.auth import require_api_key
from router.budgets import SCOPE_LABELS, budget_status, team_for_key
from router.config import TAVILY_API_KEY, MODEL_CONFIG
from router.guardrails import is_prompt_injection, sanitize_pii, needs_web_search
from router.tags import request_tags
from router.key_prefs import (
    available_tiers_for_key,
    cached_tier_allowed,
    clamp_tier_to_key,
    key_cache_bypassed,
    key_support_mode,
    key_threshold,
)
from router.model_config_loader import get_active_config, get_pricing_for_model, resolve_tier_pricing
from router.quality_judge import update_quality_score
from router.difficulty_labeler import update_difficulty_label
from router.metrics import observe_explanation, observe_routing, observe_tier
from router.explain import build_explanation

router = APIRouter()
log = logging.getLogger("routewise")
executor = ThreadPoolExecutor()


def _tags_for(request, api_key: ApiKey) -> dict:
    """Header tags win; otherwise the key's team name is the default label."""
    team = team_for_key(api_key)
    return request_tags(request, default_team=team.name if team else None)

DEFAULT_THRESHOLD = 1.0


def _cache_lookup(query: str, api_key_id: int | None, context: str | None):
    """run_in_executor takes positional args only."""
    return check_cache(query, api_key_id, context=context)


def _cache_store(query: str, response: str, tier: str, model_id: str, cost_usd: float,
                 input_tokens: int, output_tokens: int, api_key_id: int | None,
                 context: str | None):
    """Store under the same context the scorer used, never a bare follow-up."""
    return add_to_cache(query, response, tier, model_id, cost_usd,
                        input_tokens, output_tokens, api_key_id, context=context)


def _is_price(v) -> bool:
    """True only for a real non-negative number (bool is an int subclass, so reject it)."""
    return isinstance(v, (int, float)) and not isinstance(v, bool) and v >= 0


def _apply_byom_overrides(user_config: dict, byom_config: dict | None) -> dict:
    """Apply a request's BYOM overrides on top of the key and account config.

    Switching provider drops any credential already in the config: that secret
    belongs to the previous provider. The caller can send a credential for the
    new one in `user_api_keys`, which is applied after this.
    """
    for t, cfg in (byom_config or {}).items():
        if t not in user_config or not isinstance(cfg, dict):
            continue
        new_provider = cfg.get("provider")
        if new_provider and new_provider != user_config[t].get("provider"):
            user_config[t]["api_key"] = ""
        if new_provider:
            user_config[t]["provider"] = new_provider
        if cfg.get("model_id"):
            user_config[t]["model_id"] = cfg["model_id"]
        # Reprice against the effective model. The prices merged in by
        # get_active_config belong to the tier default, so without this a
        # BYOM override would be costed as the default model.
        pin = cfg.get("price_per_m_input")
        pout = cfg.get("price_per_m_output")
        if _is_price(pin) and _is_price(pout):
            user_config[t]["price_per_m_input"] = float(pin)
            user_config[t]["price_per_m_output"] = float(pout)
        else:
            user_config[t]["price_per_m_input"], user_config[t]["price_per_m_output"] = resolve_tier_pricing(
                user_config[t]["provider"],
                user_config[t]["model_id"],
                user_config[t]["price_per_m_input"],
                user_config[t]["price_per_m_output"],
            )
    return user_config


def load_user_threshold(user_id: str | None) -> float:
    if not user_id:
        return DEFAULT_THRESHOLD
    session = SessionLocal()
    try:
        settings = session.query(UserSettings).filter(UserSettings.user_id == str(user_id)).first()
        return settings.router_threshold if settings else DEFAULT_THRESHOLD
    finally:
        session.close()


class QueryRequest(BaseModel):
    query: str
    override_tier: str | None = None
    user_api_keys: dict | None = None
    byom_config: dict | None = None
    bypass_cache: bool = False
    threshold: float | None = None
    # Opt-in customer-support difficulty policy. None/"generic" keeps the live
    # production path exactly as it was; "2tier"/"3tier" score with the
    # support models instead. Costs no extra LLM call.
    support_mode: str | None = None
    messages: list[dict] | None = None  # multi-turn: [{"role": "user"|"assistant", "content": str}]
    # Multi-turn requests skip the cache by default: a follow-up's meaning
    # depends on the transcript, so a shared similarity cache could serve
    # another conversation's answer. Set this to true to allow it, in which case
    # the lookup matches on the full transcript context, not the newest message.
    allow_context_cache: bool = False

    @field_validator("query")
    @classmethod
    def validate_query(cls, v):
        v = v.strip()
        if not v:
            raise ValueError("Query cannot be empty")
        if len(v) > 1000:
            raise ValueError("Query cannot exceed 1000 characters")
        return v

    @field_validator("support_mode")
    @classmethod
    def validate_support_mode(cls, v):
        if v is not None and v not in SUPPORT_MODES:
            raise ValueError(f"support_mode must be one of {list(SUPPORT_MODES)}")
        return v

    @field_validator("override_tier")
    @classmethod
    def validate_override(cls, v):
        if v is not None and v not in ("cheap", "mid", "frontier"):
            raise ValueError("override_tier must be 'cheap', 'mid', or 'frontier'")
        return v

    @field_validator("threshold")
    @classmethod
    def validate_threshold(cls, v):
        if v is not None and (v < 0.0 or v > 2.0):
            raise ValueError("threshold must be between 0.0 and 2.0")
        return v


async def _preprocess(req: QueryRequest, api_key: ApiKey, start: float, _executor, tags: dict | None = None):
    tags = tags or {}
    loop = asyncio.get_event_loop()
    # A key can carry the routing policy and sensitivity it was issued with, so
    # the same key behaves the same no matter which client calls it. An explicit
    # request value always wins over the key's default.
    support_mode = key_support_mode(api_key, req.support_mode)
    threshold = req.threshold if req.threshold is not None else key_threshold(api_key, load_user_threshold(api_key.user_id))
    # Resolved once and carried through every response, so a caller always
    # knows how much of a budget is left, not just that it ran out.
    budget = budget_status(api_key)

    if needs_web_search(req.query) and TAVILY_API_KEY:
        try:
            import httpx
            resp = await loop.run_in_executor(
                _executor, lambda: httpx.post(
                    "https://api.tavily.com/search",
                    json={"api_key": TAVILY_API_KEY, "query": req.query, "search_depth": "advanced", "max_results": 5, "include_answer": True},
                    timeout=10,
                )
            )
            resp.raise_for_status()
            data = resp.json()
            answer = data.get("answer") or (
                "\n\n".join(r["content"][:300] for r in data.get("results", [])[:3])
                + "\n\n[web results truncated â€” showing first 300 chars per source]"
            )
        except Exception as e:
            log.debug("Web search failed, falling through to normal routing: %s", e)
        else:
            latency_ms = round((time.time() - start) * 1000, 2)
            log_id = log_request({
                "api_key_id": api_key.id, "user_id": api_key.user_id, **tags,
                "query": sanitize_pii(req.query), "response": answer,
                "difficulty_score": None, "intended_tier": "web", "tier": "web",
                "fallback_used": False, "cache_hit": False, "cache_similarity": None,
                "model_id": "tavily/search", "input_tokens": 0, "output_tokens": 0,
                "cost_usd": 0.0, "latency_ms": latency_ms,
                "route_reason": "web search (fresh sources required)",
            })
            return {"type": "web", "answer": answer, "latency_ms": latency_ms, "log_id": log_id, "budget": budget.as_dict()}

    # Build the conversation context once. The scorer needs it to judge a
    # follow-up fairly, and the cache needs it so a multi-turn request can never
    # be answered with another conversation's stored response.
    context = build_scoring_context(req.messages, req.query)

    async def _maybe_check_cache():
        # A request carrying history means something different on every call, so
        # a shared similarity cache cannot judge it safely. Opt back in with
        # bypass_cache=False plus allow_context_cache=True -- the lookup then
        # matches on the full transcript context rather than the newest message.
        if key_cache_bypassed(api_key, req.bypass_cache):
            return None
        if context and not req.allow_context_cache:
            return None
        return await loop.run_in_executor(
            _executor, _cache_lookup, req.query, api_key.id, context
        )

    def _score_sync() -> tuple:
        """Run in the executor thread. Raises HTTPException-free errors; the
        caller converts them, because HTTPException is not meaningful off-loop."""
        return score_with_context(
            req.query,
            margin=threshold,
            support_mode=support_mode,
            context=context,
        )

    # Scoring and the cache lookup are independent, so run them together as
    # the live path always did. A support-policy failure must surface as 503
    # rather than silently falling back to a model that did not score.
    _routing_started = time.perf_counter()
    try:
        _cache_result, scored = await asyncio.gather(
            _maybe_check_cache(),
            loop.run_in_executor(_executor, _score_sync),
        )
    except HTTPException:
        raise
    except Exception as e:
        if support_mode and support_mode != "generic":
            log.error("support policy %s failed: %s", support_mode, e)
            raise HTTPException(
                status_code=503,
                detail=f"support policy {support_mode!r} unavailable: {e}",
            )
        raise
    finally:
        observe_routing(time.perf_counter() - _routing_started)
    cached = _cache_result
    difficulty_score, tier, cheap_ceil, frontier_floor, resolved_mode = scored

    # A cached answer stored before the key's ceiling changed must not leak a
    # more expensive tier than the key is now allowed to use.
    if cached is not None and not cached_tier_allowed(api_key, cached["tier"], resolved_mode):
        cached = None

    if cached is not None:
        latency_ms = round((time.time() - start) * 1000, 2)
        price_in, price_out = get_pricing_for_model(cached["model_id"])
        tokens_saved_usd = round(
            (cached["input_tokens"] / 1_000_000 * price_in)
            + (cached["output_tokens"] / 1_000_000 * price_out), 6)
        log_id = log_request({
            "api_key_id": api_key.id, "user_id": api_key.user_id, **tags,
            "query": sanitize_pii(req.query), "response": cached["response"],
            "difficulty_score": None, "intended_tier": cached["tier"], "tier": cached["tier"],
            "fallback_used": False, "cache_hit": True, "cache_similarity": cached["similarity"],
            "model_id": cached["model_id"], "input_tokens": 0, "output_tokens": 0,
            "cost_usd": 0.0, "latency_ms": latency_ms, "tokens_saved_usd": tokens_saved_usd,
            "route_reason": f"cache hit (similarity {cached['similarity']:.2f})",
        })
        return {"type": "cache", "cached": cached, "tokens_saved_usd": tokens_saved_usd, "latency_ms": latency_ms, "log_id": log_id, "budget": budget.as_dict()}

    if req.override_tier and req.override_tier not in ("cheap", "mid", "frontier"):
        raise HTTPException(status_code=400, detail="invalid override_tier")
    # A 2-tier support policy has no mid band, so forcing mid is incoherent.
    if (
        req.override_tier == "mid"
        and resolved_mode == "2tier"
    ):
        raise HTTPException(
            status_code=400,
            detail="override_tier 'mid' is not available under the 2tier support policy",
        )

    routing_tier = req.override_tier if req.override_tier else tier
    over_budget = budget.capped
    if over_budget:
        routing_tier = "cheap"
    # The key's ceiling is applied last, so it also overrides an explicit ask
    # for a more expensive tier. That is the point of a governance control.
    routing_tier, key_ceiling = clamp_tier_to_key(api_key, routing_tier, resolved_mode)

    # build route_reason
    if over_budget:
        label = SCOPE_LABELS.get(budget.scope, "Budget").lower()
        route_reason = (
            f"budget exceeded - {label} "
            f"(${budget.spent_usd:.2f} of ${budget.budget_usd:.2f}) "
            f"forced to cheap (score {difficulty_score:.2f})"
        )
    elif key_ceiling:
        route_reason = (
            f"key max tier {key_ceiling} - score {difficulty_score:.2f} "
            f"forced to {routing_tier}"
        )
    elif req.override_tier:
        route_reason = f"override: forced to {req.override_tier}"
    elif resolved_mode != "generic":
        if routing_tier == "cheap":
            route_reason = f"support {resolved_mode}: score {difficulty_score:.2f} â‰¤ cheap ceiling {cheap_ceil:.2f}"
        elif routing_tier == "frontier":
            if resolved_mode == "2tier":
                route_reason = f"support {resolved_mode}: score {difficulty_score:.2f} > cheap ceiling {cheap_ceil:.2f} â†’ frontier"
            else:
                route_reason = f"support {resolved_mode}: score {difficulty_score:.2f} â‰¥ frontier floor {frontier_floor:.2f}"
        else:
            route_reason = f"support {resolved_mode}: score {difficulty_score:.2f} between {cheap_ceil:.2f} and {frontier_floor:.2f} â†’ mid"
    elif routing_tier == "cheap":
        route_reason = f"score {difficulty_score:.2f} â‰¤ cheap ceiling {cheap_ceil:.2f}"
    elif routing_tier == "frontier":
        route_reason = f"score {difficulty_score:.2f} â‰¥ frontier floor {frontier_floor:.2f}"
    else:
        route_reason = f"score {difficulty_score:.2f} between {cheap_ceil:.2f} and {frontier_floor:.2f} â†’ mid"

    user_config = get_active_config(api_key.user_id, api_key.id)
    # Request BYOM wins over the key's saved models, then request credentials
    # win over anything stored, so a caller can always bring their own key.
    _apply_byom_overrides(user_config, req.byom_config)
    if req.user_api_keys:
        for t, key in req.user_api_keys.items():
            if t in user_config and key:
                user_config[t]["api_key"] = key

    observe_tier(routing_tier, resolved_mode)
    return {
        "type": "live",
        "tier": routing_tier,
        "difficulty_score": difficulty_score,
        "predicted_tier": tier,
        "over_budget": over_budget,
        "user_config": user_config,
        "threshold": threshold,
        "cheap_ceil": cheap_ceil,
        "frontier_floor": frontier_floor,
        "support_mode": resolved_mode,
        "available_tiers": available_tiers_for_key(api_key, resolved_mode),
        "key_ceiling": key_ceiling,
        "messages": req.messages,
        "context": context,
        "route_reason": route_reason,
        "budget": budget.as_dict(),
    }


@router.post("/route")
async def route_query(req: QueryRequest, request: Request, api_key: ApiKey = Depends(require_api_key)):
    if is_prompt_injection(req.query):
        raise HTTPException(status_code=400, detail="Prompt injection detected")

    start = time.time()
    tags = _tags_for(request, api_key)
    pre = await _preprocess(req, api_key, start, executor, tags)

    if pre["type"] == "web":
        return {
            "response": pre["answer"], "routed_to": "web", "intended_tier": "web",
            "predicted_tier": "web", "override_used": False, "budget_capped": False,
            "fallback_used": False, "cache_hit": False, "difficulty_score": None,
            "cost_usd": 0.0, "latency_ms": pre["latency_ms"],
            "model_id": "tavily/search", "request_log_id": pre["log_id"],
            "budget": pre.get("budget"),
        }

    if pre["type"] == "cache":
        cached = pre["cached"]
        return {
            "response": cached["response"], "routed_to": cached["tier"],
            "cache_hit": True, "cache_similarity": cached["similarity"],
            "cost_usd": 0.0, "tokens_saved_usd": pre["tokens_saved_usd"],
            "latency_ms": pre["latency_ms"], "model_id": cached["model_id"],
            "route_reason": f"cache hit (similarity {cached['similarity']:.2f})",
            "request_log_id": pre["log_id"],
            "budget": pre.get("budget"),
        }

    routing_tier = pre["tier"]
    difficulty_score = pre["difficulty_score"]
    over_budget = pre["over_budget"]
    budget = pre["budget"]
    loop = asyncio.get_event_loop()

    try:
        result = await loop.run_in_executor(executor, call_with_failover, routing_tier, req.query, req.user_api_keys or {}, pre["messages"], None, None, pre["user_config"])
    except AllTiersFailedError as e:
        observe_tier("failed", pre.get("support_mode") or "generic")
        log.error("AllTiersFailedError: %s", e)
        log_request({
            "api_key_id": api_key.id, "user_id": api_key.user_id, **tags,
            "query": sanitize_pii(req.query), "response": None,
            "difficulty_score": difficulty_score, "intended_tier": routing_tier,
            "tier": "failed", "fallback_used": False,
            "cache_hit": False, "cache_similarity": None, "model_id": None,
            "input_tokens": 0, "output_tokens": 0, "cost_usd": 0.0,
            "latency_ms": round((time.time() - start) * 1000, 2),
            "budget_capped": over_budget, "budget_scope": budget["scope"] if over_budget else None,
            "route_reason": pre["route_reason"],
        })
        raise HTTPException(status_code=503, detail="All model tiers failed to respond. Check your API keys or try again later.")

    latency_ms = round((time.time() - start) * 1000, 2)
    route_reason = pre["route_reason"] if not result["fallback_used"] else f"{pre['route_reason']} (fallback to {result['tier']})"
    log_id = log_request({
        "api_key_id": api_key.id, "user_id": api_key.user_id, **tags,
        "query": sanitize_pii(req.query), "response": result["text"],
        "difficulty_score": difficulty_score, "intended_tier": result["intended_tier"],
        "tier": result["tier"], "fallback_used": result["fallback_used"],
        "cache_hit": False, "cache_similarity": None, "model_id": result["model_id"],
        "input_tokens": result["input_tokens"], "output_tokens": result["output_tokens"],
        "cost_usd": result["cost_usd"],
        "latency_ms": result["latency_ms"] if "latency_ms" in result else latency_ms,
        "budget_capped": over_budget, "budget_scope": budget["scope"] if over_budget else None,
        "route_reason": route_reason,
    })
    if not key_cache_bypassed(api_key):
        loop.run_in_executor(executor, _cache_store, req.query, result["text"], result["tier"], result["model_id"], result["cost_usd"], result["input_tokens"], result["output_tokens"], api_key.id, pre.get("context"))
    if log_id is not None:
        loop.run_in_executor(executor, update_quality_score, log_id, sanitize_pii(req.query), result["text"], result["tier"], result["model_id"])
        loop.run_in_executor(executor, update_difficulty_label, log_id, sanitize_pii(req.query))
    # Which provider actually served it -- the one field that makes a BYOM
    # override verifiable from the response instead of inferring from model_id.
    served_provider = (
        "gemini"
        if result.get("cross_provider_fallback")
        else pre["user_config"].get(result["tier"], {}).get("provider")
    )
    return {
        "response": result["text"], "routed_to": result["tier"],
        "provider": served_provider,
        "intended_tier": result["intended_tier"], "predicted_tier": pre["predicted_tier"],
        "override_used": req.override_tier is not None, "budget_capped": over_budget,
        "fallback_used": result["fallback_used"],
        "cross_provider_fallback": bool(result.get("cross_provider_fallback")),
        "cache_hit": False,
        "difficulty_score": difficulty_score, "cost_usd": result["cost_usd"],
        "latency_ms": latency_ms,
        "cheap_ceil": pre["cheap_ceil"], "frontier_floor": pre["frontier_floor"],
        "support_mode": pre["support_mode"], "available_tiers": pre["available_tiers"],
        "model_id": result["model_id"],
        "route_reason": pre["route_reason"] if not result["fallback_used"] else f"{pre['route_reason']} (fallback to {result['tier']})",
        "request_log_id": log_id,
        "budget": budget,
    }


@router.get("/route/policies")
async def list_route_policies(api_key: ApiKey = Depends(require_api_key)):
    """Available difficulty policies and their routing tradeoffs.

    Lets the frontend render a selector without hardcoding tier counts, and
    report a policy as unavailable if its artifact fails to validate.
    """
    from router.support_policy import preload_support_policies
    import feature_builder as _fb

    available = preload_support_policies()
    return {"default": "generic", "available_modes": available, "policies": _fb.policy_manifest()}


@router.post("/route/explain")
async def explain_route(req: QueryRequest, api_key: ApiKey = Depends(require_api_key)):
    """Explain how a query would be routed, without calling a model.

    It scores with the same policy and the same cuts as /route, then stops:
    no provider call, no cache read or write, and no request-log row. /route's
    own response is unchanged, so this is purely additive and free to call.
    """
    if is_prompt_injection(req.query):
        raise HTTPException(status_code=400, detail="Prompt injection detected")

    support_mode = key_support_mode(api_key, req.support_mode)
    threshold = req.threshold if req.threshold is not None else key_threshold(api_key, load_user_threshold(api_key.user_id))
    context = build_scoring_context(req.messages, req.query)
    loop = asyncio.get_event_loop()

    try:
        scored = await loop.run_in_executor(
            executor,
            lambda: score_with_context(
                req.query, margin=threshold, support_mode=support_mode, context=context
            ),
        )
    except HTTPException:
        raise
    except Exception as e:
        if support_mode and support_mode != "generic":
            log.error("support policy %s failed: %s", support_mode, e)
            raise HTTPException(
                status_code=503,
                detail=f"support policy {support_mode!r} unavailable: {e}",
            )
        raise

    difficulty_score, tier, cheap_ceil, frontier_floor, resolved_mode = scored

    if req.override_tier == "mid" and resolved_mode == "2tier":
        raise HTTPException(
            status_code=400,
            detail="override_tier 'mid' is not available under the 2tier support policy",
        )

    explained_tier = req.override_tier or tier
    explained_tier, _ceiling = clamp_tier_to_key(api_key, explained_tier, resolved_mode)
    available_tiers = available_tiers_for_key(api_key, resolved_mode)
    observe_explanation(resolved_mode)
    return build_explanation(
        query=req.query,
        score=difficulty_score,
        tier=explained_tier,
        predicted_tier=tier,
        override=req.override_tier,
        cheap_ceil=cheap_ceil,
        frontier_floor=frontier_floor,
        threshold=threshold,
        policy=resolved_mode,
        available_tiers=available_tiers,
        user_config=get_active_config(api_key.user_id, api_key.id),
        context=context,
    )


@router.post("/route/stream")
async def route_query_stream(req: QueryRequest, request: Request, api_key: ApiKey = Depends(require_api_key)):
    if is_prompt_injection(req.query):
        raise HTTPException(status_code=400, detail="Prompt injection detected")

    start = time.time()
    tags = _tags_for(request, api_key)
    pre = await _preprocess(req, api_key, start, executor, tags)

    if pre["type"] == "web":
        answer = pre["answer"]
        latency_ms = pre["latency_ms"]
        log_id = pre.get("log_id")
        async def _web_stream():
            yield f"data: {json.dumps({'type': 'meta', 'routed_to': 'web', 'cache_hit': False, 'cost_usd': 0.0, 'latency_ms': latency_ms, 'model_id': 'tavily/search', 'request_log_id': log_id, 'budget': pre.get('budget')})}\n\n"
            yield f"data: {json.dumps({'type': 'chunk', 'text': answer})}\n\n"
            yield f"data: {json.dumps({'type': 'done'})}\n\n"
        return StreamingResponse(_web_stream(), media_type="text/event-stream")

    if pre["type"] == "cache":
        cached = pre["cached"]
        tokens_saved_usd = pre["tokens_saved_usd"]
        latency_ms = pre["latency_ms"]
        log_id = pre.get("log_id")
        async def _cache_stream():
            yield f"data: {json.dumps({'type': 'meta', 'routed_to': cached['tier'], 'cache_hit': True, 'cache_similarity': cached['similarity'], 'cost_usd': 0.0, 'tokens_saved_usd': tokens_saved_usd, 'latency_ms': latency_ms, 'model_id': cached['model_id'], 'request_log_id': log_id, 'budget': pre.get('budget')})}\n\n"
            yield f"data: {json.dumps({'type': 'chunk', 'text': cached['response']})}\n\n"
            yield f"data: {json.dumps({'type': 'done'})}\n\n"
        return StreamingResponse(_cache_stream(), media_type="text/event-stream")

    routing_tier = pre["tier"]
    difficulty_score = pre["difficulty_score"]
    over_budget = pre["over_budget"]
    budget = pre["budget"]
    user_config = pre["user_config"]
    loop = asyncio.get_event_loop()

    async def _live_stream():
        full_text = []
        meta = None
        queue = asyncio.Queue()

        # Routing is decided before the first token. Emit it now so the diagram
        # lights up the instant the answer starts streaming, instead of only
        # after the whole response has finished arriving.
        early_meta = {
            "type": "meta",
            "routed_to": pre["tier"],
            "intended_tier": pre["tier"],
            "predicted_tier": pre["predicted_tier"],
            "override_used": req.override_tier is not None,
            "budget_capped": over_budget,
            "difficulty_score": difficulty_score,
            "support_mode": pre["support_mode"],
            "available_tiers": pre["available_tiers"],
            "n_tiers": len(pre["available_tiers"]),
            "cheap_ceil": pre["cheap_ceil"],
            "frontier_floor": pre["frontier_floor"],
            "route_reason": pre["route_reason"],
            "budget": budget,
        }
        yield f"data: {json.dumps(early_meta)}\n\n"

        def _run_generator():
            try:
                for item in stream_model_with_failover(routing_tier, req.query, user_config, messages=pre.get("messages")):
                    loop.call_soon_threadsafe(queue.put_nowait, item)
            except Exception as e:
                loop.call_soon_threadsafe(queue.put_nowait, Exception(str(e)))
            finally:
                loop.call_soon_threadsafe(queue.put_nowait, None)

        loop.run_in_executor(executor, _run_generator)

        while True:
            item = await queue.get()
            if item is None:
                break
            if isinstance(item, Exception):
                observe_tier("failed", pre.get("support_mode") or "generic")
                yield f"data: {json.dumps({'type': 'error', 'detail': str(item)})}\n\n"
                return
            if isinstance(item, dict):
                if item.get("type") == "failover":
                    yield f"data: {json.dumps({'type': 'failover', 'from_tier': item.get('from_tier'), 'detail': item.get('detail', '')})}\n\n"
                    continue
                meta = item
            else:
                full_text.append(item)
                yield f"data: {json.dumps({'type': 'chunk', 'text': item})}\n\n"

        if meta is None:
            yield f"data: {json.dumps({'type': 'error', 'detail': 'No response from model'})}\n\n"
            return

        latency_ms = round((time.time() - start) * 1000, 2)
        full_response = "".join(full_text)
        fallback_used = meta["tier"] != routing_tier
        cross_provider_fallback = meta["tier"] == "gemini"

        route_reason = pre["route_reason"] if not fallback_used else f"{pre['route_reason']} (fallback to {meta['tier']})"
        log_id = log_request({
            "api_key_id": api_key.id, "user_id": api_key.user_id, **tags,
            "query": sanitize_pii(req.query), "response": full_response,
            "difficulty_score": difficulty_score, "intended_tier": routing_tier,
            "tier": meta["tier"], "fallback_used": fallback_used, "cache_hit": False,
            "cache_similarity": None, "model_id": meta["model_id"],
            "input_tokens": meta["input_tokens"], "output_tokens": meta["output_tokens"],
            "cost_usd": meta["cost_usd"], "latency_ms": latency_ms,
            "budget_capped": over_budget, "budget_scope": budget["scope"] if over_budget else None,
            "route_reason": route_reason,
        })
        if not key_cache_bypassed(api_key):
            loop.run_in_executor(executor, _cache_store, req.query, full_response,
                meta["tier"], meta["model_id"], meta["cost_usd"],
                meta["input_tokens"], meta["output_tokens"], api_key.id, pre.get("context"))
        if log_id is not None:
            loop.run_in_executor(executor, update_quality_score, log_id, sanitize_pii(req.query), full_response, meta["tier"], meta["model_id"])
            loop.run_in_executor(executor, update_difficulty_label, log_id, sanitize_pii(req.query))

        done_event = {
            "type": "done",
            "routed_to": meta["tier"],
            "intended_tier": routing_tier,
            "predicted_tier": pre["predicted_tier"],
            "override_used": req.override_tier is not None,
            "budget_capped": over_budget,
            "fallback_used": fallback_used,
            "cross_provider_fallback": cross_provider_fallback,
            "cache_hit": False,
            "difficulty_score": difficulty_score,
            "cost_usd": meta["cost_usd"],
            "latency_ms": latency_ms,
            "model_id": meta["model_id"],
            "request_log_id": log_id,
            "support_mode": pre["support_mode"],
            "available_tiers": pre["available_tiers"],
            "n_tiers": len(pre["available_tiers"]),
            "cheap_ceil": pre["cheap_ceil"],
            "frontier_floor": pre["frontier_floor"],
            "route_reason": route_reason,
            "budget": budget,
        }
        yield f"data: {json.dumps(done_event)}\n\n"

    return StreamingResponse(_live_stream(), media_type="text/event-stream")


class FeedbackRequest(BaseModel):
    request_log_id: int
    feedback: str  # 'up' | 'down'
    reason: str | None = None
    expected_tier: str | None = None  # optional human tier correction

    @field_validator("feedback")
    @classmethod
    def validate_feedback(cls, v):
        if v not in ("up", "down"):
            raise ValueError("feedback must be 'up' or 'down'")
        return v

    @field_validator("reason")
    @classmethod
    def validate_reason(cls, v):
        if v is not None:
            v = v.strip()
            if len(v) > 1000:
                raise ValueError("reason cannot exceed 1000 characters")
        return v

    @field_validator("expected_tier")
    @classmethod
    def validate_expected_tier(cls, v):
        if v is not None and v not in ("cheap", "mid", "frontier"):
            raise ValueError("expected_tier must be cheap, mid, frontier, or null")
        return v


class LabelRequest(BaseModel):
    request_log_id: int
    expected_tier: str | None = None

    @field_validator("expected_tier")
    @classmethod
    def validate_expected_tier(cls, v):
        if v is not None and v not in ("cheap", "mid", "frontier"):
            raise ValueError("expected_tier must be cheap, mid, frontier, or null")
        return v


@router.post("/route/feedback")
async def submit_feedback(req: FeedbackRequest, api_key: ApiKey = Depends(require_api_key)):
    session = SessionLocal()
    try:
        entry = (
            session.query(RequestLog)
            .filter(
                RequestLog.id == req.request_log_id,
                RequestLog.api_key_id == api_key.id,
            )
            .first()
        )
        if entry is None:
            raise HTTPException(status_code=404, detail="Request log entry not found")
        entry.feedback = req.feedback
        entry.feedback_reason = req.reason or None
        if req.expected_tier is not None:
            entry.expected_tier = req.expected_tier
        session.commit()
    except HTTPException:
        raise
    except Exception as e:
        session.rollback()
        log.error("submit_feedback failed: %s", e)
        raise HTTPException(status_code=500, detail="Failed to save feedback")
    finally:
        session.close()
    return {"ok": True, "request_log_id": req.request_log_id, "feedback": req.feedback}


@router.post("/route/label")
async def label_request(req: LabelRequest, api_key: ApiKey = Depends(require_api_key)):
    """Record the tier a person believes the request should have used.

    Separate from thumbs up/down: a label can be applied without judging the
    answer, which is what the review queue needs. Passing null clears a label.
    """
    session = SessionLocal()
    try:
        entry = (
            session.query(RequestLog)
            .filter(
                RequestLog.id == req.request_log_id,
                RequestLog.api_key_id == api_key.id,
            )
            .first()
        )
        if entry is None:
            raise HTTPException(status_code=404, detail="Request log entry not found")
        entry.expected_tier = req.expected_tier
        session.commit()
        return {
            "ok": True,
            "request_log_id": entry.id,
            "expected_tier": entry.expected_tier,
            "routed_tier": entry.tier,
            "agrees": entry.expected_tier == entry.tier,
        }
    except HTTPException:
        raise
    except Exception as e:
        session.rollback()
        log.error("label_request failed: %s", e)
        raise HTTPException(status_code=500, detail="Failed to save label")
    finally:
        session.close()
