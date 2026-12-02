# AGENTS.md

Canonical instructions for AI coding agents working in this repository. Read this
file before editing anything. Other agent files (`CLAUDE.md`, Cursor rules, etc.)
point here so the rules cannot drift.

If a request conflicts with `docs/CONSTRAINTS.md`, stop and ask. The user's
explicit instruction wins, but only after they have seen the conflict.

## What this repository is

RouteWise is a cost-aware LLM router. It scores each request for difficulty,
sends easy work to a cheap model and hard work to a frontier model, and keeps
the routing decision visible. The repo contains:

- **`backend/`** — FastAPI router, difficulty model, provider failover, semantic
  cache, budgets, alerts, analytics endpoints.
- **`frontend/`** — React 18 + Vite + Tailwind 4 dashboard, calculator, bill
  importer, playground, pricing/guide pages.
- **`cli/`** — the `routewise` Node/TypeScript CLI.
- **`sdk/`** — the Python client SDK.
- **`customer-support/`** — support-policy training data, artifacts and docs.
- **`docs/`** — architecture, ADRs, roadmap, model card, handover.
- **`observability/`** — Prometheus config and Grafana dashboards.

Live surfaces: frontend at <https://llm-router-nine-eta.vercel.app/> and backend
at <https://llm-router-d2b2.onrender.com>.

## Read order

1. This file.
2. `docs/CONSTRAINTS.md` — the hard blacklist and product invariants.
3. `docs/HANDOVER.md` — the current state of the work.
4. `docs/ARCHITECTURE.md` — system map, request flow, data model.
5. The relevant `docs/adr/` record and the code you are about to change.
6. `README.md` for the public product contract and measured results.

If documentation and code disagree, **code wins** — then update the doc in the
same change. Do not silently trust a stale handover or session dump.

## Hard rules (summary)

The full list is in `docs/CONSTRAINTS.md`. The non-negotiables:

- **Never read, print, commit or paste secrets** from `.env`, `backend/.env`,
  `frontend/.env`, platform dashboards, or any `*_KEY` / `*_TOKEN` /
  `*_SECRET` value. Assume required environment variables are already set.
- **Never edit `LICENSE`.**
- **Never touch `personal/`.** It holds local-only session dumps, the resume, the
  project PDF, interview prep and the work tracker. It is gitignored.
- **Never rewrite measured numbers, the README badge, dataset arithmetic, or the
  `## 📊 Measured results` section.** The README is guarded by tests.
- **Keep the policy names** `emma` (generic), `lisa` (3-tier support) and `kate`
  (2-tier support). Do not rename them or add aliases in docs or UI.
- **Budgets downgrade, never hard-stop.** An exhausted cap forces the cheap tier
  and must stay visible in `route_reason`, the response `budget` block, the log
  row and the dashboard.
- **No new runtime dependency without asking.** Prefer the standard library and
  what is already installed.
- **One feature at a time.** No drive-by refactors, formatting sweeps, or
  unrelated file moves in the same change.
- **Report before pushing.** Push only after the user says "push". Prefer 1–2
  files per commit; never more than 3 unless the user approves.
- **Never force-push `main`** and never rewrite published history.

## Commands

These are the verified local commands on Windows. CI runs the equivalent from
the repository root on Linux.

### Backend tests

```powershell
cd backend
..\venv\Scripts\python.exe -m pytest -q
..\venv\Scripts\python.exe -m pytest tests/test_product_metrics.py -q
```

`tests/test_product_metrics.py` is the README/number guard. Run it whenever you
touch `README.md`, displayed metrics, pricing copy, or test counts.

### Lint

```powershell
# from the repository root
.\venv\Scripts\python.exe -m ruff check .
```

### Frontend

```powershell
cd frontend
npm ci
npm run build
```

There is no frontend unit-test script. The build is the gate; verify UI changes
manually in light and dark mode at mobile and desktop widths, plus keyboard
focus and `prefers-reduced-motion`.

### CLI

```powershell
cd cli
npm ci
npm test
```

This runs `tsc` and the `node:test` suite.

### Full CI parity

Run all four gates before reporting a cross-cutting change:

1. `ruff check .`
2. backend `pytest`
3. CLI `npm test`
4. frontend `npm run build`

## Definition of done

Do not call a change complete until all of these are true:

- [ ] The change is scoped to one feature or one docs correction.
- [ ] New behavior has a test at the lowest level that can catch a regression
      (backend pytest is preferred).
- [ ] The focused tests pass.
- [ ] The full backend suite passes.
- [ ] `ruff check .` is clean.
- [ ] If the README badge or test counts changed, the badge equals the full
      suite (pytest collected + CLI `node:test` cases) and
      `pytest tests/test_product_metrics.py` passes.
- [ ] If the frontend changed, `npm run build` passes and the UI was checked in
      both themes.
- [ ] If the CLI changed, `cd cli && npm test` passes.
- [ ] No secrets, debug prints, commented-out code, generated data, or unrelated
      formatting are in the diff.
- [ ] `docs/HANDOVER.md` (and any affected doc) is updated if behavior or
      workflow changed.
- [ ] The report lists what changed, why, the exact commands run, and the risk.
- [ ] The user has said "push".

If a test fails, fix the cause. Do not weaken or delete the assertion to get a
green run. If the assertion encodes an obsolete invariant, say so explicitly and
get approval before changing it.

## Workflow

1. **Read** the relevant files. Reproduce the issue or trace the existing path.
2. **Confirm scope.** If the request is ambiguous, ask one focused question
   instead of guessing.
3. **Make the smallest change** that satisfies the request. Leave unrelated code
   alone.
4. **Test** at the narrowest useful level, then the full suite.
5. **Update docs** that describe the changed behavior. Do not add a second source
   of truth; link to the canonical file.
6. **Report** for review. Wait.
7. **On "push":**
   - Check `git status` and `git diff`.
   - If `.git/index.lock` exists and no git process is running, remove it and
     retry.
   - Stage only the intended files.
   - Commit with a small, descriptive message.
   - Push to `origin main`.
   - Confirm the working tree is clean.
   The GitHub ruleset bypass notice on push is expected; it is not an error.

### Commit messages

`<type>: <lower-case imperative summary>`

Types: `feat`, `fix`, `docs`, `test`, `chore`, `perf`, `refactor`.

Examples:

- `feat: add provider health timeline`
- `fix: keep budget scope in stream headers`
- `docs: document bill import and the operations dashboard`

One logical change per commit. Never mix a feature with a docs sweep or a
refactor. Never put secrets in a message.

## Approved dependencies

The authoritative lists are `requirements.txt`, `frontend/package.json`,
`cli/package.json` and `sdk/setup.py`. Highlights:

- **Backend:** FastAPI, SQLAlchemy, LightGBM, sentence-transformers, joblib,
  httpx, Prometheus client, psycopg2.
- **Frontend:** React 18, Vite 5, Tailwind 4, React Router 7, Recharts,
  Supabase JS, react-markdown.
- **CLI:** TypeScript, Node 20+, zero runtime dependencies.
- **SDK:** Python 3.10+, `requests`.

Rules:

- Do not add a UI kit, chart library, state library, or migration tool because a
  blog post or component gallery used it.
- The frontend is **not** a shadcn project: no `components.json`, no `@/` alias,
  no `cn()` helper, no Radix/Motion/lucide packages. Copy-paste components must
  be adapted to the existing tokens in `frontend/src/index.css`, not dropped in
  with a full framework migration.
- If a component needs a new dependency, state the runtime/bundle cost and make
  it lazy-loaded where practical. The vendor and chart chunks are already
  configured in `frontend/vite.config.js`.
- Check for an existing helper before adding a package.

## Intentional behavior (do not "fix")

- Budget exhaustion **downgrades to cheap**; it never returns `429` or blocks the
  request. The cap is named in `route_reason`, the response `budget` block, the
  log row and the dashboard.
- `/route/explain` makes **no provider call**, reads/writes no cache, and writes
  no request-log row.
- The semantic cache skips queries under 12 characters and bypasses requests
  carrying conversation history unless `allow_context_cache` is set.
- The router stores **no conversation memory**. The caller sends the history it
  wants scored.
- A requested support policy that is unavailable raises rather than silently
  falling back to a model that did not score the request.
- Failover is ordered toward cheaper tiers, with Gemini as the independent
  last-resort provider.
- Demo chaos activation is admin-only; public status is readable without auth.
- Optional tags (`X-RouteWise-Team`, `X-RouteWise-Feature`) never fail a request.

## Where to look

| Question | File |
|---|---|
| Public product, pricing, measured results, features | `README.md` |
| Hard blacklist and product invariants | `docs/CONSTRAINTS.md` |
| Current state and local quirks | `docs/HANDOVER.md` |
| System map, request flow, DB, API, frontend | `docs/ARCHITECTURE.md` |
| Why a design was chosen | `docs/adr/` |
| Near-term atomic work | `docs/ROADMAP.md` |
| Difficulty model details | `docs/MODEL_CARD.md` |
| Setup, tests, commit conventions | `CONTRIBUTING.md` |
| Scaling plan (Redis, pgvector, async) | `production_upgrade_needed.md` |
| Local session log and personal notes | `personal/` (not committed) |

## When unsure

Ask. A short question is cheaper than a wrong refactor, a leaked secret, or a
stale measured number. Do not invent a provider, a price, a metric, a test
result, or a deployment state.
