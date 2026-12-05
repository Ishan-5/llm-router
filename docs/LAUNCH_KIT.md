# Launch kit

Copy/paste drafts for publishing RouteWise. Keep claims aligned with the README's
measured-results section.

## Canonical facts (safe to repeat)

- Scores each query for difficulty, then routes to cheap/mid/frontier.
- Measured benchmark (500 coding prompts, March 2026): **50% cheaper** than
  always-frontier on the same benchmark mix (before semantic-cache savings).
- Difficulty scorer: **77.5% exact-tier accuracy** on a 200-example holdout.
- Routing decision: **~17 ms** average (end-to-end response time depends on provider/model).
- 514 tests passing (435 pytest + 79 CLI node:test).
- Surfaces: REST API, OpenAI-compatible endpoint, Python SDK, terminal CLI, MCP server.
- Live demo: https://llm-router-nine-eta.vercel.app/
- API: https://llm-router-d2b2.onrender.com
- PyPI: https://pypi.org/project/routewise/
- npm: https://www.npmjs.com/package/routewise
- Repo: https://github.com/Ishan-5/llm-router

## Show HN draft

**Title:** Show HN: RouteWise – route LLM requests by difficulty to cut costs ~50%

**Text:**
Hi HN — I built RouteWise, an LLM router that scores each request's difficulty and routes it to the cheapest model tier that can plausibly handle it (cheap/mid/frontier), instead of sending everything to a frontier model.

Measured on a 500-prompt coding benchmark (March 2026), it was 50% cheaper than always-frontier on that mix before semantic-cache savings. The difficulty scorer gets 77.5% exact-tier accuracy on a 200-example holdout, and the routing decision itself adds ~17ms (provider latency dominates end-to-end time).

It ships as a FastAPI backend + React dashboard, plus a Python SDK, a terminal CLI, an OpenAI-compatible endpoint, and an MCP server. There's a live demo and the packages are on PyPI/npm.

What it does not do: it doesn't train on your prompts, doesn't store conversation memory (the caller sends history), and it doesn't hard-stop on budget exhaustion — it downgrades to the cheap tier and makes that visible.

I'd love feedback on the evaluation setup and the failure modes you'd want to see measured (wrong-tier quality misses, cache false hits, provider failover behavior).

Links: demo https://llm-router-nine-eta.vercel.app/ | repo https://github.com/Ishan-5/llm-router

## Reddit draft (r/LocalLLaMA / r/LLMDevs)

**Title:** I built an LLM router that picks cheap/mid/frontier per request (50% cheaper on my benchmark)

I got tired of sending every prompt to a frontier model, so I built RouteWise: it scores prompt difficulty and routes to the cheapest tier that should handle it.

Results from a 500-prompt coding benchmark (before cache): 50% cheaper than always-frontier on the same mix. The scorer is 77.5% exact-tier accurate on a 200-example holdout; routing decision is ~17ms.

It includes a dashboard, API, Python SDK, CLI, OpenAI-compatible endpoint, and MCP server. Budget caps downgrade to cheap (not hard-stop) and the decision is visible in logs/response.

Demo: https://llm-router-nine-eta.vercel.app/
Repo: https://github.com/Ishan-5/llm-router

Happy to hear what you'd want measured before trusting a router in production.

## dev.to / Hashnode outline

**Title:** How I cut LLM API cost by 50% with difficulty-based routing

1. The problem: most requests don't need the frontier model.
2. The idea: score difficulty, route cheap/mid/frontier.
3. The system: FastAPI router, LightGBM scorer, semantic cache, provider failover.
4. The benchmark: 500 coding prompts; 50% cheaper before cache; what "cheaper" means.
5. The hard parts: wrong-tier misses, calibration, cache false hits, budget behavior.
6. What I measured honestly: 77.5% exact-tier accuracy, ~17ms routing decision.
7. Try it: demo / SDK / CLI / MCP.
8. Limits and next steps.

## 2-minute demo script

0:00-0:10 — "Every prompt doesn't need a frontier model. RouteWise routes by difficulty."
0:10-0:35 — Paste a simple prompt in playground. Show chosen tier = cheap, score, cost.
0:35-1:00 — Paste a hard coding/system-design prompt. Show tier = frontier, reason.
1:00-1:20 — Open dashboard/stats: show spend, savings, tier mix, cache/fallback visibility.
1:20-1:40 — Terminal: `routewise ask ...` then `routewise explain ...`.
1:40-1:55 — Show budget downgrade / failover signal (or explain slide) — "no hard stop, visible downgrade."
1:55-2:00 — Call to action: demo link, repo, `pip install routewise`, `npm i -g routewise`.

## Short "Why not just X?" answers

- **Why not always frontier?** Simple but expensive; many requests don't need it.
- **Why not OpenRouter/LiteLLM alone?** They make multi-provider access easy. RouteWise adds difficulty scoring, policy routing, budget downgrade behavior, and routing explanations on top.
- **Why trust the router?** Don't trust blindly: inspect `route_reason`, difficulty score, logs, and run evals; use explain/simulate before changing policy.
