# Changelog

All notable changes to this project are documented here.

This repo ships multiple surfaces (backend, frontend, SDK, CLI). Package versions
are listed per surface. The repo does not use a single global semver yet.

## Unreleased

- Add tag-based GitHub Actions workflows for npm/PyPI publishing (`cli-v*`, `sdk-v*`).

## 2026-12-05 — Client parity + publish automation prep

### Python SDK `routewise` 0.6.0 (PyPI)
- Added `explain()`, `feedback()`, `label()`, `get_labeling_queue()`.
- Added reporting/ops methods: `get_savings_report()`, `get_spend_insights()`,
  `get_tag_analytics()`, `get_policy_analytics()`, `get_reliability()`,
  `get_compare()`, `get_calibrate()`, `simulate()`.
- Added provider health methods: `get_provider_health()`, `get_provider_timeline()`.
- Added CSV exports: `export_logs_csv()`, `export_chargeback_csv()`.
- Added `evaluate()` for no-key difficulty/policy scoring.
- `get_logs()` now supports dashboard filters (team, feature, tier, cache_hit,
  budget_capped, query).
- Added package metadata (`url`, `project_urls`, author, keywords).

### CLI `routewise` 0.3.0 (npm)
- Added commands: `explain`, `label`, `queue`, `savings`, `insights`, `tags`,
  `reliability`, `policy-analytics`, `simulate`, `health`, `timeline`, `export`.
- Added log filters and CSV export output (`--out`).
- Added `feedback --expected-tier`.
- Added package metadata (`repository`, `homepage`, `bugs`).

### Repo
- Full suite: 514 tests (435 pytest + 79 CLI node:test).

## 2026-06-13 — v0.5.0 (product milestone)

### Python SDK `routewise` 0.5.0
- Spend tags (`team`, `feature`) on routed requests.
- `get_teams()` and `get_budget()` helpers.
- Budget posture surfaced in responses.

### CLI `routewise` 0.2.0
- BYOM config, `doctor`, `whoami`, `evaluate`, spend tags, and richer routing metadata.

### Backend / product
- Budget downgrade (never hard-stop) with visibility in route reason/logs/dashboard.
- Team/feature spend attribution and chargeback CSV.
- Provider health timeline, failover visibility, explain endpoint, review queue.
- Semantic cache, web-search routing, OpenAI-compatible endpoint, MCP server.

## Notes

- PyPI: https://pypi.org/project/routewise/
- npm: https://www.npmjs.com/package/routewise
- Live app: https://llm-router-nine-eta.vercel.app/
- API: https://llm-router-d2b2.onrender.com
