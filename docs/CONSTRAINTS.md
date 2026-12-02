# Constraints

Hard rules for humans and AI agents. `AGENTS.md` is the workflow; this file is
the blacklist and the product invariants. If a request conflicts with this file,
stop and show the user the conflict before changing code.

## Never read, print, or commit

- `.env`, `.env.local`, `.env.production`
- `backend/.env`, `frontend/.env`
- Any value named `*_KEY`, `*_TOKEN`, `*_SECRET`, `*_PASSWORD`
- `DATABASE_URL`, `SUPABASE_SERVICE_KEY`, Supabase JWT/service keys
- `personal/` — local session dumps, resume, project PDF, interview prep, work
  tracker. It is gitignored and must stay that way.
- `venv/`, `node_modules/`, `frontend/dist`, `sdk/dist`, `__pycache__/`
- Model backups (`*.bak_*`), local SQLite databases, run artifacts such as
  `backend/ab_*`, coverage output, screenshots of secrets

If a command needs a secret, assume it is already in the environment. Never
`echo`, `cat`, `printenv`, or paste it into a chat, log, commit, test fixture,
screenshot, or error message. Do not open `backend/.env` to "check" a value.

## Never edit

- `LICENSE` — the license terms are out of scope.
- `.github/workflows/*` — CI is a contract. Ask before changing it.
- `package-lock.json` by hand — use npm and commit the resulting lockfile.
- `backend/models/*.joblib` or `backend/models/minilm/` by hand.
- Accepted ADRs in `docs/adr/00*.md` — add a new ADR that supersedes the old one
  instead of rewriting history.
- Measured numbers, the README badge, dataset arithmetic, or the
  `## 📊 Measured results` section without a new evaluation artifact and an
  explicit request.
- Unfamiliar files you did not create. Investigate first; they may be the user's
  work.

## README invariants

`README.md` is the public product contract and is guarded by
`backend/tests/test_product_metrics.py`.

- The test badge must equal the full suite: pytest collected + CLI `node:test`
  cases. The tech-stack table must break out the same total.
- Keep the `## 📊 Measured results` section.
- Keep the canonical **`50% cheaper`** claim. Do not weaken it or introduce a
  competing savings headline.
- Keep the documented dataset arithmetic exactly as shipped: 8,200 training
  labels, 8,783 gold rows, 783 held-out rows.
- Keep the measured model numbers exactly as shipped (MAE, Spearman, exact-tier,
  frontier recall). `README.md` and `docs/MODEL_CARD.md` are the source of truth.
- Never quote metrics from the superseded `support_final.joblib` run. Those
  artifacts must keep their **SUPERSEDED** banners.
- Keep the policy names `emma`, `lisa` and `kate` with their short descriptions:
  - **emma** — general-purpose difficulty model (default).
  - **lisa** — 3-tier support policy (cheap / mid / frontier).
  - **kate** — 2-tier support policy (cheap / frontier, no mid).
- The README is intentionally long. Do not "clean it up" by deleting sections.
- Do not touch `LICENSE`.

The README is not the only place numbers live. `frontend/src/productMetrics.js`
is the frontend's single source of truth for displayed prices, metrics, model
names, and counts. Do not hardcode those numbers in components.

## Product invariants

### Budgets degrade, never hard-stop

A key may have a daily cap and a monthly cap; a key may belong to a team with a
monthly cap. The tightest applicable cap wins. When a cap is exhausted:

- The request is **downgraded to the cheap tier**, not rejected with `429`.
- The cap must remain visible in **all four** places:
  1. `route_reason` (for example, "budget exceeded - team monthly ...").
  2. The response `budget` block.
  3. The `request_logs` row (`budget_capped`, `budget_scope`).
  4. The dashboard.
- Stream responses expose the same state in `x-routewise-budget-*` headers.

Do not replace this with a hard stop. A caller who is told *why* they got a
cheaper model can act; a caller who only sees a cheaper model cannot.

### Prices ascend

`cheap < mid < frontier` is an invariant, not a coincidence. A downgrade must
never cost more than the tier above it. Pricing changes require tests.

### Policies are named and stable

`emma` is the generic difficulty model. `lisa` is the 3-tier support policy.
`kate` is the 2-tier support policy. The OpenAI-compatible endpoint accepts all
three names directly. Raw REST uses `support_mode: "generic" | "2tier" |
"3tier"`. Do not rename, alias, or silently remap them.

### Free and side-effect-free paths stay free

`/route/explain` and `/route/policies` make no provider call, read/write no
cache, and write no request-log row. Previewing a route costs nothing.

### Cache safety

- Queries under 12 characters are never read from or written to the cache.
- Requests carrying conversation history bypass the cache unless
  `allow_context_cache` is set.
- Cache entries are scoped to the API key.
- A cached tier that exceeds the key's current ceiling must not be served.

### The router has no conversation memory

Nothing is stored server-side as a conversation. The caller sends the history it
wants scored. The scorer considers the last few turns when they are present and
keeps the higher of the standalone and contextual scores, so a follow-up can
escalate but never de-escalate.

### Failover is ordered

The normal chain steps toward cheaper tiers. Rate limits skip immediately;
transient errors get one retry. Gemini is the independent last-resort provider
when the whole chain fails. Do not change the order without an ADR and tests.

### Guardrails are best-effort

Injection and PII detection are regex-based. They catch known patterns, not
novel attacks. Do not describe them as a guarantee.

### Demo chaos is admin-only

`POST /demo/chaos` requires admin. `GET /demo/chaos` is public status. Do not
make activation public.

### Tags never fail a request

`X-RouteWise-Team` and `X-RouteWise-Feature` are optional. Values are normalized
to lowercase, hyphen-separated labels. A bad tag must not reject a request.

### BYOM keys are sensitive

Bring-your-own-model provider keys are encrypted at rest and only a hint is
returned to the client. Never log, return, or display the full key.

## Dependencies

No new runtime dependency without approval. The authoritative approved sets are:

- `requirements.txt` and `requirements-dev.txt` (backend)
- `frontend/package.json`
- `cli/package.json`
- `sdk/setup.py`

Do not add a UI kit, chart library, state library, ORM migration tool, or
framework because a gallery or blog post used it. Prefer the standard library and
what is already installed. If a component genuinely needs a new dependency:

1. Explain the runtime and bundle cost.
2. Confirm it works with React 18, Vite 5, Tailwind 4 and the existing tokens.
3. Lazy-load it where practical.
4. Add it to the correct manifest and lockfile.

The frontend is **not** a shadcn project. It has no `components.json`, no `@/`
alias, no `cn()` helper, and no Radix/Motion/lucide packages. Copy-paste
components must be adapted to the existing design tokens instead of triggering a
full shadcn migration.

## Git and data

- Never force-push `main` or rewrite published history.
- Commit and push only after the user explicitly says "push".
- Prefer 1–2 files per commit; never more than 3 unless the user approves.
- Do not commit generated data, local databases, run logs, screenshots, model
  backups, or personal material.
- Do not use `git add -A` when the working tree contains unrelated user changes.
  Stage intended paths explicitly.
- If `.git/index.lock` exists and no git process is running, remove it and retry.
- The GitHub ruleset bypass notice on push is expected; it is not a failure.
