# Roadmap

Near-term, atomic work for RouteWise. This is a backlog, not a promise. Pick
**one** item with the user, finish it, verify it, report it, and only then start
the next.

The long-form scaling plan (Redis, pgvector, async workers, 1,000+ RPS target)
lives in [`production_upgrade_needed.md`](../production_upgrade_needed.md). The
public roadmap is in [`README.md`](../README.md#-roadmap). This file is the
working queue between the two.

## How to use this file

Every item should be small enough for one focused session:

- **Scope** — what changes and what explicitly does not.
- **Files** — the expected touch points.
- **Proof** — the test or build that proves it works.
- **Rollback** — the commit or flag that undoes it.

If an item cannot be described that narrowly, split it before starting.

## Now

The current product surface is complete enough to demo end to end. The highest
leverage work is reliability and the operator experience, not another dashboard
tab.

### 1. Shared state for multi-instance deployments

The backend keeps rate limits, circuit-breaker state, the key cache and
load-balancer cooldowns in process memory. That is correct for one Render
instance and wrong for two.

Split into independent tasks:

1. **Introduce a state interface.** Wrap the rate limiter, circuit breaker and
   key pool behind a small protocol with the current in-memory implementation as
   the default. No behavior change.
2. **Add a Redis implementation.** Same protocol, selected by an env var. Add
   connection health and a fallback to in-memory when Redis is unavailable.
3. **Move the key cache.** API-key lookups must not go stale across instances.
   Keep the short TTL and explicit invalidation on key changes.
4. **Move circuit breakers and 429 cooldowns.** A failure seen by one instance
   must be visible to the others.

**Proof:** backend tests for both implementations, plus a two-process smoke test
that trips a limit in one process and observes it in the other.

### 2. Semantic cache with pgvector

Today `query_cache` scans recent rows and computes cosine similarity in Python.
That is fine at demo volume and will not survive real traffic.

1. Add a `vector` column and an index via a migration.
2. Write embeddings on insert; fall back to the current scan when the extension
   is unavailable.
3. Keep the existing safety rules: per-key scope, 12-character minimum, history
   bypass, ceiling check.
4. Add a benchmark or a query-count assertion so the scan cannot silently return.

**Proof:** cache hit/miss tests, a migration test, and a query plan check.

### 3. Async logging and a single alert worker

`log_request` writes on the request path, and the alert loop runs per process.

1. Add a bounded queue + batch writer for request logs, with a synchronous
   fallback for tests and local dev.
2. Move alert evaluation to one worker (or a DB advisory lock) so two instances
   cannot race the same rule.
3. Preserve the existing `alert_events` history and cooldown semantics.

**Proof:** ordering/durability tests, a concurrent-worker test, and no increase
in request latency in a local benchmark.

### 4. Per-key BYOM isolation

BYOM configuration loads per user, so two keys owned by the same user share one
override. That is documented, but it is a governance gap for teams.

1. Add a key-scoped config lookup with the user config as fallback.
2. Keep the encrypted-at-rest storage and hint-only response.
3. Update the dashboard copy and the README known-limitations entry.

**Proof:** tests for key isolation, fallback, and encrypted storage; a build.

### 5. UI component adoption (one component at a time)

The component galleries (Bklit, Kokonut, Motion Primitives, Watermelon) are
references, not a migration. The frontend has its own tokens, React 18, Vite 5
and Tailwind 4.

1. Pick **one** component and one page.
2. Adapt it to `frontend/src/index.css` tokens; strip Next.js/TypeScript
   assumptions.
3. Add a dependency only if necessary, and lazy-load heavy chart/motion code.
4. Verify light/dark, mobile, keyboard focus, and `prefers-reduced-motion`.
5. Do not trigger a full shadcn migration or add a second design language.

Good first candidates: a sparkline/KPI card on Analytics or Tags, a provider
uptime card on Provider health, or a prompt input in the Playground.

**Proof:** `npm run build` plus a manual checklist.

## Next

- **ML-based injection/PII classifier.** Replace the regex-only guardrail with a
  scored classifier, keeping the regex path as a fast pre-filter. Needs a
  labeled set and an evaluation before it can block anything.
- **MCP auth.** The stdio server is local-only. Add a token or local-socket
  boundary before any network exposure.
- **Verify-then-escalate.** Use the existing quality judge to escalate a cheap
  answer that scores poorly, instead of trusting the pre-route score alone.
- **Pricing sync.** Pull provider prices on a schedule instead of relying on the
  checked-in catalog, with a test that prices still ascend.
- **Retention policy.** Define how long `request_logs` and `query_cache` rows
  live, and enforce it in one place.

## Docs and repo hygiene

- Keep the README badge equal to the full suite. If tests are added, update the
  badge and the tech-stack table in the same change and run
  `pytest tests/test_product_metrics.py`.
- Keep `README.md`, `docs/ARCHITECTURE.md`, `docs/MODEL_CARD.md` and
  `docs/HANDOVER.md` consistent when behavior changes.
- Remaining internal root files (`updates.md`, `production_upgrade_needed.md`)
  can move under `docs/` eventually, but only with link updates and a test run.
  Do not move them during a feature change.
- `personal/` stays local and gitignored.

## Definition of ready

Before starting:

- The user has chosen one item and approved the scope.
- The expected files are listed.
- The proof is known (which test/build will fail without the change).
- Any dependency or schema change is called out.

## Definition of done

- Focused test added or updated.
- Full backend suite passes; `ruff check .` clean.
- Frontend build / CLI tests pass if those areas changed.
- README/docs updated if behavior changed.
- Reported for review, then pushed only on explicit permission.
- `docs/HANDOVER.md` updated with the new state.

## Not a one-session task

Do not start these as a "quick" change:

- Replacing SQLAlchemy with another ORM.
- A full shadcn/Radix/Motion migration.
- Rewriting the routing model or retraining it.
- Moving the backend off Render or the frontend off Vercel.
- A schema-wide migration without a rollback plan.

Split them into the tasks above first.
