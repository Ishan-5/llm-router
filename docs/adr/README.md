# Architecture Decision Records

An ADR records **why** a design was chosen, what was rejected, and what it costs.
It is not a changelog and not a tutorial. If a future agent asks "why is this
like this?", the answer should be here.

## Index

| ADR | Status | Date | Decision | Code |
|---|---|---|---|---|
| [001](001-rate-limit-buckets.md) | accepted | 2026-10-27 | Split rate limits into a provider-call bucket and a larger read-only bucket, keyed per API key. | `backend/router/auth.py`, `backend/tests/test_auth.py` |
| [002](002-provider-failover.md) | accepted | 2026-10-27 | Degrade to a cheaper tier on provider failure instead of failing the request; Gemini as the independent last resort. | `backend/router/rate_limiter.py`, `backend/router/circuit_breaker.py`, `backend/router/load_balancer.py` |
| [003](003-cost-aware-tiers.md) | accepted | 2026-10-27 | Route on a continuous difficulty score with two movable cuts, and require prices to ascend cheap < mid < frontier. | `backend/src/predict_difficulty.py`, `backend/router/support_policy.py` |

The status is one of `proposed`, `accepted`, `superseded`, or `deprecated`.
Accepted ADRs are history: do not rewrite them. Add a new ADR that supersedes
the old one and update this index.

## When to write an ADR

Write one when a change is expensive to reverse or easy to misunderstand:

- A new external dependency or infrastructure component (Redis, a queue, a
  vector store).
- A schema or data-retention decision.
- A routing, pricing, budget, auth, or failover behavior change.
- A security or privacy trade-off.
- A deliberate rejection of an obvious approach.

Do **not** write one for a typo, a pure refactor, or a reversible UI tweak.

## Template

```markdown
# ADR NNN - Short title in plain language

- **Status:** proposed | accepted | superseded | deprecated
- **Date:** YYYY-MM-DD
- **Code:** `path/to/file.py`, `path/to/test.py`
- **Supersedes:** ADR NNN (optional)

## Context

What is true today, and why is it a problem? Include the failure mode, not just
the feature request. Numbers belong here only if they are measured and stable.

## Decision

What we will do. Be specific enough that an implementer can follow it without
guessing. Include the default values and the invariant, not just the mechanism.

## Consequences

What becomes easier, what becomes harder, what new failure mode appears, and
what follow-up work is now required. Be honest about the cost.

## Alternatives rejected

What else was considered, and why it lost. "It was more work" is not enough;
explain the trade-off.
```

## Rules

- One decision per ADR.
- Link the code and the test that enforce it.
- Do not put secrets, customer data, or unverified numbers in an ADR.
- If an ADR is superseded, change its status and link the replacement. Leave the
  original text intact.
- If the code and an accepted ADR disagree, the code is the current behavior.
  Open a new ADR (or a bug fix) rather than silently editing history.
