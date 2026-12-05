# Handover

Living context for a fresh session. This is a **dated snapshot**, not a live
dashboard. Verify the current state with `git status`, `git log`, and the test
commands below before trusting any number here.

Last updated: **2026-12-05**

## Start here

1. Read [`AGENTS.md`](../AGENTS.md) and [`docs/CONSTRAINTS.md`](CONSTRAINTS.md).
2. Read [`docs/ARCHITECTURE.md`](ARCHITECTURE.md) for the system map.
3. Run `git status --short` and `git log --oneline -5`.
4. Run the focused README guard if docs or numbers are involved:

   ```powershell
   cd backend
   ..\venv\Scripts\python.exe -m pytest tests/test_product_metrics.py -q
   ```

5. Ask the user which single item to work on next. Do not start two.

## Current state

RouteWise is a working product, not a scaffold. The core router, three policies,
dashboard, CLI, SDK, MCP gateway, billing estimator, and operations tooling are
shipped.

### Core routing

- Difficulty scoring with MiniLM embeddings + a LightGBM ensemble; local, no API
  call to decide routing.
- Three policies: `emma` (generic), `lisa` (3-tier support), `kate` (2-tier
  support).
- Semantic cache, per-key scoping, 12-character minimum, history bypass.
- Ordered provider failover with Gemini as the independent last resort.
- Per-key daily/monthly budgets and team monthly budgets. Caps downgrade to
  cheap; they never hard-stop.
- BYOM provider/model overrides with encrypted credentials.
- OpenAI-compatible `/v1/chat/completions`, REST `/route`, SSE streaming,
  `/route/explain`, `/route/policies`, feedback and labeling.
- Guardrails: regex injection detection and PII sanitization.

### Dashboard and operations

Twelve dashboard tabs: Overview, API keys, Teams, Playground, Analytics, Provider
health, Tags, Savings report, Replay, Request logs, Labeling, Alerts.

Recent shipped surface:

- Bill import (`/bill`, `POST /project/bill`) and calculator prefill.
- Provider health and failover timeline.
- Policy replay.
- Tag cost explorer.
- Shareable savings report.
- Labeling queue.
- Spend insights.
- Chargeback CSV.
- Alert history and webhook test.
- Six alert types: `daily_spend`, `error_rate`, `latency`, `spend_spike`,
  `spend_anomaly`, `budget_forecast`.
- Per-key spend forecast/runway and stale-key detection.

### Other surfaces

- CLI (`cli/`): mirrors the API-key surfaces — ask/stream/chat, explain, label,
  review queue, savings/insights/tags, reliability, policy replay, simulate,
  provider health/timeline, CSV export, models/whoami/doctor/login/byom.
- Python SDK (`sdk/`): same coverage as the CLI's client, including explain,
  feedback/label, labeling queue, reporting endpoints and provider health.
- MCP stdio server (`backend/router/mcp_server.py`).
- Prometheus metrics, Grafana dashboards, health probes.
- Docker + Render backend, Vercel frontend, GitHub Actions CI.

## Verification snapshot

As of 2026-12-05:

| Check | Result |
|---|---|
| Backend pytest | 435 passed |
| CLI `node:test` | 79 tests |
| README badge / full suite | 514 |
| README/number guard | 53 passed |

These are snapshots. Re-run the commands; the README badge is the source of
truth for the full-suite total. If you add a test, update the badge and the
tech-stack table in the same change.

Commands:

```powershell
# backend
cd backend
..\venv\Scripts\python.exe -m pytest -q

# lint (repo root)
.\venv\Scripts\python.exe -m ruff check .

# frontend
cd frontend
npm run build

# CLI
cd cli
npm test
```

## Live deployments

| Surface | URL |
|---|---|
| Frontend | <https://llm-router-nine-eta.vercel.app/> |
| Pitch | <https://llm-router-nine-eta.vercel.app/pitch> |
| Dashboard | <https://llm-router-nine-eta.vercel.app/dashboard> |
| Calculator | <https://llm-router-nine-eta.vercel.app/calculator> |
| Bill import | <https://llm-router-nine-eta.vercel.app/bill> |
| Backend | <https://llm-router-d2b2.onrender.com> |

Demo chaos is admin-only to activate:

```http
POST /demo/chaos
{"active": true, "tiers": ["frontier"]}
```

Public status is readable at `GET /demo/chaos`.

## Local quirks

- The venv is at the repository root. From `backend/`, use
  `..\venv\Scripts\python.exe`.
- `.git/index.lock` occasionally blocks commits. If no git process is running,
  remove it and retry.
- Pushes to `main` succeed with a GitHub ruleset bypass notice. That notice is
  expected, not an error.
- The README and some older docs contain non-ASCII emoji. Avoid broad encoding
  rewrites; edit only the intended lines.
- `personal/` is gitignored. It holds the local work tracker (`WORK_TRACKER.md`),
  session dumps, resume, project PDF and interview prep. Do not move those back
  to the repository root.
- `updates.md` and `production_upgrade_needed.md` are project docs at the root.
  `production_upgrade_needed.md` is tracked; `updates.md` is currently
  untracked/ignored. Link to the tracked one; do not assume the untracked one is
  available in a clone.
- The frontend is React 18 + Vite 5 + Tailwind 4 in JSX, not TypeScript and not
  a shadcn project.

## Recent decisions

- [ADR 001 — Two rate-limit budgets, split by path](adr/001-rate-limit-buckets.md)
- [ADR 002 — Degrade the tier instead of failing the request](adr/002-provider-failover.md)
- [ADR 003 — Route on a continuous difficulty score, with prices that ascend](adr/003-cost-aware-tiers.md)

When a decision changes, add a new ADR. Do not rewrite an accepted one.

## Known gaps

See [`docs/ROADMAP.md`](ROADMAP.md) for the working queue. The main ones:

- In-memory rate limits, circuit breakers, key cache and load-balancer state
  (single-instance only).
- Semantic cache scans recent rows; no pgvector index yet.
- Alert loop runs per process.
- `create_all()` plus ad-hoc migrations; no Alembic.
- BYOM config is per user, not per key.
- Regex-only guardrails.
- MCP server has no auth.
- ML model weakest on short, jargon-heavy math/physics one-liners.

## Documentation map

| What | Where |
|---|---|
| Public product / measured results | `README.md` |
| Agent contract | `AGENTS.md` |
| Hard rules | `docs/CONSTRAINTS.md` |
| System map | `docs/ARCHITECTURE.md` |
| Decisions | `docs/adr/` |
| Near-term work | `docs/ROADMAP.md` |
| Model card | `docs/MODEL_CARD.md` |
| Setup / CI / commit conventions | `CONTRIBUTING.md` |
| Scaling plan | `production_upgrade_needed.md` |
| Local session log | `personal/WORK_TRACKER.md` (not committed) |

## Next move

Ask the user for one item from `docs/ROADMAP.md` (or a new request), confirm the
scope, and implement it one feature at a time. Report before pushing.
