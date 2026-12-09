<p align="center">
  <a href="https://llm-router-nine-eta.vercel.app/"><img src="https://img.shields.io/badge/🚀-Live_Demo-8A2BE2?style=for-the-badge&labelColor=111" /></a>
  <a href="https://pypi.org/project/routewise/"><img src="https://img.shields.io/badge/📦-PyPI_SDK-00ADD8?style=for-the-badge&labelColor=111" /></a>
  <a href="https://www.npmjs.com/package/routewise"><img src="https://img.shields.io/badge/🖥️-Terminal_CLI-22C55E?style=for-the-badge&labelColor=111" /></a>
  <a href="https://github.com/Ishan-5/llm-router"><img src="https://img.shields.io/badge/⭐-Star_on_GitHub-FFD700?style=for-the-badge&labelColor=111" /></a>
</p>

<h1 align="center">⚡ RouteWise ⚡</h1>

<h3 align="center"><b>Route every query to the cheapest model that answers it well.</b></h3>

<p align="center">
  RouteWise scores each request's <b>difficulty</b>, then sends it to the <b>cheapest model tier that handles it</b> —<br/>
  frontier-quality answers where the query is hard, small-model prices everywhere else.<br/>
  <b>Drop-in OpenAI-compatible · zero routing rules to write · ~50% cheaper</b> at our measured traffic mix.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Python-3.11-blue" />
  <img src="https://img.shields.io/badge/FastAPI-backend-teal" />
  <img src="https://img.shields.io/badge/React-frontend-61DAFB" />
  <img src="https://img.shields.io/badge/LightGBM-difficulty%20model-orange" />
  <img src="https://img.shields.io/badge/Docker-containerized-2496ED" />
  <img src="https://img.shields.io/badge/Node.js-20%2B-339933" />
  <img src="https://img.shields.io/badge/license-Proprietary-red" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/tests-514%20passing-brightgreen" />
  <img src="https://img.shields.io/pypi/v/routewise" />
  <img src="https://img.shields.io/npm/v/routewise" />
  <img src="https://img.shields.io/github/actions/workflow/status/Ishan-5/llm-router/ci.yml" />
  <a href="https://llm-router-d2b2.onrender.com/health"><img src="https://img.shields.io/website?url=https%3A%2F%2Fllm-router-d2b2.onrender.com%2Fhealth&label=backend&color=green" /></a>
</p>

<p align="center">
  <a href="#-quick-start"><b>Quick start</b></a> &nbsp;·&nbsp;
  <a href="#-why-routewise">Why RouteWise</a> &nbsp;·&nbsp;
  <a href="#-meet-emma-lisa--kate--three-routing-policies">Policies</a> &nbsp;·&nbsp;
  <a href="#-the-cost-math">Cost math</a> &nbsp;·&nbsp;
  <a href="#-model-accuracy">Accuracy</a> &nbsp;·&nbsp;
  <a href="#-sdk">SDK</a> &nbsp;·&nbsp;
  <a href="#-terminal-cli">CLI</a> &nbsp;·&nbsp;
  <a href="#-running-it-locally">Self-host</a>
</p>

<div align="center">

| 💸 Cost vs frontier | 🎯 Tier accuracy | ⚡ Scoring latency | 🧠 Gold labels | 🔌 Providers | 🧭 Policies |
|:---:|:---:|:---:|:---:|:---:|:---:|
| **~50% lower**<br/><sub>at our measured traffic mix</sub> | **77.5%**<br/><sub>exact tier, held-out Claude-gold</sub> | **&lt;20 ms**<br/><sub>local, no API call</sub> | **8,200**<br/><sub>Claude-verified</sub> | **10**<br/><sub>109 models, failover</sub> | **3**<br/><sub>emma · lisa · kate</sub> |

</div>

<p align="center">
  <sub><b>Works with</b> &nbsp; Groq · OpenRouter · OpenAI · Anthropic · Gemini · DeepSeek · Mistral · Perplexity · xAI · Ollama &nbsp;·&nbsp; or bring your own model ID</sub>
</p>

<img src="./screenshots/routewise-hero.svg" alt="Animated: a query is scored on a live 0-10 difficulty gauge, then a packet flies across to the Frontier tier" />

> [!TIP]
> This banner is **live** — watch the gauge needle sweep, the packet fly, and the frontier
> node pulse. Repo READMEs support animated SVGs like this; see `screenshots/routewise-hero.svg`.

---

## 📚 Table of contents

**Get started**
- [Quick start](#-quick-start) — first query in ~30 seconds
- [Why RouteWise?](#-why-routewise) — the problem, and how it differs from a gateway
- [Features](#-features) — everything on one screen
- [Savings calculator and bill import](#-savings-calculator-and-bill-import) — project from volume or your current bill

**How it works**
- [Meet emma, lisa & kate](#-meet-emma-lisa--kate--three-routing-policies) — three routing policies
- [How it works](#-how-it-works) — guard → score → route → respond
- [Architecture](#-architecture) — the request pipeline
- [Model tiers & prices](#-model-tiers)
- [The cost math](#-the-cost-math) — where the ~50% comes from

**Evidence**
- [Measured results](#-measured-results) — real traffic, plus the cheap-tier A/B
- [Model accuracy](#-model-accuracy) — v15 → v20 head-to-head

**Integrate & operate**
- [Bring your own model (BYOM)](#-bring-your-own-model-byom)
- [SDK](#-sdk) · [Terminal CLI](#-terminal-cli) · [MCP gateway](#-mcp-gateway)
- [Observability](#-observability) · [Dashboard and operations](#dashboard-and-operations) · [Spend tags](#spend-tags-by-team-or-feature) · [Teams and budgets](#teams-and-monthly-budgets)
- [Security](#-security) · [Alerting](#-alerting)
- [Running it locally](#-running-it-locally) · [Docker](#-running-it-with-docker)

**Go deeper**
- [Engineering decisions](#-engineering-decisions) · [Known limitations](#-known-limitations)
- [FAQ](#-faq) · [Project structure](#-project-structure) · [Roadmap](#-roadmap)

---

## 🚀 Quick start

Route your first query in about 30 seconds — no config, no account required.

**Install** &nbsp; <kbd>npm install -g routewise</kbd> &nbsp;·&nbsp; <kbd>pip install routewise</kbd>

**Ask**

```bash
routewise login                 # create your key — masked paste, never touches shell history
routewise ask "What is the capital of France?"
```
```text
Paris
[cheap score=3.11 $0.00008 · 812ms]    # routing metadata on stderr, answer clean on stdout
```

One call and the query is **scored, routed, cached, logged, and billed** — automatically.
The same pipeline is a **CLI**, a **Python SDK**, a **REST API**, and a **drop-in
OpenAI-compatible endpoint**:

| Surface | Your first call |
|---|---|
| 🖥️ **CLI** | `routewise ask "design a rate limiter" --tier frontier` |
| 🐍 **Python SDK** | `client.ask("design a rate limiter")` |
| 🌐 **REST** | `POST /route` → `{ "query": "design a rate limiter" }` |
| 🧩 **OpenAI-compatible** | repoint any OpenAI client at `POST /v1/chat/completions` |

```python
from routewise import RouteWiseClient

client = RouteWiseClient(api_key="rw_your_key")

# One call: scored, routed, cached, logged, billed — automatically.
result = client.ask("What is the capital of France?")
print(result["response"])     # the LLM answer
print(result["routed_to"])    # which tier handled it
print(result["cost_usd"])     # what it cost
```

Already have OpenAI code? Change one line and keep your client:

```python
from openai import OpenAI

client = OpenAI(
    base_url="https://llm-router-d2b2.onrender.com/v1",   # ← point at RouteWise
    api_key="rw_your_key",
)

client.chat.completions.create(
    model="emma",                                          # emma · lisa · kate
    messages=[{"role": "user", "content": "hi"}],
)
```

> [!TIP]
> No config needed. RouteWise scores the difficulty of every query, picks the cheapest tier
> that can answer it, caches near-duplicates, and fails over across providers — out of the box.

**Where to go next**

| I want to… | Read |
|---|---|
| Browse every integration surface, searchable, with copy-paste snippets | **[/guide](frontend/src/components/GuidePage.jsx)** in the app |
| See what my **current bill** would cost with routing | [Savings calculator and bill import](#-savings-calculator-and-bill-import) — `/bill`, or the final step of `/get-started` |
| Put RouteWise behind a **customer support chatbot** | [`customer-support/README.md`](customer-support/README.md) |
| Roll it out to a **team** — keys, budgets, alerts, one threshold | [Teams and budgets](#teams-and-monthly-budgets) + [Known limitations](#-known-limitations) |
| Understand the full request pipeline and scoring math | [How it works](#-how-it-works) |

> [!WARNING]
> **RouteWise is stateless.** It keeps no conversation memory — you own the transcript.
> If you're wiring it into a chatbot, read
> [Building a chatbot? Read this first](#-building-a-chatbot-read-this-first) before you ship.

---

## ✨ Why RouteWise?

Sending every query — `"hi"`, a summarization job, a system-design question — to the same
frontier-class model wastes money at scale. **Most queries don't need it.**

RouteWise sits between you and the LLM providers. It scores how hard each request actually is,
picks the cheapest tier that can handle it, and degrades gracefully when providers fail. You
get frontier-class quality where it matters — and **8B-model prices everywhere else**.

> [!TIP]
> **Three things you don't get from a plain model call:**
> - 🎯 **Routing on predicted difficulty** — you don't pick the model. The router scores the
>   query and sends it to the cheapest tier that handles it well.
> - 🧭 **Three routing personalities** — `emma` (general), `lisa` (support, 3-tier) and `kate`
>   (support, max-care, 2-tier) — switchable **per request**.
> - 🔌 **Bring your own model** — point any tier at any provider or custom model ID, repriced at
>   the model's real rate.

### RouteWise vs. calling providers directly

| | ❌ Calling a provider directly | ⚡ RouteWise |
|---|---|---|
| Difficulty-based routing | Always the same model | **Auto — cheap/mid/frontier by score** |
| Support-style queries | Fit one general classifier to tickets | **emma · lisa · kate — a policy scored and tuned per product** |
| Provider outage | Manual switching | **Auto failover + Gemini last resort** |
| Repeat queries | Billed every time | **Semantic cache → $0.00** |
| Prompt injection / PII | Your problem | **Screened before anything runs** |
| Cost tracking | Spreadsheets | **Per-request logs + dashboards + alerts** |
| Bring your own models | n/a | **Per-request `byom_config`** |
| Web search for time-sensitive queries | Manual | **Automatic Tavily routing** |
| OpenAI-compatible API | Native | **Drop-in `/v1/chat/completions`** |
| Terminal-first access | Write your own client | **`routewise` CLI, zero deps, from npm** |

### RouteWise vs. a plain LLM gateway

A gateway (LiteLLM, Portkey and friends) is a great front door for **which provider to call** —
one OpenAI-shaped API over many vendors, with keys, retries and observability. RouteWise answers
a different question: **how hard is this request, and what's the cheapest tier that answers it
well?** The two compose.

| | 🔀 Plain LLM gateway | ⚡ RouteWise |
|---|---|---|
| **Routing basis** | You pick the model, or a static rule does | An ML model scores the query 0–10 and picks the tier |
| **Per-domain tuning** | One config for all traffic | `emma` · `lisa` · `kate` — a model and cuts tuned per product |
| **Cost control** | Pass-through + budgets | Cheapest capable tier + semantic cache + savings analytics |
| **What you configure** | Provider keys and model names | Nothing — it routes out of the box; BYOM when you want control |

> [!IMPORTANT]
> The average paid query costs **$0.000306** with RouteWise vs **$0.000600** if you send
> everything to the frontier model — **~50% cheaper**, before cache hits (which are free)
> are even counted. Both figures are for ~1,000 input + ~300 output tokens on our measured
> traffic mix; see [the cost math](#-the-cost-math).

### What you'd route with it

| If you're building… | Reach for | Because |
|---|---|---|
| A **customer-support bot** | `lisa` or `kate` | Support-tuned scoring — 80.4% / 86.0% frontier recall on the tickets that matter |
| A **coding assistant or agent** | `emma` | General difficulty routing, cheap by default, OpenAI drop-in |
| A **high-volume app** | Cache + cheap tier | ~50% cheaper at our measured mix, and cached answers cost **$0** |
| A **multi-provider stack** | BYOM + failover | Any tier → any provider, and outages step down automatically |

---

## ✨ Features

| | | |
|---|---|---|
| 🎯 **Difficulty scoring** | 🧠 **Claude-gold trained** | 💰 **Real cost savings** |
| LightGBM ensemble scores every query 0–10 in <20 ms — locally, no API call just to decide routing | Trained on 8,200 Claude-verified labels (8,783-row gold dataset) · 77.5% exact-tier accuracy | ~50% cheaper than frontier-only at our measured traffic mix; cached answers cost **$0.00** |
| 🛡️ **Guardrails first** | 🔄 **Cross-provider failover** | ⚖️ **Multi-key load balancing** |
| Prompt-injection detection + PII sanitization before anything else runs | frontier → mid → cheap → **Gemini last resort** — an outage never 503s you | Round-robin across keys per tier, per-key 429 cooldown |
| 🔌 **Bring your own model** | 🔍 **Live web search** | ⚡ **Semantic cache** |
| Any tier → any provider, incl. custom model IDs | Time-sensitive queries ("today", "latest"…) → live Tavily results | 0.95-cosine near-duplicate detection → instant, free repeats |
| 🎚️ **Sensitivity slider** | 🤖 **MCP gateway** | 🔔 **Webhook alerts** |
| Economy → Balanced → Quality moves both tier boundaries live | Agents call the full routing pipeline as a tool — no HTTP round-trip | Cost / error-rate / latency thresholds → SSRF-safe webhooks |
| 📊 **Live dashboard** | 👍 **Feedback loop** | 🧪 **OpenAI-compatible** |
| Real-time tier diagram, cost, latency, tier distribution | Thumbs up/down on every answer feeds active learning | Drop-in `/v1/chat/completions` endpoint |
| 🖥️ **Terminal-first** | ⚕️ **`routewise doctor`** | 📈 **Usage on demand** |
| `npm i -g routewise` → ask, stream, and chat right in your shell, zero runtime deps | One command walks config, backend, providers, and a live ask | `stats`, `logs`, `analytics` — no browser needed |
| 🎯 **Live route preview** | 🎨 **Readable answers** | ⏹️ **Stop mid-stream** |
| The composer shows the tier, model and real price/M the router would pick as you type — via `/route/explain`, **no model call** | Markdown answers with syntax-highlighted code, per-block copy, and tables that scroll instead of overflowing | Cancel a long generation from the composer; the partial answer stays on screen |
| 🧾 **Estimate from your bill** | 🩺 **Provider health** | 🧪 **Policy replay** |
| Paste your current monthly LLM bill and see projected routed spend and savings — no request counts required; the result pre-fills the full calculator | Live circuit state and key-pool health, plus a timeline that merges circuit transitions with real failovers | Replay logged traffic or pasted prompts through another policy before you switch — no LLM calls |
| 🏷️ **Tag cost explorer** | 📤 **Shareable savings report** | 🖊️ **Labeling queue** |
| Every feature and team tag ranked by spend, with tier mix and cache context beside the money | A one-page savings snapshot with print-to-PDF for finance or a customer | Human tier corrections stored next to the router's choice — agreement is a real quality metric |
| 🔎 **Spend insights** | 📦 **Chargeback CSV** | 📜 **Alert history** |
| Current window vs the previous one, with the drivers behind the change and ranked recommendations | Per-team, per-tag, per-key 30-day export for finance and chargeback | Every fire and test delivery with its outcome, newest first |

---

## 🧭 Meet emma, lisa & kate — three routing policies

A router that scores *every* query with one general-difficulty model is a good start. But a
support ticket is not "general chat" — a hard refund dispute and a hard coding question are
different kinds of hard. So RouteWise ships **three routing policies** — `emma`'s
general-difficulty model, plus **one** support-trained model exposed as two threshold policies
(`lisa` and `kate`) — and you switch between them **per request** across every
surface — REST, OpenAI-compatible, SDK, CLI, and the dashboard picker.

| | 🍋 **emma** · general-purpose | 💠 **lisa** · support · balanced | 🛡️ **kate** · support · max care |
|---|---|---|---|
| **Best for** | General chat, dev tools, agents | Customer support, default | Support where a miss is expensive |
| **Trained on** | 8,200 Claude-gold queries | 17,600 labeled support tickets | 17,600 labeled support tickets |
| **Difficulty model** | General | Support-scored (shared) | Support-scored (shared) |
| **Tier ladder** | cheap · mid · frontier | cheap · mid · frontier | cheap · frontier (no mid) |
| **Cutoffs** | ≤4.5 / ≥6.0 — slider-movable | ≤2.0 / ≥4.5 — fixed | ≤4.0 — fixed, single cut |
| **Frontier recall** | 58% | **80.4%** | **86.0%** |
| **Escapes** | 110 / 261 gold | 19.6% | **14.0%** |
| **Expected traffic** | ~44 / 26 / 19 | 46 / 24 / 29 | 66 / 0 / 34 |

> [!IMPORTANT]
> Scoring support queries with a model tuned on support queries is the difference between
> **58% and 86% frontier recall** on the queries that matter. And **kate** shows the real
> trade-off: drop the mid band and the ~14% of tickets that need a frontier model *get one —
> every time* — instead of 4 in 10 slipping through on generic scoring. Same embedder, same
> regressor, no extra LLM call — only the cuts change.

```python
# one router, three policies — switch per request
client.ask("What is the capital of France?")       # emma — generic routing (default)
client.ask("I want a refund", model="lisa")        # 3-tier support policy
client.ask("I was charged twice", model="kate")    # 2-tier support policy (no mid)

client.get_models()    # list all three: tiers, cutoffs, honest eval numbers
```

```bash
routewise ask "I want a refund" --model lisa   # CLI takes the same names
routewise models                               # or browse the policies
```

The OpenAI-compatible `/v1/chat/completions` endpoint accepts the names directly as
`model` (`"emma"`, `"lisa"`, `"kate"`) and routes to the right support policy automatically.
Raw REST bodies use `"support_mode": "generic" | "2tier" | "3tier"` for the exact policy id
(`2tier` = kate, `3tier` = lisa). The live demo's home screen is a picker — **Emma / Lisa /
Kate** — each with its own tier diagram, cutoff tick marks, and example prompts.

### The numbers behind lisa & kate

Both policies reuse the MiniLM embedder already resident in memory, so a support-scored
request costs **no extra embedding pass and no extra LLM call** — only the score's mapping
to a tier changes. Same 392-feature LightGBM regressor (3× L1, seeds 18/19/20, 17,600
tickets, 4 support domains), different cuts (honest eval on the shipped `.joblib`
artifacts, exposed live via `routewise models` / `GET /route/policies`):

| Policy | MAE | Spearman | Cheap recall | Mid recall | Frontier recall | Traffic share |
|---|---|---|---|---|---|---|
| **lisa · 3-tier** (≤2.0 / ≥4.5) | 0.822 | 0.786 | 79.9% | 70.9% | **80.4%** | 46 / 24 / 29 |
| **kate · 2-tier** (single cut ≤4.0) | — | — | — | — | **86.0%** | 66 / 0 / 34 |

---

## 🔄 How it works

| Step | What happens |
|---|---|
| **1 · Guard** 🛡️ | Every query is checked for **prompt-injection patterns** and **PII** before anything else. Flagged injections → `400` rejected. PII scrubbed before logging. |
| **2 · Search or Score** 🔎 | Time-sensitive queries (regex-detected: "today," "latest," "current,"…) → **live web search**. Everything else → difficulty score from a **LightGBM ensemble** (8,200 Claude-gold labels, <20 ms, no API call). |
| **3 · Route** 🎯 | Score maps to `cheap` / `mid` / `frontier` via two dynamic thresholds. A user slider moves **both** boundaries — economy sends more to cheap, quality sends more to frontier. |
| **4 · Respond** 💬 | **Semantic cache** catches near-duplicates first. If the assigned tier fails or rate-limits → step down automatically. Entire chain down → **Gemini answers as last resort**. |

### Threshold slider

| Mode | Cheap ceiling | Frontier floor | Behavior |
|---|---|---|---|
| 🪙 Economy | ≤ 5.25 | ≥ 6.75 | Max cheap, min frontier spend |
| ⚖️ Balanced | ≤ 4.5 | ≥ 6.0 | Default |
| 💎 Quality | ≤ 3.75 | ≥ 5.25 | Max frontier quality |

This slider tunes **emma** (generic routing). **lisa** and **kate** ship fixed,
support-tuned cuts (≤ 2.0 / ≥ 4.5 and ≤ 4.0) — see [the policies section](#-meet-emma-lisa--kate--three-routing-policies).

### 🔍 Explain any routing decision

`POST /route/explain` returns the decision `/route` would make, spelled out — and
**makes no model call**, so asking *why* costs nothing:

```json
{ "query": "Write a regex to validate email addresses and explain each part" }
```

```json
{
  "difficulty_score": 4.9,
  "tier": "mid",
  "predicted_tier": "mid",
  "summary": "4.90/10 — between the cheap ceiling (4.50) and the frontier floor (6.00), so the mid tier answers it.",
  "boundary": { "decided_by": "cheap_ceil", "value": 4.5, "distance": 0.4, "side": "above" },
  "slider": {
    "economy":  { "tier": "cheap" },
    "balanced": { "tier": "mid" },
    "quality":  { "tier": "frontier" }
  }
}
```

It answers the four questions a user actually has: **where** it landed (`tier`),
**why** (`summary` and which `boundary` cut decided it), **how close** the call
was (`boundary.distance`), and **what would change it** (`slider` for each
sensitivity preset, plus a `tiers` list giving every tier's real
per-million-token price relative to the chosen one). Overrides are reported
alongside the model's own choice. No provider call, no cache read or write, no
request-log row — `/route` itself is unchanged.

The dashboard puts that same decision under the composer: as you type, a thin
line reads **would route to `mid` — the model, its real price/M in, score 4.9**.
It is debounced and uses the same policy and cuts as `/route`, so it always
describes the request that would really be sent — and, like `/route/explain`
itself, it **makes no model call**. Previewing a route costs nothing.

### 🧠 Building a chatbot? Read this first

RouteWise keeps **no conversation memory**. It stores no sessions and never reads
your history back — it scores the newest message to choose a model, then
forwards whatever `messages` array you handed it.

That makes the integration trivial and the footgun specific: if you send only the
latest turn, the router is judging *"now draw it in python"* with no idea what
*"it"* refers to, and it will send a hard question to the cheap model.

| what you send | scored alone | scored with context | routed |
|---|---|---|---|
| `"now draw it in python"` | 1.61 | 6.86 | cheap → **frontier** |

RouteWise scores the last 4 turns as context too and keeps whichever score is
higher, so a follow-up can only ever escalate — but it can only do that **if you
send the history**.

```python
# wrong — no context reaches the scorer
client.chat.completions.create(model="kate", messages=[{"role": "user", "content": "now draw it in python"}])

# right
client.chat.completions.create(model="kate", messages=[*history, {"role": "user", "content": "now draw it in python"}])
```

The semantic cache is safe on its own now: it refuses queries under 12 characters
(where `yes` / `ok` / `do it` collide across conversations) and any request carrying
conversation history skips the cache entirely. Pass `allow_context_cache: true` if you
want it to match on the full transcript instead.

Full recipe, the `kate`-vs-`lisa` decision, and the per-turn REST pattern:
**[`customer-support/README.md`](customer-support/README.md)**.

<img src="./screenshots/tier-slider.svg" alt="Animated: the cheap and frontier boundary knobs slide together between economy, balanced, and quality" />

---

## 🏗️ Architecture

```mermaid
flowchart LR
    Q[Query] --> G{Injection/PII check}
    G -->|blocked| X[400 rejected]
    G -->|ok| W{Time-sensitive?}
    W -->|yes| WS[Web search]
    W -->|no| C{Cache hit?}
    C -->|Yes| R[Return cached response]
    C -->|No| D[Difficulty classifier]
    D --> T{Route by score}
    T -->|score <= cheap_ceil| Cheap[Cheap tier]
    T -->|cheap_ceil < score < frontier_floor| Mid[Mid tier]
    T -->|score >= frontier_floor| Frontier[Frontier tier]
    Frontier -.fail.-> Mid
    Frontier -.fail.-> Cheap
    Mid -.fail.-> Cheap
    Cheap -.all fail.-> Gemini[Gemini: last resort]
    Mid -.all fail.-> Gemini
    Frontier -.all fail.-> Gemini
    Cheap --> S[Store + log]
    Mid --> S
    Frontier --> S
    Gemini --> S
    WS --> S
    S --> Out[Response]
```

Thresholds are dynamic — `cheap_ceil` and `frontier_floor` shift with the sensitivity slider
and are returned in every `/route` response so the frontend diagram can show live tick marks.

![End-to-end routing flow](./screenshots/flow_diagram.jpeg)

---

## 🧰 Tech stack

| Layer | Tools |
|---|---|
| 🧠 Difficulty model | LightGBM · sentence-transformers (MiniLM-L6-v2) |
| ⚙️ Backend | FastAPI · SQLAlchemy · Supabase Postgres · MCP gateway |
| 🔌 Providers | Groq · OpenRouter · Gemini · Ollama · Tavily · Anthropic · OpenAI · DeepSeek · Mistral · Perplexity · xAI |
| ⚖️ Load balancing | Round-robin across multiple keys per tier · per-key 429 cooldown |
| 🎨 Frontend | React · Vite · Tailwind · Recharts · react-markdown + rehype-highlight |
| 🚢 Deployment | Docker · Render (backend) · Vercel (frontend) · PyPI (SDK) |
| ✅ Testing | pytest (435 tests) · node:test (79 CLI tests) · 514 total · GitHub Actions CI |

---

## 🎛️ Model tiers

| Tier | Model | $ / 1M input | $ / 1M output | $/req @ 500+500 | Backend |
|---|---|---|---|---|---|
| 🪙 Cheap | `openai/gpt-oss-20b` | $0.075 | $0.30 | $0.000188 | Groq · tries local Ollama first when enabled |
| ⚖️ Mid | `openai/gpt-oss-120b` | $0.15 | $0.60 | $0.000375 | Groq |
| 💎 Frontier | OpenRouter `deepseek/deepseek-chat` | $0.27 | $1.10 | $0.000685 | OpenRouter |
| 🔎 Web | live search results | — | — | — | Tavily (time-sensitive only) |

Prices must ascend cheap < mid < frontier. They previously did not: `deepseek-chat` sat in
**cheap** at $0.28/$1.10 while `gpt-oss-120b` sat in **frontier** at $0.15/$0.60, so every
downroute to cheap spent 1.84x *more* than calling frontier and the savings claims inverted.
`deepseek-chat` is the most expensive of the three, so it now sits on the top rung.

**Last-resort fallback:** `gemini-3.6-flash` via Google — a genuinely independent provider, not
just another Groq tier.

---

## 💰 The cost math

~1,000 input + ~300 output tokens per query, on our own measured traffic mix
(44% cheap / 26% mid / 19% frontier / 9% web / 2% failed). Normalised over the
tiers that actually cost money, that is 49% cheap / 29% mid / 21% frontier:

| | Frontier-only baseline | RouteWise routed |
|---|---|---|
| Cheap share (~49%) | — | `gpt-oss-20b` @ $0.075/$0.30 → **$0.000165** |
| Mid share (~29%) | — | `gpt-oss-120b` @ $0.15/$0.60 → **$0.000330** |
| Frontier share (~21%) | `deepseek-chat` @ $0.27/$1.10 → **$0.000600** | `deepseek-chat` @ $0.27/$1.10 → **$0.000600** |
| **1,000 paid requests** | **$0.600** | **$0.306** |

> [!NOTE]
> **≈ 50% cheaper** than sending everything to the frontier model, on the tier mix
> above. That 50% is the number every page in this repo quotes.
>
> It is **not a constant** — savings are a function of how much of your traffic
> is genuinely hard. Roughly: 65% if 10% of queries are hard, 59% at 19%, 51%
> at 30%, 36% at 50%. The [savings calculator](/calculator) sets all three
> variables — or [start from your bill](/bill) — and the dashboard shows each
> account its own figure from real logged traffic.
>
> Semantic-cache hits add further savings — cached answers cost **$0** in tokens.

---

## 🧾 Savings calculator and bill import

Two ways to answer "what would this save **me**?", both backed by the projection
endpoints and both explicitly labelled `is_estimate`:

- **`/calculator` — start from volume.** Set requests/day and average input/output
  tokens, then either paste up to 50 real prompts (scored by the same classifier the
  router uses) or state your own cheap/mid/frontier split. Economy, Balanced and
  Quality move the same tier boundaries as the live router.
- **`/bill` — start from your bill.** Paste your current monthly LLM spend; requests
  per month is optional and is estimated from the bill when blank. Pick the
  provider/model you use today, a workload profile (`simple`, `mixed`, `complex`) or
  an explicit mix, and the router scales your actual bill by its cost ratio. The
  result is anchored to money you already recognise, with every assumption printed
  next to it.

The bill result carries volume, token shape, baseline model and tier mix into the
full calculator, so you can keep adjusting the same projection. The onboarding
wizard's final step uses the same component, and **Skip for now** is always available.

```bash
# From a bill (the "paste your bill" path)
curl -X POST https://your-backend/project/bill \
  -H "Content-Type: application/json" \
  -d '{"monthly_bill_usd": 1200, "workload": "mixed"}'

# From volume and a stated tier mix
curl -X POST https://your-backend/project \
  -H "Content-Type: application/json" \
  -d '{"requests_per_month": 30000, "input_tokens": 800, "output_tokens": 400,
       "tier_mix": {"cheap": 0.5, "mid": 0.3, "frontier": 0.2}}'
```

Neither endpoint reads `request_logs`, so a projection can never inherit the public
dashboard's traffic. Only real routed traffic turns an estimate into a measurement.

---

## 📊 Measured results

Point-in-time snapshot from the running deployment (`GET /stats`), taken while the
public demo was being exercised:

| Metric | Value |
|---|---|
| Tier split | 44% cheap · 26% mid · 19% frontier · 9% web · 2% failed |
| Semantic cache hit rate | 34% |

> [!NOTE]
> These are the numbers the savings figure is derived from, and they are a **snapshot,
> not a live reading**. The request count behind them grows with demo traffic and we do
> not restate it here, because a hardcoded count reads as "current" long after it stops
> being true. Call `GET /stats` for current figures; the tier split and cache hit rate
> above are the last measured values we can stand behind.

The tier distribution shows the router doing what it's built for — the majority of queries
are easy enough for the cheap model, and only the genuinely hard ones reach the frontier
tier.

### Does the cheap tier actually hold up?

The savings figure above is only worth anything if the cheap model is genuinely good
enough for the traffic we send it. We tested that directly with a blind pairwise A/B
(`backend/scripts/quality_ab_test.py`, `--bands easy`):

| | cheap | frontier | tie |
|---|---|---|---|
| Strict wins | 13 (23.2%) | 14 (25.0%) | — |
| Ties | — | — | 29 (51.8%) |

- **Cheap matched or beat frontier on 75.0%** of easy queries (n=56, 95% CI 62.3–84.5%).
- Strict win rates are statistically indistinguishable: 23.2% vs 25.0% (95% CI 14.1–35.8%).
- Measured cost ratio **2.1x**, lower than the 3.6x illustration because real query token
  profiles are not 1,000/300.
- The judge (`openai/gpt-oss-120b`) never saw which model produced which answer, and
  presentation order was randomised per query.

**What this does and does not claim.** It supports sending easy work to the cheap tier.
It is *not* a parity guarantee — frontier still wins about one pair in four, so the
~50% saving is a routing decision, not a free lunch. No mid/hard numbers are published
here because they have not been measured to this standard.

> [!WARNING]
> The first version of this test reported **100% ties across 190 pairs**. It was
> measuring nothing: the judge was given an 8-token completion budget, `gpt-oss-120b`
> is a reasoning model, every call returned `finish_reason="length"` with empty
> content, and unparseable output was silently recorded as `"TIE"`. Two further bugs
> were found in the same pass — a 40-character minimum that discarded correct short
> answers, and 104 gold queries whose referenced passage is absent from the dataset.
> `tests/test_quality_ab_test.py` now fails if any of those regressions return.

On this mix, a request that actually calls a model costs **$0.000306** on average against
**$0.000600** for sending all of it to the frontier — the ~50% in
[the cost math](#-the-cost-math). Fold in the 34% cache hit rate, where the answer cost
$0, and the average across *all* traffic drops to **$0.000202**.

> [!NOTE]
> Those two numbers answer different questions and are not interchangeable:
> $0.000306 is the price of a request the router decided to serve, while $0.000202 is
> what the average request actually cost once free cache hits are counted.

---

## 🎯 Model accuracy

Head-to-head on the **same 783 held-out Claude-gold rows** (queries neither model ever trained
on), each model at its balanced slider thresholds:

| Metric | v15 (previous) | 🚀 v20 (deployed) |
|---|---|---|
| MAE | 1.069 | **1.018** |
| Spearman rank correlation | 0.850 | **0.861** |
| Exact-tier accuracy | 70.6% | **77.5%** |
| Cheap recall | 88% | **94%** |
| Mid recall | 68% | 40% |
| Frontier recall | 41% | **58%** |
| Under-routed frontier queries (of 261 gold) | 154 | **110** |
| Gold training labels | 1,703 | **8,200** |
| Balanced thresholds | 4.0 / 6.0 | 4.5 / 6.0 |
| Per-call scoring latency | ~12 ms | ~16.5 ms |

The 5× jump in Claude-verified training labels (1,703 → 8,200) bought a deliberate shift — the
model is now more decisive at both boundaries. It catches far more under-routed hard queries
(frontier recall 41% → 58%, under-routed cut from 154 → 110 — the failure mode that actually
costs money when a hard query lands on the cheap model) and sends easy queries to the cheap
tier more reliably (cheap recall 88% → 94%). The tradeoff is a thinner mid band (mid recall 68%
→ 40%): a gold-mid query is now more likely to be pushed up to frontier or down to cheap than
called mid. Overall exact-tier accuracy still improves 70.6% → 77.5%.

Full model card — training data, thresholds, the CI regression gate and limitations:
[`docs/MODEL_CARD.md`](docs/MODEL_CARD.md).

---

## 🔌 Bring your own model (BYOM)

Not locked into the defaults. Every tier can be pointed at **any provider or model you already
pay for** — including custom model IDs no catalog could anticipate.

- **Per request** — works for any caller, even plain curl. Pass `byom_config` (provider + model
  per tier) and `user_api_keys` in the `/route` body. The SDK does this automatically:

```python
client.configure(
    cheap={"provider": "openrouter", "model_id": "deepseek/deepseek-v4-flash", "api_key": "sk-or-v1-..."},
    frontier={"provider": "openai", "model_id": "gpt-4o", "api_key": "sk-..."},
)
result = client.ask("Design a distributed rate limiter")  # keys attached automatically
```

- **Saved config** — signed-in users persist it once with `POST /config`. **Keys are never
  stored**, only provider/model selections.

- **Costed at the model's real rate** — an overridden tier is repriced against the model you
  actually selected, matched on provider *and* model in the `model_pricing` table, so cost and
  savings are never computed with the tier default's rates. For a model outside the catalog,
  include its rates in the same block:

```json
"byom_config": {
  "cheap": {
    "provider": "openai", "model_id": "my-fine-tune",
    "price_per_m_input": 1.5, "price_per_m_output": 6.0
  }
}
```

### Supported providers

| Provider | In the box |
|---|---|
| **Groq** · **OpenAI** · **Anthropic** | ✅ ✅ ✅ |
| **OpenRouter** · **Gemini** · **DeepSeek** | ✅ ✅ ✅ |
| **Mistral** · **Perplexity** · **xAI** | ✅ ✅ ✅ |
| **Ollama** | ✅ |
| **Custom model IDs** | ✅ |

The dashboard populates its tier dropdowns directly from `/providers`.

---

## 🔒 Security

- 🛡️ **Prompt-injection detection** — checked against known patterns before classification;
  matches are rejected with a 400, not silently routed.
- 🔏 **PII sanitization** — detected PII is scrubbed before a query is written to logs.
- 🔑 **API keys are never stored** — BYOM stores provider/model *selections* only; user keys
  are used per-request and never persisted.
- 🚦 **Per-key auth, rate limiting, and budget caps** on `/route` and `/logs`, with logs
  filtered to the calling key only.
- 🌐 **SSRF-safe webhook validation** — must be `https://`, non-localhost, non-private-IP
  (blocks 10.x, 172.16.x, 192.168.x, 169.254.x, loopback, link-local).
- 🔒 **CORS restricted** to the deployed frontend origin and localhost — not wildcard.
- 🛡️ **Hardened responses** — baseline security headers on every API response (and the
  dashboard), a non-root container with a healthcheck, and a `render.yaml` blueprint
  that keeps every secret out of git. See [Deployment hardening](#-deployment-hardening).
- 📬 **Found a vulnerability?** Report it privately — see [`SECURITY.md`](SECURITY.md);
  please don't open a public issue.

---

## 📈 Observability

Every request is counted and timed; routing decisions, cache outcomes and the
deployed model are all exposed as Prometheus series.

| Endpoint | Purpose |
|---|---|
| `GET /health/live` | Liveness — the process is up (no dependency checks) |
| `GET /health/ready` | Readiness — verifies the database answers, `503` if not |
| `GET /metrics` | JSON rollup the dashboard reads (unchanged) |
| `GET /metrics/prometheus` | Prometheus text exposition |

Series include `routewise_requests_total`, `routewise_request_duration_seconds`,
`routewise_routing_decision_seconds`, `routewise_tier_decisions_total`,
`routewise_cache_events_total`, and `routewise_build_info` carrying the deployed
model name. A ready-to-edit scrape config lives in
[`observability/prometheus.yml`](observability/prometheus.yml).

### Dashboard and operations

The dashboard is the operator surface, not a demo. Every tab shares the signed-in
session and the selected key:

| Tab | What it answers |
|---|---|
| **Overview** | Spend, cache hit rate, tier mix and latency for the selected key. |
| **API keys** | Per-key caps, routing defaults, BYOM, last-used time, and **stale** chips for keys safe to revoke. |
| **Teams** | Shared monthly budgets, burn/day, projected month-end spend and runway. |
| **Playground** | Compare assessed tier, model and price across policies before sending a real request. |
| **Analytics** | 24h-vs-previous spend insights, top drivers, ranked recommendations, and a 30-day chargeback CSV. |
| **Provider health** | Live circuit breaker state and key-pool health, plus a timeline that merges circuit transitions with real failovers. |
| **Tags** | Spend and routing mix grouped by feature tag, so the burning feature is visible, not just the total. |
| **Savings report** | A shareable one-page snapshot of what routing saved; print/save-PDF uses the browser, with no server-side document to keep in sync. |
| **Replay** | Re-run logged traffic or sample prompts through a different policy and compare cost/quality — no LLM calls. |
| **Request logs** | Server-side filters (team, feature, tier, cache, budget, query text), the persisted routing reason on every request, and CSV export. |
| **Labeling** | Review requests where a human disagrees with the router and store the corrected tier beside the original choice. |
| **Alerts** | Create, test and review cost, error, latency, spike, anomaly and budget-forecast rules with delivery history. |

Two read-only endpoints back the health tab, and both use the free `/providers`
rate-limit bucket:

| Endpoint | Purpose |
|---|---|
| `GET /providers/health` | Current circuit state (closed / half-open / open), key pools and per-provider statuses. |
| `GET /providers/timeline` | Circuit transitions merged with logged failovers, newest first. |

The operational endpoints behind the other tabs return the same data the dashboard
renders, so anything on screen is scriptable:

| Endpoint | Purpose |
|---|---|
| `GET /spend-insights?window_hours=24` | Current vs previous spend, drivers, highlights and ranked recommendations. |
| `GET /analytics/tags?days=30` | Spend and routing mix grouped by feature tag. |
| `GET /report/savings?days=30` | Shareable savings snapshot — requests, routed cost, frontier baseline and savings. |
| `GET /export/chargeback.csv?days=30` | Finance export by team, feature tag and key. |
| `GET /export/logs.csv` | The filtered log view, exported with the same query parameters. |
| `GET /labeling/queue?limit=25` | Requests worth review, with any human tier correction beside the router's choice. |
| `GET /logs` | Server-side filters for team, feature, tier, cache, budget and query text; each row carries its routing reason. |

### Spend tags by team or feature

A total tells you what you spent; a tag tells you **who** spent it. Two optional
headers add that without changing the request body:

```bash
curl -X POST https://your-backend/route \
  -H "Authorization: Bearer rw_..." \
  -H "X-RouteWise-Team: growth" \
  -H "X-RouteWise-Feature: onboarding-copy" \
  -H "Content-Type: application/json" \
  -d '{"query": "write a launch tweet"}'
```

Both are stored on the request log, so the **Analytics** tab groups spend by team:
requests, actual spend, what the same tokens would have cost on the frontier tier,
and the difference. `/logs` returns the same two fields, and each log row shows the
team it belongs to.

- **Optional, and never fatal.** A missing or malformed tag cannot fail a request —
  it is dropped. Untagged requests aggregate under `untagged`, which is usually the
  number worth chasing first.
- **One spelling per team.** Tags are lowercased and reduced to `a-z`, digits, dots
  and hyphens, so `Growth Team`, `growth_team` and `growth-team` become one row
  instead of three. Maximum 64 characters.
- **Both endpoints.** `/route`, `/route/stream` and the OpenAI-compatible
  `/v1/chat/completions` all record tags.

### Teams and monthly budgets

A tag tells you who spent the money. A **team** is the budget that spend is
checked against: one monthly cap shared by every key under it. Keys carry a
person or a service, so a team can use one shared key or give each member their
own — the enforcement is identical either way.

| Cap | Set on | Period |
| --- | --- | --- |
| Team monthly budget | `POST` / `PATCH /teams` | calendar month, UTC |
| Key monthly budget | `POST` / `PATCH /keys` | calendar month, UTC |
| Key daily budget | `POST` / `PATCH /keys` | UTC day |

The **tightest cap wins**, and a key with no team and no caps is unlimited. A cap
of `0` means "spend nothing" and trips immediately.

**Running out does not block traffic.** When any cap is exhausted, routing is
forced to the `cheap` tier for the rest of the period. The request still gets an
answer, and the reason is visible in four places:

- `route_reason` on the response:
  `budget exceeded - team monthly budget ($12.40 of $10.00) forced to cheap (score 7.31)`.
- a `budget` block on `/route`, `/route/stream` meta and `/v1/chat/completions`,
  carrying `scope`, `state` (`ok` / `warning` / `exhausted` / `unlimited`),
  `budget_usd`, `spent_usd`, `remaining_usd` and `percent_used`.
- `x-routewise-budget-*` headers on the OpenAI-compatible endpoint
  (`state`, `scope`, `capped`, `remaining`) plus the same block in the final
  stream chunk, for clients that log headers rather than bodies.
- the `budget_capped` / `budget_scope` fields returned by `/logs`.
- the dashboard: a banner on **Analytics**, a chip on each affected log row, and
  a spent-vs-budget bar on the **Teams** tab.
- the CLI and SDK: `routewise analytics` prints the binding cap and downgrade
  count, and `client.get_budget()` returns the same block programmatically.

The warning state starts at **80%**, so there is time to raise the cap before
quality drops. Keys inherit their team's name as the default `team_id` tag; an
explicit `X-RouteWise-Team` header still wins. Deleting a team detaches its keys
instead of revoking them, so a key already baked into someone's config keeps
working.

Every key and team row also carries a forecast: **burn/day**, **projected month-end
spend**, and **days of runway**. A key that has never been used is flagged **stale**,
so a forgotten credential is easy to find and revoke. The same numbers feed the
`budget_forecast` alert type below.

```bash
# Owner-only: both endpoints take a Supabase session, not an rw_ key.
curl -X POST https://your-backend/teams \
  -H "Authorization: Bearer <supabase-session>" \
  -H "Content-Type: application/json" \
  -d '{"name": "growth", "monthly_budget_usd": 50}'

curl -X POST https://your-backend/keys \
  -H "Authorization: Bearer <supabase-session>" \
  -H "Content-Type: application/json" \
  -d '{"name": "alice", "team_id": 3, "monthly_budget_usd": 10}'
```

### Key routing defaults

A key is also a routing profile, not just a spend cap. The same fields work on
`POST /keys` and `PATCH /keys`, and the dashboard shows them under
**API keys → Create a key → Routing defaults**:

| Field | Values | What it does |
| --- | --- | --- |
| `default_policy` | `generic`, `2tier`, `3tier` | Default difficulty policy. A request naming `emma` / `lisa` / `kate` still wins. |
| `max_tier` | `cheap`, `mid`, `frontier` | Hard ceiling, applied after budgets and after an explicit tier request. |
| `default_threshold` | `0.0`–`2.0` | Sensitivity: lower sends more traffic to cheap. |
| `cache_enabled` | `true` / `false` | `false` skips both cache reads and writes for this key. |

Resolution order is **request value → key default → account setting**. `max_tier`
is the exception: it always wins, because it is a governance control rather than
a preference. A `mid` ceiling under the 2-tier policy means "never frontier", so
it collapses to `cheap` (there is no mid band). Cached answers stored above the
current ceiling are ignored, so lowering a ceiling takes effect on the next call
instead of waiting for the cache to expire.

```bash
curl -X POST https://your-backend/keys \
  -H "Authorization: Bearer <supabase-session>" \
  -H "Content-Type: application/json" \
  -d '{"name": "support-bot", "team_id": 3,
       "default_policy": "3tier", "max_tier": "mid",
       "default_threshold": 0.8, "cache_enabled": false}'
```

### BYOM on a key

BYOM (bring your own model) lets a key call the customer's provider and model on
any tier. It used to live only in one browser's `localStorage`, so a server or a
CLI could not use it. Now it belongs to the key: every client that holds the
RouteWise key gets the same override.

| Endpoint | Purpose |
| --- | --- |
| `GET /keys/{id}/byom` | Per-tier `provider`, `model_id`, prices and an `api_key_masked` hint |
| `PUT /keys/{id}/byom` | Replace the config. A tier sent as `null` (or omitted) falls back to the account default |

The credential is **encrypted at rest** and is never returned by any endpoint —
reads expose `gsk…1234` and a `has_api_key` boolean. Omitting `api_key` keeps the
stored one, so the dashboard can re-save a row without ever holding the secret.
Changing provider without sending a new credential is rejected; `ollama` needs no
credential. The dashboard surfaces this under **Create a key → Bring your own
model** and per key as **BYOM → edit**.

```bash
curl -X PUT https://your-backend/keys/12/byom \
  -H "Authorization: Bearer <supabase-session>" \
  -H "Content-Type: application/json" \
  -d '{"cheap": {"provider": "groq", "model_id": "llama-3.1-8b-instant",
                 "api_key": "gsk_...", "price_per_m_input": 0.05,
                 "price_per_m_output": 0.08},
       "mid": null, "frontier": null}'
```

Resolution per tier is **request BYOM → key BYOM → account config → server
default**. A request may still override the key; if it switches provider, the
key's stored credential is dropped rather than sent to the new provider, and
the caller can supply its own key via `user_api_keys`, which always wins.

Encryption uses `BYOM_ENCRYPTION_KEY` (a Fernet key). If it is unset the server
derives one from `SUPABASE_SERVICE_KEY`, so an existing deployment works without
another secret; if neither exists, saving a credential returns `503` instead of
storing plaintext. Rotating the encryption key makes old credentials
undecryptable — the router logs it and falls back to the account config instead
of sending the wrong provider's key. `GET /keys/{id}/byom` reports
`credential_ok` per tier so a saved-but-unusable credential is visible rather
than looking configured, the dashboard flags it with **re-enter the key**, and a
`PUT` that omits `api_key` against an undecryptable row is rejected instead of
keeping the dead ciphertext. Re-saving with the key repairs the tier.

---

## ⚙️ Engineering decisions

- **Continuous score, not fixed categories.** The difficulty model outputs a float (practical
  range ~0–9; theoretical 0–10). Routing thresholds can be retuned **without relabeling data**.
- **Training data mirrors real traffic.** The 7,488-query labeled pool is right-skewed toward
  easy-to-moderate queries (mean 3.5/10, median 3, 27% ≥5, 15% ≥7) — the distribution routing
  is built for. The sparse expert tail (8–10, ~14%) is where under-confidence shows up, noted
  under [Known limitations](#-known-limitations).
- **Both boundaries move with the slider.** Economy raises both (more cheap); quality lowers
  both (more frontier). Balanced = cheap ≤ 4.5 / frontier ≥ 6.0, sliding ±0.75 per step.
- **`score_to_tier` returns `(tier, cheap_ceil, frontier_floor)`** so the `/route` response can
  render live tick marks in the frontend diagram — no extra API call.
- **Cache threshold is conservative (0.95 cosine similarity) on purpose.** *"convert 5 miles to
  km"* and *"convert 10 miles to km"* are ~95%+ similar in embedding space with different
  answers. Fewer cache hits beats a wrong cached answer.
- **Cheap-tier fallback lives inside the provider call, not the tier chain.** If local Ollama
  fails, the OpenRouter cheap model serves the request — transparently, still logged as tier `cheap`.
- **Gemini is a last resort, not a routing tier** — genuinely different infrastructure, so a
  Groq-wide outage doesn't take the router down.
- **Cache similarity search is vectorized** — one matrix operation, not N per-row loops.
- **Multi-key balancing uses per-key cooldown, not pool-level** — one 429 skips one key for 30s;
  the rest of the pool keeps serving.
- **The reasoning behind the three hardest calls is written down** as ADRs in
  [`docs/adr/`](docs/adr/) &mdash; rate-limit buckets, provider failover, and cost-aware tiering.
- **Alert cooldown is per-rule, not global** — a cost alert and a latency alert fire
  independently.

---

## ⚠️ Known limitations

- 🧠 **The router is stateless — you own the conversation.** Nothing is stored
  server-side and no history is read back. `messages` is forwarded verbatim, and
  only the newest message drives the difficulty score. For a multi-turn bot you
  must resend the whole transcript every turn; otherwise follow-ups like *"now
  draw it in python"* score 1.61 on their own and route cheap when they actually
  belong on frontier. RouteWise does score the last 4 turns as context and keeps
  the higher score — but only when you send them. See
  [`customer-support/README.md`](customer-support/README.md).
- 💾 **The semantic cache skips multi-turn requests by default.** It is scoped to
  your API key and matches at 0.95 cosine similarity, so it cannot judge a
  follow-up on its own — "now add retries" means something different in every
  conversation. Any request carrying `messages` history bypasses the cache rather
  than risk serving another conversation's answer. Queries under 12 characters
  never read or write the cache at all, since short replies like *"yes"* collide
  across conversations. Set `allow_context_cache: true` to match on the full
  transcript instead, or `bypass_cache: true` to skip caching on any request.
- 🔐 **BYOM is scoped per user, not per-API-key.** Config loads per user
  (`get_active_config(user_id)`), so two keys of the same user share config; script-created
  keys without a `user_id` share the global config.
- 💵 **Budgets downgrade routing, they do not block it.** A key has optional daily
  and monthly caps, and may belong to a team with a monthly cap; the tightest one
  wins and `null` means no cap. Once a cap is exhausted the router forces that
  request to `cheap` for the rest of the period — it does not return 429. The
  response, log row and dashboard name the scope that tripped. Use `daily_spend`
  alerts alongside it when a human needs to be paged, rather than a model swap.
- 🧮 **The difficulty model is weakest on short, jargon-heavy math/physics one-liners** — few
  of those in the training pool, so it leans on sparse lexical cues. System-design error is now
  mid-pack after the 300-query frontier expansion.
- 🏷️ **Training labels are Claude-verified, not human-audited.** Every label in the 7,488-query
  pool was re-scored by Claude (8B auto-labels over-scored ~1.4 on average), plus a 300-query
  frontier expansion → 8,783 total gold rows. Current model: MAE 1.018, Spearman 0.861, 77.5%
  exact-tier accuracy.
- 🛡️ **Injection/PII detection is regex-based**, not a trained classifier — catches known
  patterns, not a guarantee against novel attacks.
- 📦 **Rate limiting is in-memory** — correct for one instance; would need Redis for a
  distributed deployment.
- ⏰ **Alert cooldown is DB-backed, but the check loop runs per-process.** Fine for a single
  instance; a small race window exists if two processes check the same rule before either
  commits.
- 🤖 **MCP server has no auth.** Local stdio process only — don't expose it as a network
  service without adding auth.

---

## 📦 SDK

Published on [PyPI](https://pypi.org/project/routewise/):

```bash
pip install routewise
```

```python
from routewise import RouteWiseClient, AuthError, AllTiersFailedError

client = RouteWiseClient(api_key="rw_your_key")

# Auto-route, force a tier, or override keys per request
client.ask("query")
client.ask("query", override_tier="frontier")
client.ask("query", user_api_keys={"frontier": "sk-..."})

# Pick a policy: emma (generic, default) · lisa (3-tier) · kate (2-tier)
client.ask("I want a refund", model="lisa")
client.ask("I was charged twice", model="kate")
client.get_models()     # every policy: tiers, cutoffs, honest eval numbers

# BYOM config (client-side, keys never stored)
client.configure(cheap={...}, mid={...}, frontier={...})
client.get_config()     # active config, no keys returned
client.get_providers()  # all supported providers + models
client.reset()

# Stats
client.stats()          # requests, cost saved, tier distribution

# Spend tags: who is paying, stored with each request
client = RouteWiseClient(api_key="rw_your_key", team="growth", feature="onboarding")
client.ask("query", team="support")     # per-call tag beats the client default
client.get_teams()                      # spend per team, most expensive first

# Explain first, then review and export
client.explain("query")                 # same score, no provider call
client.feedback(log_id, "down", reason="wrong tier", expected_tier="mid")
client.label(log_id, "frontier")         # None clears the label
client.get_savings_report(days=30)
client.get_spend_insights(window_hours=24)
client.get_reliability()
client.get_provider_health()
client.export_logs_csv(limit=1000)
```

---

## 🖥️ Terminal CLI

Same router, your terminal. Installed and updated straight from npm with zero runtime
dependencies, talking to the identical hosted backend as the SDK:

```bash
npm install -g routewise

routewise login                                        # create + save your key (hidden paste)
routewise ask "what is the capital of france"           # one query, answered instantly
routewise ask "design a rate limiter" --tier frontier   # force a tier, or --threshold 0|1|2
routewise ask "i want a refund" --model lisa            # pick a policy: emma (default) · lisa · kate
routewise stream "write a haiku about routing"          # tokens as they arrive
routewise chat                                          # multi-turn REPL
routewise config set-team growth                        # tag every request after this
routewise ask "draft a refund" --feature refunds        # or tag a single call
```

Answers print to **stdout**; routing metadata — tier, difficulty score, cost, latency,
cache hit — prints to **stderr**, so `routewise ask "$Q" --json | jq -r .response` and
`routewise ask "$Q" > out.txt` pipeline like any Unix tool.

Replies arrive as Markdown and are **re-rendered for the terminal**: bold headings, `•`
lists, `☐`/`☑` checklists, aligned tables, quotes, and code blocks. Piped output gets the
markup stripped with **zero ANSI codes** (`--no-color` / `NO_COLOR` forces plain text).

| Command | What it does |
|---|---|
| `login` / `whoami` | Create + save a key via masked paste / verify identity, spend & cache rate |
| `ask` / `stream` / `chat` | Route a query · stream tokens as they arrive · multi-turn conversation |
| `models` | List the three policies (emma · lisa · kate) with tiers, cutoffs & evals |
| `stats` / `logs` / `analytics` | Usage, cost, savings, request log lines, cost analytics |
| `byom` | Bring your own model per tier — set once, auto-attached to every call |
| `doctor` | End-to-end self-check: config → backend → providers → live ask |
| `evaluate "<q>"` | Difficulty score + routing per mode (works without a key) |
| `pricing` / `providers` / `config` | Model price list · provider catalog · effective config |

| `savings` / `insights` / `tags` | Savings snapshot, spend drivers, spend by feature tag |
| `explain` / `simulate` / `reliability` | Route explanation, policy replay, calibration + tier reliability |
| `health` / `timeline` | Circuit-breaker state, recent transitions and failovers |
| `label` / `queue` / `export` | Human tier labels, review queue, CSV exports |

Keys never enter shell history (`login` masks the paste), and BYOM keys live only in your
local config file — never on the server. Full command reference: [cli/README](./cli/README.md).

Spend tags work the same way as in the SDK: `routewise config set-team growth` (or
`ROUTEWISE_TEAM=growth`) labels every request from then on, and `--team` / `--feature`
override it for a single call. `routewise analytics` prints the per-team breakdown.

---

## 🤖 MCP gateway

RouteWise ships an MCP server (`router/mcp_server.py`) that exposes the full routing pipeline
as a tool agents can call directly — no HTTP round-trip.

```bash
pip install mcp
cd llm-router/backend
python -m router.mcp_server
```

**Claude Desktop** (`~/.claude/claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "routewise": {
      "command": "python",
      "args": ["-m", "router.mcp_server"],
      "cwd": "/path/to/llm-router/backend"
    }
  }
}
```

The tool is `ask_routewise(query, override_tier?, threshold?)` — runs guardrails → web search →
cache → classifier → failover, same as `/route`. Responses are prefixed with routing metadata:
`[cheap score=2.31 $0.00001]`.

---

## 🔔 Alerting

Webhook alerts on **cost**, **error rate**, **latency**, a **spend spike**, a per-key
or per-team **spend anomaly**, or a **budget forecast** — via dashboard or API. Alerts
fire at most once per hour per rule.

```bash
# Create an alert
curl -X POST https://your-backend/alerts \
  -H "Authorization: Bearer <supabase-jwt>" \
  -d '{"alert_type": "daily_spend", "threshold": 0.10, "webhook_url": "https://hooks.example.com/..."}'
```

Webhook payload:

```json
{
  "alert_type": "daily_spend",
  "threshold": 0.10,
  "current_value": 0.143,
  "message": "Daily spend $0.1430 exceeded threshold $0.1000"
}
```

| Alert type | Trigger |
|---|---|
| `daily_spend` | today's spend ≥ threshold (USD) |
| `error_rate` | failed requests in last hour ≥ threshold (%) |
| `latency` | avg latency in last hour ≥ threshold (ms) |
| `spend_spike` | last-hour spend ≥ threshold % above the prior 23h hourly average |
| `spend_anomaly` | a single key or team ≥ threshold % above its own 7-day daily average over the last 24h |
| `budget_forecast` | a key or team is already over cap, projected to exceed it, or has fewer than the threshold days of runway |

Every rule can be **tested** from the dashboard (`POST /alerts/{id}/test`), which sends
one sample payload to the webhook and reports whether delivery succeeded. The **Alerts**
tab also keeps a history feed (`GET /alerts/history`) of every fire — rule, current value,
delivery outcome, and whether it was a test — newest first.

---

## ❓ FAQ

<details>
<summary><b>Do I need Python to use RouteWise?</b></summary>

No. `npm install -g routewise` gives you the whole router in your terminal, against the same
hosted backend — no Python required. Python is only needed if you want to run the backend and
Ollama locally.

</details>

<details>
<summary><b>Do I need an account to use the router?</b></summary>

No. A `rw_` API key — created in one command via `scripts/create_api_key.py` or through the
dashboard — unlocks `/route`, logs, and stats. A signed-in account adds per-user settings,
saved BYOM configs, and webhook alerts.

</details>

<details>
<summary><b>What happens if Groq is down?</b></summary>

Requests fail over tier-to-tier automatically (frontier → mid → cheap), the circuit breaker
trips for 60 s and skips the failing tier, and if *every* Groq/Ollama tier fails, an
independent provider (Gemini) answers as a last resort rather than returning a 503.

</details>

<details>
<summary><b>How accurate is the difficulty classifier?</b></summary>

MAE 1.018, Spearman 0.861, 77.5% exact-tier accuracy at balanced thresholds on held-out data.
Trained on a 7,488-query pool where every label is Claude-gold, plus 712 gold-only extras — an
8,200-row training set drawn from an 8,783-row Claude-verified gold dataset. Scoring runs
locally in <20 ms — no API call just to decide routing. Full comparison: [Model accuracy](#-model-accuracy).

</details>

<details>
<summary><b>Which routing policy should I use — emma, lisa, or kate?</b></summary>

**emma** is the default: general-difficulty routing, thresholds movable with the slider.
For customer-support traffic, switch to **lisa** (3-tier, support-scored) — or **kate**
(2-tier) when the cost of a hard ticket slipping through outweighs the extra frontier spend.
Pick per request: `client.ask(..., model="lisa")`, `routewise ask "..." --model lisa`, or
`model="lisa"` on the OpenAI-compatible endpoint. See the
[three-policies section](#-meet-emma-lisa--kate--three-routing-policies).

</details>

<details>
<summary><b>Can I use my own models?</b></summary>

Yes — BYOM works per-request for any caller, or as a saved config for signed-in users, spanning
Groq, OpenRouter, OpenAI, Anthropic, Gemini, DeepSeek, Mistral, Perplexity, xAI, Ollama, and
custom model IDs.

</details>

<details>
<summary><b>What happens to my queries and keys?</b></summary>

Queries are logged with PII scrubbed before writing; keys are never persisted — BYOM configs
store only provider/model selections, and user-supplied keys are attached per request and
dropped after.

</details>

---

## 🧪 Running it locally

```bash
git clone https://github.com/Ishan-5/llm-router.git
cd llm-router/backend

pip install -r ../requirements.txt
uvicorn router.main:app --reload

# frontend, separate terminal
cd ../frontend
npm install
npm run dev
```

Needs a `.env` with `OPENROUTER_API_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY`, `TAVILY_API_KEY`,
`DATABASE_URL` (Supabase Postgres), `SUPABASE_URL`, and `SUPABASE_SERVICE_KEY`. Ollama is
optional — if it's not running, the cheap tier uses OpenRouter automatically.

Optional multi-key load balancing:

```bash
GROQ_KEYS_CHEAP=gsk_a,gsk_b,gsk_c
GROQ_KEYS_MID=gsk_d,gsk_e
GROQ_KEYS_FRONTIER=gsk_f,gsk_g
```

## 🐳 Running it with Docker

```bash
docker compose build
docker compose up
```

Ollama still runs natively on the host, not in the container — see `docker-compose.yml` for the
`host.docker.internal` networking that lets the container reach it.

### 🔐 Deployment hardening

The container and the deploy configs ship with the baseline already applied:

- **Non-root container.** The image creates an unprivileged `app` user and drops to it;
  `HOME` is set explicitly so the Hugging Face cache stays writable and the app never
  needs root at runtime.
- **Healthcheck.** Both the image and `docker-compose.yml` probe `GET /health/live`
  with a 90 s start period, so the first-boot model load doesn't flap the check.
- **`--proxy-headers`.** Uvicorn trusts the platform's forwarded headers
  (`FORWARDED_ALLOW_IPS=*`), so client IPs and the inferred scheme are correct behind
  Render/Fly instead of showing the proxy's.
- **Small build context.** `.dockerignore` keeps `venv/`, `node_modules/`, `.git/`, the
  frontend/CLI sources and the large customer-support training data out of the context —
  only `backend/{router,src,models}` and `customer-support/{routing,models}` are copied
  into the image.
- **No extra privileges.** `docker-compose.yml` sets `no-new-privileges:true`.
- **Response security headers.** Every API response — including `4xx`/`5xx` and the SSE
  stream — carries `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`,
  `Permissions-Policy` and `Cross-Origin-Opener-Policy`; HSTS is added only over TLS.
  The Vercel config applies the same set to the dashboard.
- **`render.yaml`.** An opt-in blueprint for the backend (Docker runtime, `/health/ready`
  probe, every secret `sync: false`) — it does not touch an existing manually-created
  service.

---

## 📸 Screenshots

![Metrics dashboard](./screenshots/metrics_1.png)

![Metrics dashboard](./screenshots/metrics_2.png)

![BYOM](./screenshots/BYOM.png)

---

## 🗂️ Project structure

<details>
<summary><b>Click to expand</b></summary>

```
llm-router/
├── backend/
│   ├── router/
│   │   ├── main.py               # FastAPI app, mounts all routers, alert loop, /health, /metrics
│   │   ├── security.py           # baseline security response headers (pure ASGI)
│   │   ├── metrics.py            # Prometheus registry, middleware, exposition
│   │   ├── explain.py            # /route/explain payload builder (no model call)
│   │   ├── multiturn.py          # follow-up scoring with conversation context
│   │   ├── support_policy.py     # lisa/kate support-mode policies
│   │   ├── pricing_source.py     # per-tier prices → MODEL_CONFIG
│   │   ├── prompts.py            # system + answer-style prompts
│   │   ├── routes/
│   │   │   ├── route.py          # /route, /route/stream (SSE), /route/explain, /route/feedback
│   │   │   ├── keys.py           # /keys CRUD
│   │   │   ├── config.py         # /config, /pricing, /providers
│   │   │   ├── stats.py          # /stats, /logs, /analytics, /calibrate, /compare, /evaluate
│   │   │   ├── calculator.py     # /calculator — savings what-if
│   │   │   ├── alerts.py         # /alerts CRUD
│   │   │   ├── settings.py       # /settings
│   │   │   ├── admin.py          # /admin/* (incl. outage simulator)
│   │   │   ├── demo.py           # presentation outage-mode controls
│   │   │   └── news.py           # time-sensitive queries → live news/web results
│   │   ├── classifier.py         # get_tier() — wraps predict_difficulty + score_to_tier
│   │   ├── providers.py          # call_model(), call_gemini(), stream_model()
│   │   ├── providers_registry.py # all supported providers + model lists
│   │   ├── rate_limiter.py       # call_with_failover(), stream_model_with_failover(), AllTiersFailedError
│   │   ├── circuit_breaker.py    # per-tier circuit breaker (CLOSED/OPEN/HALF)
│   │   ├── load_balancer.py      # multi-key round-robin with 429 cooldown
│   │   ├── cache.py              # semantic cache (cosine similarity, vectorized)
│   │   ├── guardrails.py         # injection detection, PII sanitization, web search detection
│   │   ├── auth.py               # API key auth, JWT, budget enforcement
│   │   ├── db.py                 # SQLAlchemy models: ApiKey, RequestLog, UserConfig, AlertRule, ...
│   │   ├── openai_compat.py      # /v1/chat/completions drop-in (SSE streaming included)
│   │   ├── mcp_server.py         # MCP stdio server — ask_routewise tool
│   │   ├── model_config_loader.py# per-user merged tier config (BYOM overrides on defaults)
│   │   ├── quality_judge.py      # post-hoc response quality scoring (feedback loop)
│   │   ├── difficulty_labeler.py # LLM-assisted difficulty labeling for training data
│   │   ├── ollama_client.py
│   │   └── config.py             # MODEL_CONFIG, FALLBACK_CHAIN, env vars
│   ├── src/
│   │   ├── predict_difficulty.py # LightGBM inference + score_to_tier()
│   │   └── train_difficulty_model.py
│   ├── models/
│   │   ├── difficulty_regressor.joblib
│   │   └── minilm/               # MiniLM weights (gitignored; falls back to a HF download)
│   ├── dataset_pipeline/         # labeling: raw queries → merged → Claude-gold CSVs
│   ├── eval/                     # open-dataset harness (alpaca, dolly, ultrachat, …)
│   ├── mlops/
│   │   ├── retrain.py            # retrain entrypoint
│   │   └── model_metrics.csv     # per-version MAE / Spearman / tier accuracy
│   ├── tests/                    # pytest suite — one module per subsystem
│   │   ├── conftest.py
│   │   ├── test_answer_style.py
│   │   ├── test_auth.py
│   │   ├── test_byom_pricing.py
│   │   ├── test_cache_context.py
│   │   ├── test_cache_similarity.py
│   │   ├── test_calculator.py
│   │   ├── test_difficulty_model_gate.py
│   │   ├── test_explain.py
│   │   ├── test_key_budgets.py
│   │   ├── test_multiturn.py
│   │   ├── test_observability.py
│   │   ├── test_openai_compat.py # /v1 streaming + cache/web SSE tests
│   │   ├── test_policy_analytics.py
│   │   ├── test_product_metrics.py  # README + displayed-number guards
│   │   ├── test_quality_ab_test.py
│   │   ├── test_rate_limiter.py  # incl. stream_model_with_failover live tier tests
│   │   ├── test_route_integration.py
│   │   ├── test_security_headers.py
│   │   ├── test_stats_metrics.py
│   │   ├── test_support_policies.py
│   │   └── test_tier_logic.py
│   ├── scripts/
│   │   ├── create_api_key.py
│   │   ├── load_test_requests.py
│   │   ├── export_labeled_queries.py
│   │   ├── quality_ab_test.py
│   │   └── load_test_pricing.sql
│   ├── migrate_add_user_id.py    # one-off schema migrations
│   └── migrate_add_response_column.py
│
├── frontend/
│   ├── src/
│   │   ├── components/           # 50 components — RoutingDiagram, QueryForm, Markdown,
│   │   │                         #   ResponseCard, DashboardPage, MetricsDashboard, ...
│   │   ├── api.js                # REST + SSE streaming client (routeQueryStream)
│   │   ├── App.jsx
│   │   ├── config.js             # API base, demo key, admin id
│   │   ├── conversation.js       # chat bubbles → router transcript (shared by preview + send)
│   │   ├── index.css             # Tailwind 4 theme tokens + animations
│   │   ├── main.jsx
│   │   ├── mathText.js           # light math/LaTeX tidying for rendered answers
│   │   ├── models.js             # tier models, cuts and policy bands
│   │   ├── productMetrics.js     # single source of truth for every displayed number
│   │   ├── supabase.js           # auth client
│   │   ├── useFocusTrap.js
│   │   └── useTheme.js
│   ├── index.html
│   ├── package.json
│   ├── tailwind.config.js
│   ├── vercel.json
│   └── vite.config.js
│
├── cli/
│   ├── src/                      # routewise npm CLI: ask, stream, chat, stats, byom, doctor, login
│   ├── test/                     # node:test suite (79 tests)
│   └── package.json
│
├── sdk/
│   ├── routewise/                # PyPI package
│   └── setup.py
│
├── customer-support/             # support routing: training, thresholds, evals
│   ├── data/                     # labeled support tickets
│   ├── models/                   # support difficulty models
│   ├── routing/                  # feature_builder.py
│   ├── docs/                     # eval reports (superseded runs carry a banner)
│   ├── raw-datasets/
│   └── README.md
│
├── docs/MODEL_CARD.md            # dataset, metrics, intended use
├── observability/prometheus.yml  # Prometheus scrape config
├── .github/workflows/            # ci.yml + codeql.yml
├── docker-compose.yml
├── Dockerfile
├── .dockerignore
├── render.yaml
├── requirements.txt
└── requirements-dev.txt
```

</details>

---

## 🗺️ Roadmap

| Status | Item |
|---|---|
| 🔜 | ML-based PII/injection classifier (regex-only today) |
| 🔜 | Per-key BYOM isolation (config is per-user today) |
| 🔜 | Distributed rate limiting (in-memory today → Redis for multi-instance) |
| 🔜 | MCP server auth (fine for local use, not network exposure) |

*Not needed to call the current version complete — documented here for transparency.*

---

## 🤝 Contributing

Contributions are welcome — [`CONTRIBUTING.md`](CONTRIBUTING.md) covers local setup, the three
CI jobs, and the commit conventions.

- 🐛 [Report a bug](.github/ISSUE_TEMPLATE/bug_report.yml) · ✨ [Request a feature](.github/ISSUE_TEMPLATE/feature_request.yml)
- 🔒 [Report a vulnerability privately](SECURITY.md) — never in a public issue
- 📜 This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md)

---

<p align="center">
  Built by <b><a href="https://github.com/Ishan-5">Devansh Kumar Pandey (Ishan)</a></b> · <a href="https://linkedin.com/in/devansh584">LinkedIn</a>
</p>

<p align="center">
  <a href="https://llm-router-nine-eta.vercel.app/"><img src="https://img.shields.io/badge/🚀-Try_the_Demo-8A2BE2?style=for-the-badge&labelColor=111" /></a>
  <a href="https://pypi.org/project/routewise/"><img src="https://img.shields.io/badge/📦-pip_install_routewise-00ADD8?style=for-the-badge&labelColor=111" /></a>
  <a href="https://www.npmjs.com/package/routewise"><img src="https://img.shields.io/badge/🖥️-npm_CLI-22C55E?style=for-the-badge&labelColor=111" /></a>
  <a href="https://github.com/Ishan-5/llm-router"><img src="https://img.shields.io/badge/⭐-Star_us_on_GitHub-FFD700?style=for-the-badge&labelColor=111" /></a>
</p>
