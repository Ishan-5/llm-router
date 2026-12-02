"""Savings projection for a visitor's own workload.

Answers "if I sent my traffic through this router, what would I save?" using
only the caller's inputs: their volume, their token counts, and the model they
consider frontier. It reads nothing from request_logs, so it can never inherit
the aggregate numbers shown on the public stats page.

The tier mix comes from either:

  - `queries`, scored by the real classifier, or
  - an explicit `tier_mix` the caller asserts themselves.

Both paths produce the same arithmetic. Responses carry `is_estimate` because
that is what every number here is: arithmetic on a sample or an assumption,
extrapolated. Only real routed traffic replaces an estimate with a measurement.
"""
from __future__ import annotations

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, field_validator

from router.config import MODEL_CONFIG
from router.pricing_source import get_models, find_model

router = APIRouter()

# One scored batch, per request. Each query costs a real embedding plus a
# forward pass, so an unbounded list here is a free compute endpoint.
MAX_SCORED_QUERIES = 50

# The router's own tiers are the default target set. A visitor can override any
# of them with any model from the live price list.
DEFAULT_TIER_MODELS = {
    tier: f"{cfg['provider']}/{cfg['model_id']}" for tier, cfg in MODEL_CONFIG.items()
}


# The mode names the UI shows, mapped to the numeric margin score_to_tier wants:
# 0.0 economy / 1.0 balanced (the app default) / 2.0 quality.
MODE_MARGINS = {"economy": 0.0, "balanced": 1.0, "quality": 2.0}


class ProjectRequest(BaseModel):
    requests_per_month: int = Field(..., gt=0, le=100_000_000)
    input_tokens: int = Field(..., ge=0, le=10_000_000)
    output_tokens: int = Field(..., ge=0, le=10_000_000)
    queries: list[str] | None = Field(default=None, max_length=MAX_SCORED_QUERIES)
    tier_mix: dict[str, float] | None = None
    tier_models: dict[str, str] | None = None
    mode: str = "balanced"

    @field_validator("mode")
    @classmethod
    def _known_mode(cls, v: str) -> str:
        if v not in MODE_MARGINS:
            raise ValueError(f"mode must be one of {sorted(MODE_MARGINS)}")
        return v


class CatalogResponse(BaseModel):
    models: list[dict]
    source: str
    attribution: str | None
    count: int


class BillProjectRequest(BaseModel):
    """Project from the bill a visitor already pays, not from token guesses.

    The bill is the baseline: every dollar they spend today is assumed to be on
    one frontier model. That makes the answer scale with their actual spend
    instead of a synthetic request count, which is the number a buyer trusts.
    """
    model_config = {"protected_namespaces": ()}

    monthly_bill_usd: float = Field(..., gt=0, le=100_000_000)
    requests_per_month: int | None = Field(default=None, gt=0, le=100_000_000)
    input_tokens: int | None = Field(default=None, ge=0, le=10_000_000)
    output_tokens: int | None = Field(default=None, ge=0, le=10_000_000)
    frontier_model: str | None = None
    workload: str = "mixed"
    mode: str = "balanced"
    tier_mix: dict[str, float] | None = None
    tier_models: dict[str, str] | None = None

    @field_validator("mode")
    @classmethod
    def _known_mode(cls, v: str) -> str:
        if v not in MODE_MARGINS:
            raise ValueError(f"mode must be one of {sorted(MODE_MARGINS)}")
        return v

    @field_validator("workload")
    @classmethod
    def _known_workload(cls, v: str) -> str:
        if v not in WORKLOAD_MIXES:
            raise ValueError(f"workload must be one of {sorted(WORKLOAD_MIXES)}")
        return v


# The honest fallback when someone has a bill but no traffic breakdown. These
# are explicitly assumptions, returned as such, never presented as measured.
WORKLOAD_MIXES = {
    "simple": {"cheap": 0.70, "mid": 0.25, "frontier": 0.05},
    "mixed": {"cheap": 0.50, "mid": 0.35, "frontier": 0.15},
    "complex": {"cheap": 0.20, "mid": 0.45, "frontier": 0.35},
}

# A bill without token counts still needs a shape. 500/500 is the chat norm the
# main calculator already defaults to.
DEFAULT_INPUT_TOKENS = 500
DEFAULT_OUTPUT_TOKENS = 500


@router.get("/catalog", response_model=CatalogResponse)
def catalog():
    """Live per-model prices, for the picker. Falls back to our own tiers."""
    data = get_models()
    return {
        "models": data["models"],
        "source": data["source"],
        "attribution": data["attribution"],
        "count": len(data["models"]),
    }


@router.get("/tiers")
def tiers():
    """The tier ladder this router will actually use, resolved the same way /route resolves it.

    The landing page used to hardcode these prices, which is how cheap and
    frontier ended up mislabelled for a while after a re-tier: the page kept
    asserting numbers that no longer matched the running config. Anything that
    quotes our own pricing must read it from here instead.

    Uncached and unauthenticated on purpose - it is three rows of config, it
    must never be able to fail, and it must never be able to be stale.
    """
    from router.model_config_loader import get_active_config

    out = []
    for tier in ("cheap", "mid", "frontier"):
        cfg = get_active_config()[tier]
        out.append({
            "tier": tier,
            "provider": cfg["provider"],
            "model_id": cfg["model_id"],
            "input_per_m": cfg["price_per_m_input"],
            "output_per_m": cfg["price_per_m_output"],
        })
    return {"tiers": out}


def _tier_mix_from_queries(queries: list[str], mode: str) -> tuple[dict[str, float], list[dict]]:
    """Score real prompts and count which tier each lands in."""
    from predict_difficulty import predict_difficulty, score_to_tier
    margin = MODE_MARGINS.get(mode, 1.0)
    counts = {"cheap": 0, "mid": 0, "frontier": 0}
    detail = []
    for q in queries:
        score = predict_difficulty(q)
        tier = score_to_tier(score, margin=margin)[0]
        counts[tier] += 1
        detail.append({"query": q[:120], "difficulty_score": round(score, 3), "tier": tier})
    total = len(queries)
    return {k: v / total for k, v in counts.items()}, detail


def _tier_mix_from_input(mix: dict[str, float]) -> dict[str, float]:
    clean = {k: max(0.0, float(v)) for k, v in (mix or {}).items() if k in ("cheap", "mid", "frontier")}
    total = sum(clean.values())
    if total <= 0:
        raise HTTPException(400, "tier_mix must contain at least one positive share")
    return {k: v / total for k, v in clean.items()}


def _resolve_tier_prices(tier_models: dict[str, str] | None) -> tuple[dict[str, dict], list[str]]:
    """Map each tier to a price row, preferring the live catalog."""
    catalog = {m["id"].lower(): m for m in get_models()["models"]}
    out = {}
    missing = []
    for tier in ("cheap", "mid", "frontier"):
        wanted = (tier_models or {}).get(tier) or DEFAULT_TIER_MODELS[tier]
        row = catalog.get(wanted.strip().lower())
        if row is None:
            row = find_model(wanted)
        if row is None:
            # Fall back to our own configured rate for this tier so the whole
            # projection still resolves rather than erroring on one bad pick.
            cfg = MODEL_CONFIG[tier]
            row = {
                "id": f"{cfg['provider']}/{cfg['model_id']}",
                "name": cfg["model_id"],
                "input_per_m": float(cfg["price_per_m_input"]),
                "output_per_m": float(cfg["price_per_m_output"]),
            }
            missing.append(tier)
        out[tier] = row
    return out, missing


@router.post("/project")
def project(req: ProjectRequest):
    """Project monthly cost and savings for the caller's own workload."""
    if not (req.input_tokens or req.output_tokens):
        raise HTTPException(400, "input_tokens and output_tokens cannot both be zero")

    if req.queries:
        mix, detail = _tier_mix_from_queries(req.queries, req.mode)
        mix_source = "scored"
    else:
        mix = _tier_mix_from_input(req.tier_mix or {})
        detail = []
        mix_source = "asserted"

    prices, missing = _resolve_tier_prices(req.tier_models)
    frontier = prices["frontier"]

    per_request = {}
    routed_total = 0.0
    for tier, share in mix.items():
        if share <= 0:
            continue
        row = prices[tier]
        cost = (
            req.input_tokens / 1_000_000 * row["input_per_m"]
            + req.output_tokens / 1_000_000 * row["output_per_m"]
        )
        per_request[tier] = {
            "share_pct": round(share * 100, 1),
            "model": row["id"],
            "name": row.get("name"),
            "cost_per_request": cost,
        }
        routed_total += share * cost

    baseline = (
        req.input_tokens / 1_000_000 * frontier["input_per_m"]
        + req.output_tokens / 1_000_000 * frontier["output_per_m"]
    )
    saved_per_request = baseline - routed_total
    monthly_saved = saved_per_request * req.requests_per_month

    return {
        "is_estimate": True,
        "mix_source": mix_source,
        "scored_queries": len(req.queries or []),
        "inputs": {
            "requests_per_month": req.requests_per_month,
            "input_tokens": req.input_tokens,
            "output_tokens": req.output_tokens,
            "mode": req.mode,
        },
        "tier_mix": {k: round(v * 100, 1) for k, v in mix.items()},
        "tiers": per_request,
        "baseline_model": frontier["id"],
        "baseline_name": frontier.get("name"),
        "cost_per_request_baseline": baseline,
        "cost_per_request_routed": routed_total,
        "monthly_cost_baseline": baseline * req.requests_per_month,
        "monthly_cost_routed": routed_total * req.requests_per_month,
        "monthly_saved": monthly_saved,
        "yearly_saved": monthly_saved * 12,
        "daily_saved": monthly_saved / 30.0,
        "savings_pct": round(saved_per_request / baseline * 100, 1) if baseline > 0 else 0.0,
        "cheapest_tier": min(per_request, key=lambda t: per_request[t]["cost_per_request"]) if per_request else None,
        "unpriced_tiers_fell_back": missing,
        "scored_detail": detail[:25],
        "caveat": (
            "Projection from your inputs, not a measurement. Only real routed "
            "traffic turns an estimate into a verified saving."
        ),
    }


@router.post("/project/bill")
def project_bill(req: BillProjectRequest):
    """Project routing cost and savings from a visitor's current bill.

    This is the "paste your bill" path: the monthly bill is the baseline, so
    the result is expressed against money the visitor already recognises. The
    tier mix comes from a stated breakdown or a labelled workload profile; the
    token shape can be supplied or falls back to 500/500. Every assumption is
    echoed in `assumptions`, and the response is always `is_estimate`.
    """
    input_tokens = DEFAULT_INPUT_TOKENS if req.input_tokens is None else req.input_tokens
    output_tokens = DEFAULT_OUTPUT_TOKENS if req.output_tokens is None else req.output_tokens
    tokens_assumed = req.input_tokens is None or req.output_tokens is None
    if not (input_tokens or output_tokens):
        raise HTTPException(400, "input_tokens and output_tokens cannot both be zero")

    if req.tier_mix:
        mix = _tier_mix_from_input(req.tier_mix)
        mix_source = "asserted"
    else:
        mix = WORKLOAD_MIXES[req.workload]
        mix_source = "workload"

    tier_models = dict(req.tier_models or {})
    if req.frontier_model and "frontier" not in tier_models:
        tier_models["frontier"] = req.frontier_model
    prices, missing = _resolve_tier_prices(tier_models)
    frontier = prices["frontier"]

    per_request = {}
    routed_per_request = 0.0
    for tier, share in mix.items():
        if share <= 0:
            continue
        row = prices[tier]
        cost = (
            input_tokens / 1_000_000 * row["input_per_m"]
            + output_tokens / 1_000_000 * row["output_per_m"]
        )
        per_request[tier] = {
            "share_pct": round(share * 100, 1),
            "model": row["id"],
            "name": row.get("name"),
            "cost_per_request": cost,
        }
        routed_per_request += share * cost

    baseline_per_request = (
        input_tokens / 1_000_000 * frontier["input_per_m"]
        + output_tokens / 1_000_000 * frontier["output_per_m"]
    )
    if baseline_per_request <= 0:
        raise HTTPException(400, "the selected baseline model has no usable price")

    # Both costs scale with volume, so the ratio is volume-independent. The
    # visitor's actual bill then anchors the dollar result.
    ratio = routed_per_request / baseline_per_request
    monthly_routed = req.monthly_bill_usd * ratio
    monthly_saved = req.monthly_bill_usd - monthly_routed
    savings_pct = (1.0 - ratio) * 100.0

    requests_estimated = req.requests_per_month is None
    if requests_estimated:
        # What volume would produce this bill on the baseline model?
        requests_per_month = max(1, round(req.monthly_bill_usd / baseline_per_request))
        implied_bill = req.monthly_bill_usd
    else:
        requests_per_month = req.requests_per_month
        implied_bill = baseline_per_request * requests_per_month

    assumptions = [
        f"Current spend assumed to be all on {frontier['id']}.",
    ]
    if requests_estimated:
        assumptions.append(
            "Request volume estimated from your bill at the token shape below."
        )
    if tokens_assumed:
        assumptions.append(
            f"Token shape assumed at {DEFAULT_INPUT_TOKENS} input / "
            f"{DEFAULT_OUTPUT_TOKENS} output tokens per request."
        )
    if mix_source == "workload":
        assumptions.append(
            f"Tier mix assumed from the '{req.workload}' workload profile."
        )

    return {
        "is_estimate": True,
        "mix_source": mix_source,
        "workload": req.workload,
        "inputs": {
            "monthly_bill_usd": req.monthly_bill_usd,
            "requests_per_month": requests_per_month,
            "input_tokens": input_tokens,
            "output_tokens": output_tokens,
            "mode": req.mode,
        },
        "bill": {
            "monthly_usd": req.monthly_bill_usd,
            "requests_per_month": requests_per_month,
            "requests_estimated": requests_estimated,
            "tokens_assumed": tokens_assumed,
            # What the stated/estimated volume costs at baseline rates. When the
            # volume is estimated this equals the bill by construction; when it
            # was supplied, a gap means the bill and token shape disagree.
            "implied_bill_from_tokens": implied_bill,
        },
        "tier_mix": {k: round(v * 100, 1) for k, v in mix.items()},
        "tiers": per_request,
        "baseline_model": frontier["id"],
        "baseline_name": frontier.get("name"),
        "cost_per_request_baseline": baseline_per_request,
        "cost_per_request_routed": routed_per_request,
        "monthly_cost_baseline": req.monthly_bill_usd,
        "monthly_cost_routed": monthly_routed,
        "monthly_saved": monthly_saved,
        "yearly_saved": monthly_saved * 12,
        "daily_saved": monthly_saved / 30.0,
        "savings_pct": round(savings_pct, 1),
        "cheapest_tier": min(per_request, key=lambda t: per_request[t]["cost_per_request"]) if per_request else None,
        "unpriced_tiers_fell_back": missing,
        "assumptions": assumptions,
        "caveat": (
            "Bill-scaled projection, not a measurement. It assumes today's spend "
            "is all on the baseline model at the token shape above; replace the "
            "assumptions with real traffic before treating this as verified."
        ),
    }
