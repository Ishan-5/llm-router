# Architecture

The plain-English map of RouteWise: what runs where, how a request moves, what
is stored, and why the pieces are shaped this way. If this file and the code
disagree, the code wins — update this file in the same change.

## Mental model

RouteWise is a reverse proxy for LLM calls. A request arrives at the FastAPI
backend, is checked for obvious prompt injection, optionally answered from live
web search, checked against a per-key semantic cache, and scored locally for
difficulty. The score maps to `cheap`, `mid` or `frontier` (or to a support
policy's cuts), governance rules may lower that tier, and the chosen tier is
called with failover. The answer, tokens, cost, latency, tier and reason are
written to `request_logs`; the dashboard, analytics endpoints and alerts read
from there. The router is stateless with respect to conversations — the caller
owns the history.

## System map

| Layer | Lives in | Responsibility |
|---|---|---|
| Web dashboard | `frontend/` | React 18 + Vite + Tailwind 4. Routing demo, playground, dashboard tabs, calculator, bill importer, guide, pricing, onboarding. |
| API | `backend/router/` | FastAPI app: auth, rate limits, routing, budgets, cache, failover, logs, analytics, alerts, calculator, provider health. |
| Difficulty inference | `backend/src/`, `backend/models/` | MiniLM embeddings + LightGBM ensemble, loaded in-process. No API call to score. |
| Support policies | `backend/router/support_policy.py`, `customer-support/` | Support-trained regressor exposed as `lisa` (3-tier) and `kate` (2-tier). |
| Database | PostgreSQL via `DATABASE_URL` | Durable keys, teams, logs, settings, alerts, pricing. Falls back to local SQLite only when `DATABASE_URL` is unset. |
| Semantic cache | `backend/router/cache.py` | Per-key cosine-similarity cache in the `query_cache` table. |
| CLI | `cli/` | Node/TypeScript terminal client over the hosted REST API. No runtime deps. |
| Python SDK | `sdk/routewise/` | Thin `requests` wrapper over the REST API. |
| MCP gateway | `backend/router/mcp_server.py` | Local stdio MCP tool (`ask_routewise`) that runs the pipeline in-process. No auth; local use only. |
| Observability | `backend/router/metrics.py`, `observability/` | Prometheus metrics, Grafana dashboards, health probes. |
| CI | `.github/workflows/ci.yml` | Backend lint + pytest, CLI `node:test`, frontend build. |

## Request lifecycle

Both `POST /route` and the OpenAI-compatible `POST /v1/chat/completions` follow
the same shape. Streaming (`/route/stream`, `stream: true`) uses the same routing
decision and emits SSE.

1. **Edge and auth.** CORS, baseline security headers, then either an API key
   (`Authorization: Bearer rw_...`) or a Supabase JWT for dashboard endpoints.
   Rate limits are per key and split by path: a provider-call bucket and a larger
   read-only bucket, so dashboard polling cannot starve real requests.
2. **Tags.** `X-RouteWise-Team` and `X-RouteWise-Feature` are normalized and
   attached to the log row. A key that belongs to a team inherits the team name
   as its default tag. Tags never fail a request.
3. **Governance snapshot.** Budget status is computed from the key's daily and
   monthly caps and the team's monthly cap. The tightest applicable cap wins.
4. **Guardrails.** Known prompt-injection patterns are rejected with `400`. PII
   is sanitized before logging. This is regex-based and best-effort.
5. **Fast paths.** Time-sensitive queries can be answered by Tavily. The semantic
   cache lookup runs in parallel with difficulty scoring. A cache hit returns
   cost `0`, logs the hit, and skips the provider.
6. **Difficulty score.** The newest user message is embedded with MiniLM plus a
   few handcrafted signals. A LightGBM ensemble predicts a 0–10 score. With
   conversation history, the last few turns are scored separately and the higher
   score wins, so a follow-up can escalate but never de-escalate. Support
   policies reuse the same embedder and map the score with their own cuts.
7. **Tier decision.** An explicit override is applied first, then an exhausted
   budget forces `cheap`, then the key's maximum tier is applied. A 2-tier
   support policy has no `mid` band, so forcing `mid` is rejected. The decision
   and its reason are built for the response and the log.
8. **Provider call.** `call_with_failover` starts at the chosen tier, skips
   immediately on rate limits, retries transient errors once, steps toward
   cheaper tiers, and uses Gemini as the independent last resort. BYOM overrides
   and per-request provider keys take precedence over server configuration.
9. **Persist and explain.** The request log stores score, intended and actual
   tier, fallback, cache hit, model, tokens, cost, latency, budget state, tags,
   reason and (later) quality/label feedback. The response returns the answer,
   route metadata and the budget block; stream responses mirror the budget in
   headers.
10. **Async follow-ups.** Quality judging and difficulty labeling run after the
    response, and a successful non-cached answer may be written to the cache.

### Flow diagram

```mermaid
flowchart LR
    Q[Request] --> A{Auth + rate limit}
    A -->|fail| E[401 / 429]
    A --> G{Injection?}
    G -->|yes| X[400 rejected]
    G -->|no| W{Time-sensitive?}
    W -->|yes| WS[Tavily web answer]
    W -->|no| C{Cache hit?}
    C -->|yes| R[Cached answer, cost 0]
    C -->|no| S[Difficulty score]
    S --> T{Tier + governance}
    T -->|budget cap| Ch[Cheap]
    T -->|score| Ch
    T -->|score| M[Mid]
    T -->|score| F[Frontier]
    F -.fail.-> M
    M -.fail.-> Ch
    F -.all fail.-> Gem[Gemini last resort]
    M -.all fail.-> Gem
    Ch -.all fail.-> Gem
    Ch --> L[Log + response]
    M --> L
    F --> L
    Gem --> L
    WS --> L
    R --> L
```

## Routing policies

| Name | Policy id | Model | Ladder | Use |
|---|---|---|---|---|
| **emma** | `generic` | General difficulty ensemble | cheap → mid → frontier | Default / general chat, dev tools, agents |
| **lisa** | `3tier` | Support-trained regressor | cheap → mid → frontier | Customer support, balanced |
| **kate** | `2tier` | Support-trained regressor | cheap → frontier (no mid) | Support where a miss is expensive |

`emma` uses dynamic cuts moved by the sensitivity slider (economy / balanced /
quality). `lisa` and `kate` ship fixed support-tuned cuts. All three share the
same MiniLM embedder; `lisa` and `kate` share the support regressor and differ
only in how the score is cut. Selecting a policy costs no extra LLM call and no
extra embedding pass. Measured numbers live in `README.md` and
`docs/MODEL_CARD.md`.

The frontend uses the same names and cuts (`frontend/src/models.js`,
`frontend/src/productMetrics.js`) so the diagram and the API cannot drift.

## Data model

Schema is created with SQLAlchemy `Base.metadata.create_all()` plus a small
late-schema migration helper in `db.py` for columns added after launch. There is
no Alembic; one-off scripts under `backend/` cover older changes.

| Table | Purpose |
|---|---|
| `teams` | Budget bucket a customer can put keys under. One monthly cap shared by its keys. |
| `api_keys` | The `rw_...` key, owner, team, daily/monthly caps, default policy, max tier, threshold, cache flag. |
| `key_provider_configs` | Per-key BYOM provider/model overrides, encrypted provider key, hint, custom prices. |
| `request_logs` | One row per request: query/response (sanitized), score, intended/actual tier, fallback, cache hit, model, tokens, cost, latency, budget state, reason, tags, quality/label/feedback fields. |
| `user_configs` | Per-user tier → provider/model BYOM overrides. |
| `user_settings` | Per-user router threshold. |
| `alert_rules` | Webhook rule: type, threshold, URL, cooldown state. |
| `alert_events` | Delivery history: rule, payload, status code, error, test flag, timestamp. |
| `model_pricing` | Provider/model price catalog. |
| `query_cache` | Per-key semantic cache entries (created by `cache.py`). |

BYOM provider keys are encrypted at rest; only a hint is returned to clients.
Request logs are the source for analytics, savings reports, chargeback exports,
labeling and alerts.

## API surface

Routes are mounted in `backend/router/main.py`. The groups below are the useful
map, not an exhaustive list.

| Group | Key endpoints |
|---|---|
| OpenAI-compatible | `POST /v1/chat/completions` (streaming supported) |
| Routing | `POST /route`, `POST /route/stream`, `POST /route/explain`, `GET /route/policies`, `POST /route/feedback`, `POST /route/label` |
| Keys and teams | `GET/POST /keys`, `PATCH/DELETE /keys/{id}`, `GET/PUT /keys/{id}/byom`, `GET/POST /teams`, `PATCH/DELETE /teams/{id}` |
| Config and pricing | `GET/POST/DELETE /config`, `GET /pricing`, `GET /providers`, `GET/POST /settings` |
| Analytics and logs | `GET /stats`, `GET /logs`, `GET /logs/{id}`, `GET /analytics`, `GET /analytics/tags`, `GET /spend-insights`, `GET /report/savings`, `GET /export/logs.csv`, `GET /export/chargeback.csv`, `GET /labeling/queue` |
| Evaluation | `GET /calibrate`, `GET /compare`, `POST /simulate`, `GET /policy-analytics`, `POST /evaluate`, `GET /stats/reliability` |
| Providers | `GET /providers/health`, `GET /providers/timeline` |
| Calculator | `GET /catalog`, `GET /tiers`, `POST /project`, `POST /project/bill` |
| Alerts | `GET/POST /alerts`, `GET /alerts/history`, `POST /alerts/{id}/test`, `DELETE /alerts/{id}` |
| Admin and demo | `GET /admin/stats`, `/admin/keys`, `/admin/logs`, `/admin/users`; `GET/POST /demo/chaos` |
| Operations | `GET /health`, `/health/live`, `/health/ready`, `/metrics`, `/metrics/prometheus` |

`/route/explain` and `/route/policies` are free: no provider call, no cache
access, no request-log row. `/metrics` is the JSON rollup; `/metrics/prometheus`
is the text exposition and can be gated with HTTP Basic when
`METRICS_BASIC_USER` is set.

## Frontend map

Routes are registered in `frontend/src/App.jsx`.

| Route | Page | Purpose |
|---|---|---|
| `/` | `HomePage` | Policy picker (Emma / Lisa / Kate), live demo, routing diagram. |
| `/landing`, `/pitch` | `LandingPage`, `PitchPage` | Marketing and pitch surfaces. |
| `/models`, `/pricing` | `PricingRoute` | Model/tier pricing. |
| `/metrics` | `MetricsDashboard` | Public measured metrics. |
| `/policies` | `PolicyAnalytics` | Policy comparison and evaluation. |
| `/reliability` | `ReliabilityPage` | Calibration and reliability. |
| `/dashboard` | `DashboardPage` | Signed-in operations dashboard (12 tabs). |
| `/playground` | Playground | Send requests and inspect responses. |
| `/guide` | `GuidePage` | Searchable integration guide. |
| `/evaluate` | `EvaluatePage` | Score a query and compare policies. |
| `/calculator` | `SavingsCalculator` | Volume/token and prompt-mix savings. |
| `/bill` | `BillImporter` | Bill-first savings estimate; prefills the calculator. |
| `/get-started` | `OnboardingWizard` | Five-step onboarding, including "Your bill". |
| `/admin` | `AdminPage` | Admin-only global stats, keys, logs, users. |
| `/about`, `/auth`, `/privacy`, `/terms` | — | Static/auth surfaces. |

Dashboard tabs: Overview, API keys, Teams, Playground, Analytics, Provider
health, Tags, Savings report, Replay, Request logs, Labeling, Alerts.

Shared frontend modules:

- `api.js` — REST/SSE client.
- `productMetrics.js` — single source of truth for displayed numbers.
- `models.js` — tier models, cuts and policy bands.
- `supabase.js` — auth client.
- `conversation.js` — chat bubbles → router transcript.
- `useTheme.js`, `index.css` — theme tokens and dark mode.

The design tokens are CSS variables (`--color-signal`, `--color-cool`,
`--color-danger`, `--color-muted`, etc.) in `index.css`. Components should use
those tokens, not hardcoded colors.

## CLI, SDK, and MCP

- **CLI** (`cli/`): `ask`, `stream`, `chat`, `models`, `whoami`, `doctor`,
  `evaluate`, `login`, `byom`, plus config/stats helpers. Answers go to stdout,
  routing metadata to stderr, so it composes in shell pipelines. Zero runtime
  dependencies; Node 20+ `fetch`.
- **SDK** (`sdk/routewise/`): `RouteWiseClient.ask`, `ask_stream`, `get_models`.
  Accepts `model="emma" | "lisa" | "kate"` or raw `support_mode`.
- **MCP** (`backend/router/mcp_server.py`): stdio server exposing one tool,
  `ask_routewise(query, override_tier?, threshold?)`. It runs the pipeline
  locally, makes no HTTP round-trip, and has no auth. Do not expose it as a
  network service without adding auth.

## Configuration

Variable names only — never values. The authoritative examples are
`.env.example`, `frontend/.env.example`, and `render.yaml`.

| Group | Variables | Purpose |
|---|---|---|
| Database | `DATABASE_URL` | PostgreSQL in production; local SQLite fallback when unset. |
| Providers | `GROQ_API_KEY`, `GROQ_KEYS_CHEAP`, `GROQ_KEYS_MID`, `GROQ_KEYS_FRONTIER`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY` | Tier credentials and optional multi-key rotation. |
| Search | `TAVILY_API_KEY` | Time-sensitive web answers. |
| Auth | `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `ADMIN_USER_ID` | Dashboard JWT verification and admin identity. |
| CORS | `ALLOWED_ORIGINS` | Comma-separated allowed frontend origins. |
| Local model | `DISABLE_OLLAMA` | Skip local Ollama and use the hosted cheap model. |
| BYOM | `BYOM_ENCRYPTION_KEY` | Encryption key for stored provider credentials. |
| Labels/judging | `GROQ_JUDGE_API_KEY`, `GROQ_LABEL_API_KEY`, `GROQ_LABEL_MODEL` | Post-hoc quality and difficulty labeling. |
| Metrics | `METRICS_BASIC_USER`, `METRICS_BASIC_PASSWORD` | Optional HTTP Basic gate on `/metrics/prometheus`. |
| Frontend | `VITE_API_BASE`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_ADMIN_USER_ID` | Backend URL, auth project, admin UI. |

## Deployment and operations

- **Backend:** Docker image (`Dockerfile`) deployed from `render.yaml` on Render.
  Health checks: `/health/live` for the process, `/health/ready` for the
  database. `DISABLE_OLLAMA=true` in the cloud.
- **Frontend:** Vercel, built from `frontend/` with Vite.
- **CI:** GitHub Actions runs backend lint + pytest with coverage, CLI
  `npm test`, and frontend `npm run build`.
- **Monitoring:** Prometheus scrapes `/metrics/prometheus`; Grafana dashboards
  live in `observability/grafana/dashboards/`.
- **Alerts:** a per-process loop checks rules every five minutes, applies a
  cooldown, posts to the configured webhook, and records delivery in
  `alert_events`. Types: `daily_spend`, `error_rate`, `latency`, `spend_spike`,
  `spend_anomaly`, `budget_forecast`.

## Failure behavior

| Failure | Behavior |
|---|---|
| Provider rate limit | Skip to the next tier immediately; mark the key rate-limited. |
| Provider timeout/5xx | Retry once, then step down. |
| Whole chain down | Gemini answers as the independent last resort; otherwise `503`. |
| Budget cap exhausted | Force `cheap`; never reject. Visible in reason, body, log, dashboard. |
| Cache miss/failure | Continue with normal routing. |
| Support policy unavailable | Raise `503`; never silently use a different scorer. |
| Alert webhook failure | Record the error in `alert_events`; do not crash the loop. |
| Database unavailable | Health readiness fails; requests that need durable logs/keys will fail. |

## Known limits

- Rate limits, circuit breakers, the key cache and load-balancer state are
  in-process. A multi-instance deployment needs Redis or another shared store.
- The semantic cache scans recent rows in the database; there is no pgvector
  index yet.
- The alert loop is per process, with a small race window between instances.
- Schema changes use `create_all()` plus ad-hoc migrations; there is no Alembic.
- Guardrails are regex-based.
- BYOM configuration is per user, not per API key.
- The difficulty model is weakest on short, jargon-heavy math/physics
  one-liners.
- The MCP server has no auth and is for local stdio use only.

The scaling plan for the first four items is in
[`production_upgrade_needed.md`](../production_upgrade_needed.md).

## Decisions

Architecture decisions are recorded in [`docs/adr/`](adr/README.md):

- [ADR 001 — Two rate-limit budgets, split by path](adr/001-rate-limit-buckets.md)
- [ADR 002 — Degrade the tier instead of failing the request](adr/002-provider-failover.md)
- [ADR 003 — Route on a continuous difficulty score, with prices that ascend](adr/003-cost-aware-tiers.md)

Add a new ADR instead of rewriting an accepted one.
