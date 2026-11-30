import { useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import Reveal from './Reveal'
import AnimatedCounter from './AnimatedCounter'
import { explainRoute } from '../api'
import {
  TIERS,
  SAVINGS_PCT,
  SAVINGS_EXACT_PCT,
  FRONTIER_VS_CHEAP,
  DATASETS,
  EMMA_EVAL,
  SCORING,
  EASY_BAND_AB,
  EASY_BAND_AB_FOOTNOTE,
} from '../productMetrics'

function ArrowRight({ className = 'w-3.5 h-3.5' }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 14 14"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <line x1="2" y1="7" x2="12" y2="7" />
      <polyline points="7,2 12,7 7,12" />
    </svg>
  )
}

function Check() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 14 14"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="mt-0.5 shrink-0 text-cool"
      aria-hidden
    >
      <polyline points="2,7 5.5,10.5 12,3.5" />
    </svg>
  )
}

function SectionLabel({ children, tone = 'signal' }) {
  const color =
    tone === 'cool' ? 'text-cool' : tone === 'danger' ? 'text-danger' : 'text-signal'
  return (
    <p className={`font-mono text-[10px] uppercase tracking-[0.16em] ${color} mb-3`}>
      {children}
    </p>
  )
}

const TIER_STYLES = {
  cheap: {
    text: 'text-cool',
    border: 'border-cool/30',
    bg: 'bg-cool/10',
    bar: 'bg-cool',
    label: 'Cheap',
  },
  mid: {
    text: 'text-signal',
    border: 'border-signal/30',
    bg: 'bg-signal/10',
    bar: 'bg-signal',
    label: 'Mid',
  },
  frontier: {
    text: 'text-danger',
    border: 'border-danger/30',
    bg: 'bg-danger/10',
    bar: 'bg-danger',
    label: 'Frontier',
  },
}

function TierBadge({ tier }) {
  const style = TIER_STYLES[tier] || TIER_STYLES.mid
  return (
    <span
      className={`inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider px-2.5 py-1 rounded-full border ${style.text} ${style.border} ${style.bg}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${style.bar}`} />
      {style.label}
    </span>
  )
}

// ---------------------------------------------------------------------------
// Hero decision card. Static on purpose: the same shape as the live scorer
// below, so the promise lands before the visitor scrolls.
// ---------------------------------------------------------------------------

function HeroDecisionCard() {
  return (
    <div className="relative">
      <div
        aria-hidden
        className="absolute -inset-4 rounded-[2rem] bg-gradient-to-br from-signal/10 via-transparent to-cool/10 blur-xl"
      />
      <div className="relative bg-surface border border-line rounded-2xl shadow-pop overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3 border-b border-line bg-panel/60">
          <div className="flex items-center gap-2">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cool opacity-60" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-cool" />
            </span>
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
              One request, scored
            </span>
          </div>
          <span className="font-mono text-[10px] text-cool border border-cool/25 bg-cool/5 rounded-full px-2 py-0.5">
            0 LLM calls
          </span>
        </div>

        <div className="p-5 md:p-6">
          <p className="font-mono text-[10px] text-muted mb-2">request</p>
          <p className="text-sm text-primary leading-relaxed mb-6">
            &ldquo;Summarize this support ticket in one sentence: my package was
            marked delivered, but it never arrived.&rdquo;
          </p>

          <div className="flex items-end justify-between gap-4 mb-4">
            <div>
              <p className="font-mono text-[10px] text-muted mb-1">difficulty</p>
              <p className="font-display text-4xl font-bold text-primary num-tabular leading-none">
                2.84
                <span className="text-base text-muted font-normal"> / 10</span>
              </p>
            </div>
            <TierBadge tier="cheap" />
          </div>

          <div className="relative h-2.5 rounded-full overflow-hidden flex bg-line/60 mb-2">
            <div className="h-full bg-cool/80" style={{ width: '45%' }} />
            <div className="h-full bg-signal/70" style={{ width: '15%' }} />
            <div className="h-full bg-danger/70" style={{ width: '40%' }} />
          </div>
          <div className="flex justify-between font-mono text-[9px] text-muted mb-5">
            <span>easy</span>
            <span>cheap ceiling 4.50</span>
            <span>frontier floor 6.00</span>
          </div>

          <div className="rounded-xl border border-line bg-base/60 overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-line/70">
              <span className="text-xs text-muted">If every request went frontier</span>
              <span className="font-mono text-xs text-danger num-tabular">$0.000600</span>
            </div>
            <div className="flex items-center justify-between px-4 py-2.5">
              <span className="text-xs text-primary font-medium">
                RouteWise on this request
              </span>
              <span className="font-mono text-xs text-cool num-tabular">$0.000165</span>
            </div>
          </div>

          <p className="font-mono text-[10px] text-muted mt-4 leading-relaxed">
            Same shape of request. The cheap tier is{' '}
            <span className="text-cool">{FRONTIER_VS_CHEAP.toFixed(1)}x</span> less
            expensive at list price.
          </p>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Live scoring demo. Uses /route/explain, which scores locally and stops before
// any provider call. The sample below is a real decision shape, labelled as a
// sample, so the panel is useful even if the free endpoint is rate-limited.
// ---------------------------------------------------------------------------

const EXAMPLES = [
  {
    label: 'Simple lookup',
    text: 'What is the capital of France?',
  },
  {
    label: 'Routine support',
    text: 'My order has not arrived yet. Can you check the tracking number and tell me when it will be delivered?',
  },
  {
    label: 'Genuinely hard',
    text: 'Design a multi-region rate limiter that stays correct during partitions, and explain the trade-offs between a token bucket and a sliding log.',
  },
]

const SAMPLE_RESULT = {
  query:
    'Summarize this support ticket in one sentence: my package was marked delivered, but it never arrived.',
  difficulty_score: 2.84,
  tier: 'cheap',
  predicted_tier: 'cheap',
  override: null,
  policy: 'generic',
  cheap_ceil: 4.5,
  frontier_floor: 6.0,
  summary:
    '2.84/10 — at or below the cheap ceiling (4.50), so the cheap tier answers it.',
  boundary: {
    decided_by: 'cheap_ceil',
    value: 4.5,
    distance: 1.66,
    side: 'below',
  },
  tiers: [
    {
      tier: 'cheap',
      model_id: TIERS.cheap.model,
      provider: TIERS.cheap.provider,
      price_per_m_input: TIERS.cheap.priceIn,
      price_per_m_output: TIERS.cheap.priceOut,
      chosen: true,
    },
    {
      tier: 'mid',
      model_id: TIERS.mid.model,
      provider: TIERS.mid.provider,
      price_per_m_input: TIERS.mid.priceIn,
      price_per_m_output: TIERS.mid.priceOut,
      chosen: false,
    },
    {
      tier: 'frontier',
      model_id: TIERS.frontier.model,
      provider: TIERS.frontier.provider,
      price_per_m_input: TIERS.frontier.priceIn,
      price_per_m_output: TIERS.frontier.priceOut,
      chosen: false,
    },
  ],
}

const DEMO_TOKENS = { in: 1000, out: 300 }
const DEMO_REQUESTS = 100_000

function requestCost(row) {
  if (!row) return null
  const pin = Number(row.price_per_m_input)
  const pout = Number(row.price_per_m_output)
  if (!Number.isFinite(pin) || !Number.isFinite(pout)) return null
  return (pin / 1e6) * DEMO_TOKENS.in + (pout / 1e6) * DEMO_TOKENS.out
}

function money(value, digits = 6) {
  if (!Number.isFinite(value)) return '—'
  return `$${value.toFixed(digits)}`
}

function monthly(value) {
  if (!Number.isFinite(value)) return '—'
  return `$${Math.round(value * DEMO_REQUESTS).toLocaleString()}`
}

function ScoreGauge({ score, cheapCeil, frontierFloor }) {
  const safeScore = Number.isFinite(score) ? Math.max(0, Math.min(10, score)) : 0
  const cheap = Math.max(0, Math.min(10, Number(cheapCeil) || 0))
  const frontier = Math.max(cheap, Math.min(10, Number(frontierFloor) || 0))
  const pct = safeScore * 10
  const cheapPct = cheap * 10
  const frontierPct = frontier * 10

  return (
    <div className="relative pt-9">
      <div
        className="absolute top-0 -translate-x-1/2 flex flex-col items-center"
        style={{ left: `${Math.max(2, Math.min(98, pct))}%` }}
      >
        <span className="font-mono text-[10px] text-primary bg-base border border-line rounded-full px-2 py-0.5 shadow-card num-tabular">
          {safeScore.toFixed(2)}
        </span>
        <span className="w-px h-2.5 bg-primary/60" />
      </div>

      <div className="relative h-3 rounded-full overflow-hidden flex bg-line/60">
        <div className="h-full bg-cool/80" style={{ width: `${cheapPct}%` }} />
        <div
          className="h-full bg-signal/70"
          style={{ width: `${Math.max(0, frontierPct - cheapPct)}%` }}
        />
        <div
          className="h-full bg-danger/70"
          style={{ width: `${Math.max(0, 100 - frontierPct)}%` }}
        />
        <span
          className="absolute top-0 bottom-0 w-px bg-base/80"
          style={{ left: `${cheapPct}%` }}
        />
        <span
          className="absolute top-0 bottom-0 w-px bg-base/80"
          style={{ left: `${frontierPct}%` }}
        />
      </div>

      <div className="flex justify-between font-mono text-[9px] text-muted mt-2">
        <span>0</span>
        <span>cheap ≤ {cheap.toFixed(2)}</span>
        <span>frontier ≥ {frontier.toFixed(2)}</span>
        <span>10</span>
      </div>
    </div>
  )
}

function LiveScorer() {
  const [query, setQuery] = useState(SAMPLE_RESULT.query)
  const [result, setResult] = useState(SAMPLE_RESULT)
  const [status, setStatus] = useState('sample')
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(false)
  const inFlight = useRef(false)

  async function runScore(nextQuery = query) {
    const text = (nextQuery || '').trim()
    if (!text || inFlight.current) return
    inFlight.current = true
    setLoading(true)
    setError(null)
    try {
      const data = await explainRoute(text)
      setResult(data)
      setStatus('live')
    } catch (err) {
      setError(err?.message || 'Live scoring is unavailable right now.')
      setStatus('error')
    } finally {
      inFlight.current = false
      setLoading(false)
    }
  }

  function pickExample(example) {
    setQuery(example.text)
    runScore(example.text)
  }

  const chosen =
    result?.tiers?.find((t) => t.tier === result.tier) || result?.tiers?.[0] || null
  const frontier =
    result?.tiers?.find((t) => t.tier === 'frontier') || null
  const chosenCost = requestCost(chosen)
  const frontierCost = requestCost(frontier)
  const ratio =
    chosenCost && frontierCost && chosenCost > 0 ? frontierCost / chosenCost : null
  const cheapCeil = result?.cheap_ceil ?? 4.5
  const frontierFloor = result?.frontier_floor ?? 6.0

  const badge = loading
    ? { label: 'Scoring…', cls: 'border-signal/30 bg-signal/10 text-signal' }
    : status === 'live'
      ? { label: 'Live decision', cls: 'border-cool/30 bg-cool/10 text-cool' }
      : status === 'error'
        ? { label: 'Sample decision', cls: 'border-signal/30 bg-signal/10 text-signal' }
        : { label: 'Example decision', cls: 'border-line bg-panel text-muted' }

  return (
    <div className="bg-surface border border-line rounded-2xl shadow-card overflow-hidden">
      <div className="grid lg:grid-cols-[0.95fr_1.05fr]">
        <div className="p-6 md:p-8 border-b lg:border-b-0 lg:border-r border-line">
          <div className="flex items-center justify-between gap-3 mb-5">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-signal mb-1">
                Free to try
              </p>
              <h3 className="font-display text-xl font-semibold tracking-tight">
                Score a request
              </h3>
            </div>
            <span className="font-mono text-[9px] text-cool border border-cool/25 bg-cool/5 rounded-full px-2 py-1 whitespace-nowrap">
              0 provider tokens
            </span>
          </div>

          <textarea
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            rows={4}
            maxLength={2000}
            placeholder="Paste a real prompt and see which tier it earns…"
            className="w-full resize-none bg-panel border border-line rounded-xl px-3.5 py-3 text-sm text-primary leading-relaxed placeholder:text-muted/70 focus:outline-none focus:border-signal focus:ring-2 focus:ring-signal/15 transition"
          />

          <div className="flex flex-wrap gap-1.5 mt-3">
            {EXAMPLES.map((example) => (
              <button
                key={example.label}
                onClick={() => pickExample(example)}
                disabled={loading}
                className="font-mono text-[10px] text-muted border border-line rounded-full px-2.5 py-1 hover:text-primary hover:border-signal/40 disabled:opacity-50 transition-colors"
              >
                {example.label}
              </button>
            ))}
          </div>

          <button
            onClick={() => runScore()}
            disabled={loading || !query.trim()}
            className="mt-5 w-full inline-flex items-center justify-center gap-2 bg-signal text-white font-semibold text-sm px-5 py-3 rounded-full hover:brightness-110 hover:shadow-card-hover shadow-card disabled:opacity-60 disabled:cursor-not-allowed transition-all"
          >
            {loading ? (
              <>
                <span className="w-3.5 h-3.5 rounded-full border-2 border-white/40 border-t-white animate-spin" />
                Scoring locally…
              </>
            ) : (
              <>
                Score this request
                <ArrowRight />
              </>
            )}
          </button>

          <p className="font-mono text-[10px] text-muted mt-4 leading-relaxed">
            This calls the router&apos;s scoring model only. The prompt never goes
            to an LLM to decide the tier.
          </p>

          {status === 'error' && (
            <div className="mt-4 rounded-xl border border-signal/30 bg-signal/5 px-3.5 py-3">
              <p className="font-mono text-[10px] text-signal leading-relaxed">
                Live scoring is unavailable right now, so the panel is showing a
                real sample decision. {error}
              </p>
            </div>
          )}
        </div>

        <div className="p-6 md:p-8 bg-panel/40">
          <div className="flex items-center justify-between gap-3 mb-5">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-cool mb-1">
                Routing decision
              </p>
              <h3 className="font-display text-xl font-semibold tracking-tight">
                {result?.tier ? `${TIER_STYLES[result.tier]?.label || result.tier} tier` : 'Score'}
              </h3>
            </div>
            <span
              className={`font-mono text-[9px] uppercase tracking-wider border rounded-full px-2.5 py-1 ${badge.cls}`}
            >
              {badge.label}
            </span>
          </div>

          <div className="flex items-end justify-between gap-4 mb-5">
            <div>
              <p className="font-mono text-[10px] text-muted mb-1">difficulty score</p>
              <p className="font-display text-5xl font-bold text-primary num-tabular leading-none">
                {Number(result?.difficulty_score || 0).toFixed(2)}
                <span className="text-lg text-muted font-normal"> / 10</span>
              </p>
            </div>
            <TierBadge tier={result?.tier || 'mid'} />
          </div>

          <ScoreGauge
            score={result?.difficulty_score}
            cheapCeil={cheapCeil}
            frontierFloor={frontierFloor}
          />

          <p className="text-xs text-muted leading-relaxed mt-5">
            {result?.summary || 'The router scores difficulty, then picks the cheapest tier that clears the cut.'}
          </p>

          <div className="mt-5 rounded-xl border border-line bg-base/70 overflow-hidden">
            <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 px-4 py-2 border-b border-line/70 font-mono text-[9px] uppercase tracking-wider text-muted">
              <span>tier</span>
              <span className="text-right">per request</span>
              <span className="text-right">100k / mo</span>
            </div>
            {(result?.tiers || []).map((row) => {
              const cost = requestCost(row)
              const isChosen = row.tier === result.tier
              return (
                <div
                  key={row.tier}
                  className={`grid grid-cols-[1fr_auto_auto] gap-x-3 items-center px-4 py-2.5 border-b border-line/50 last:border-0 ${
                    isChosen ? 'bg-cool/5' : ''
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        (TIER_STYLES[row.tier] || TIER_STYLES.mid).bar
                      }`}
                    />
                    <span
                      className={`font-mono text-[11px] truncate ${
                        isChosen ? 'text-primary font-semibold' : 'text-muted'
                      }`}
                    >
                      {row.tier}
                    </span>
                    {isChosen && (
                      <span className="font-mono text-[8px] uppercase tracking-wider text-cool border border-cool/30 rounded-full px-1.5 py-0.5 shrink-0">
                        chosen
                      </span>
                    )}
                  </span>
                  <span
                    className={`font-mono text-[11px] num-tabular text-right ${
                      isChosen ? 'text-primary' : 'text-muted'
                    }`}
                  >
                    {money(cost)}
                  </span>
                  <span
                    className={`font-mono text-[11px] num-tabular text-right ${
                      isChosen ? 'text-cool' : 'text-muted'
                    }`}
                  >
                    {monthly(cost)}
                  </span>
                </div>
              )
            })}
          </div>

          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-line bg-base/50 px-3.5 py-3">
            <span className="mt-0.5 w-1.5 h-1.5 rounded-full bg-cool shrink-0" />
            <p className="font-mono text-[10px] text-muted leading-relaxed">
              {ratio && ratio > 1.02 ? (
                <>
                  At this score the chosen tier is{' '}
                  <span className="text-cool">{ratio.toFixed(1)}x</span> cheaper than
                  frontier for the same tokens — and the decision itself cost{' '}
                  <span className="text-primary">nothing</span>.
                </>
              ) : result?.tier === 'frontier' ? (
                <>
                  This request scores hard enough to earn the frontier tier. The
                  router does not trade quality for a lower bill.
                </>
              ) : (
                <>
                  Tier prices are unavailable for this decision right now. The
                  routing decision is still local and still costs no provider
                  tokens.
                </>
              )}
            </p>
          </div>
        </div>
      </div>
      <div className="border-t border-line bg-base/40 px-6 py-3">
        <p className="font-mono text-[10px] text-muted">
          Illustrative cost at {DEMO_TOKENS.in.toLocaleString()} input /{' '}
          {DEMO_TOKENS.out.toLocaleString()} output tokens. Prices mirror the tiers
          the router actually charges.
        </p>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Governance visual.
// ---------------------------------------------------------------------------

function BudgetMock() {
  return (
    <div className="relative">
      <div
        aria-hidden
        className="absolute -inset-4 rounded-[2rem] bg-gradient-to-br from-cool/10 via-transparent to-signal/10 blur-xl"
      />
      <div className="relative bg-surface border border-line rounded-2xl shadow-card overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3 border-b border-line bg-panel/60">
          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
            Team budget · support
          </span>
          <span className="font-mono text-[9px] text-signal border border-signal/30 bg-signal/5 rounded-full px-2 py-0.5">
            downgrade armed
          </span>
        </div>

        <div className="p-5 md:p-6">
          <div className="flex items-end justify-between mb-2">
            <div>
              <p className="font-mono text-[10px] text-muted mb-1">this month</p>
              <p className="font-display text-3xl font-bold text-primary num-tabular leading-none">
                $412
                <span className="text-base text-muted font-normal"> / $500</span>
              </p>
            </div>
            <span className="font-mono text-xs text-signal num-tabular">82%</span>
          </div>

          <div className="h-2.5 rounded-full bg-line/60 overflow-hidden mb-5">
            <div className="h-full w-[82%] rounded-full bg-gradient-to-r from-cool to-signal" />
          </div>

          <div className="grid grid-cols-2 gap-2.5 mb-5">
            {[
              { label: 'keys', value: '3 active' },
              { label: 'requests', value: '18.4k' },
              { label: 'cheap share', value: '64%' },
              { label: 'hard share', value: '17%' },
            ].map((stat) => (
              <div
                key={stat.label}
                className="rounded-lg border border-line bg-base/60 px-3 py-2"
              >
                <p className="font-mono text-[9px] uppercase tracking-wider text-muted">
                  {stat.label}
                </p>
                <p className="font-mono text-xs text-primary num-tabular mt-0.5">
                  {stat.value}
                </p>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-signal/25 bg-signal/5 px-3.5 py-3">
            <p className="font-mono text-[10px] text-signal leading-relaxed">
              At the cap, new traffic drops to the cheap tier. Nothing stops —
              the reason is written to every response and log.
            </p>
          </div>

          <div className="mt-4 flex flex-wrap gap-1.5">
            {['feature: refunds', 'env: prod', 'team: support'].map((tag) => (
              <span
                key={tag}
                className="font-mono text-[9px] text-muted border border-line rounded-full px-2 py-0.5"
              >
                {tag}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

function LockIcon({ className = 'w-3.5 h-3.5' }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <rect x="4" y="10" width="16" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
      <path d="M12 14v3" />
    </svg>
  )
}

const BYOM_ROWS = [
  {
    tier: 'cheap',
    provider: 'groq',
    model: TIERS.cheap.model,
    price: `$${TIERS.cheap.priceIn.toFixed(3)} / $${TIERS.cheap.priceOut.toFixed(2)}`,
    hint: 'gsk_••••7c1d',
    tone: 'cheap',
    label: 'Cheap',
  },
  {
    tier: 'mid',
    provider: 'openai',
    model: 'gpt-4.1-mini',
    price: '$0.40 / $1.60',
    hint: 'sk-••••4f2a',
    tone: 'mid',
    label: 'Mid',
  },
  {
    tier: 'frontier',
    provider: 'anthropic',
    model: 'claude-sonnet-4',
    price: '$3.00 / $15.00',
    hint: 'sk-ant-••••9b3e',
    tone: 'frontier',
    label: 'Frontier',
  },
]

function ByomMock() {
  return (
    <div className="relative">
      <div
        aria-hidden
        className="absolute -inset-4 rounded-[2rem] bg-gradient-to-br from-signal/12 via-transparent to-cool/12 blur-xl"
      />
      <div className="relative bg-surface border border-line rounded-2xl shadow-pop overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-5 py-3 border-b border-line bg-panel/60">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-1.5 h-1.5 rounded-full bg-signal shrink-0" />
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted truncate">
              key config · support-bot-prod
            </span>
          </div>
          <span className="font-mono text-[9px] text-cool border border-cool/30 bg-cool/10 rounded-full px-2 py-0.5 whitespace-nowrap">
            BYOM active
          </span>
        </div>

        <div className="p-5 md:p-6">
          <div className="flex items-center justify-between gap-3 mb-5">
            <div className="min-w-0">
              <p className="font-mono text-[10px] text-muted mb-1">credential storage</p>
              <p className="font-mono text-xs text-primary truncate">
                server-side · 3 / 3 tiers
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 font-mono text-[9px] text-cool border border-cool/25 bg-cool/5 rounded-full px-2 py-1 shrink-0">
              <LockIcon className="w-3 h-3" />
              encrypted
            </span>
          </div>

          <div className="rounded-xl border border-line bg-base/60 overflow-hidden">
            <div className="grid grid-cols-[auto_1fr_auto] gap-x-3 px-3.5 py-2 border-b border-line/70 font-mono text-[9px] uppercase tracking-wider text-muted">
              <span>tier</span>
              <span>provider / model</span>
              <span className="text-right">price per 1M</span>
            </div>
            {BYOM_ROWS.map((row) => {
              const style = TIER_STYLES[row.tone]
              return (
                <div
                  key={row.tier}
                  className="grid grid-cols-[auto_1fr_auto] gap-x-3 items-center px-3.5 py-2.5 border-b border-line/50 last:border-0"
                >
                  <span className={`inline-flex items-center gap-1.5 font-mono text-[10px] ${style.text}`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${style.bar}`} />
                    {row.label}
                  </span>
                  <span className="min-w-0">
                    <span className="block font-mono text-[10px] text-primary truncate">
                      {row.provider} / {row.model}
                    </span>
                    <span className="block font-mono text-[9px] text-muted truncate">
                      {row.hint}
                    </span>
                  </span>
                  <span className="font-mono text-[9px] text-muted text-right num-tabular">
                    {row.price}
                  </span>
                </div>
              )
            })}
          </div>

          <div className="mt-4 rounded-xl border border-signal/25 bg-signal/5 px-3.5 py-3">
            <p className="font-mono text-[10px] text-signal leading-relaxed">
              Switch a provider and the old credential is dropped. A secret can
              never cross provider boundaries.
            </p>
          </div>

          <p className="font-mono text-[9px] text-muted mt-3 leading-relaxed">
            Example config. Any OpenAI-compatible endpoint works; you set the
            model and the price. Precedence: request → key → account → server
            default.
          </p>
        </div>
      </div>
    </div>
  )
}

const DASHBOARD_TEAMS = [
  {
    name: 'Support',
    spent: '$412.18',
    cap: '$500',
    pct: 82,
    tone: 'signal',
    note: 'cap → cheap',
  },
  {
    name: 'Growth',
    spent: '$96.42',
    cap: '$250',
    pct: 38,
    tone: 'cool',
    note: 'on track',
  },
  {
    name: 'Platform',
    spent: '$61.07',
    cap: null,
    pct: 0,
    tone: 'muted',
    note: 'no cap',
  },
]

const DASHBOARD_KEYS = [
  {
    name: 'support-bot-prod',
    hint: 'rw_live_••••4f2a',
    team: 'Support',
    ceiling: 'up to mid',
    byom: 'active',
    spend: '$142.18',
  },
  {
    name: 'checkout-agent',
    hint: 'rw_live_••••8c1d',
    team: 'Growth',
    ceiling: 'cheap only',
    byom: 'default',
    spend: '$38.42',
  },
  {
    name: 'internal-copilot',
    hint: 'rw_live_••••1b3e',
    team: 'Platform',
    ceiling: 'no ceiling',
    byom: 'active',
    spend: '$96.11',
  },
]

function DashboardMock() {
  return (
    <div className="rounded-2xl border border-line bg-surface shadow-pop overflow-hidden">
      <div className="flex items-center gap-2 px-4 py-2.5 border-b border-line bg-panel/60">
        <span className="w-2.5 h-2.5 rounded-full bg-danger/60" />
        <span className="w-2.5 h-2.5 rounded-full bg-signal/60" />
        <span className="w-2.5 h-2.5 rounded-full bg-cool/60" />
        <span className="font-mono text-[10px] text-muted ml-2">
          routewise / dashboard
        </span>
        <span className="ml-auto font-mono text-[9px] uppercase tracking-wider text-muted border border-line rounded-full px-2 py-0.5">
          owner view
        </span>
      </div>

      <div className="flex min-h-[430px]">
        <aside className="hidden sm:flex w-36 lg:w-40 shrink-0 flex-col border-r border-line bg-panel/30 p-3">
          <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-muted px-2 mb-3">
            workspace
          </p>
          <div className="space-y-1">
            {['Overview', 'Teams', 'Keys', 'Routing', 'Logs'].map((item) => (
              <div
                key={item}
                className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 font-mono text-[10px] ${
                  item === 'Keys'
                    ? 'bg-signal/10 text-signal border border-signal/20'
                    : 'text-muted border border-transparent'
                }`}
              >
                <span className="w-1 h-1 rounded-full bg-current" />
                {item}
              </div>
            ))}
          </div>
          <div className="mt-auto pt-4 border-t border-line/70">
            <p className="font-mono text-[9px] text-muted px-2 leading-relaxed">
              Owner session
              <br />
              Supabase auth
            </p>
          </div>
        </aside>

        <div className="flex-1 min-w-0 p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3 mb-4">
            <div>
              <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-muted mb-0.5">
                Access
              </p>
              <h3 className="font-display text-lg font-semibold text-primary">
                API keys
              </h3>
              <p className="font-mono text-[9px] text-muted mt-0.5">
                One key per person or service. Caps are optional.
              </p>
            </div>
            <span className="font-mono text-[10px] bg-signal text-white font-semibold px-3 py-1.5 rounded-lg whitespace-nowrap">
              + New key
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-4">
            {DASHBOARD_TEAMS.map((team) => {
              const barTone =
                team.tone === 'signal'
                  ? 'bg-signal'
                  : team.tone === 'cool'
                    ? 'bg-cool'
                    : 'bg-muted/40'
              return (
                <div
                  key={team.name}
                  className="rounded-xl border border-line bg-base/60 px-3 py-2.5"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-xs text-primary font-medium truncate">
                      {team.name}
                    </span>
                    <span className="font-mono text-[9px] text-muted whitespace-nowrap">
                      {team.spent}
                      {team.cap ? ` / ${team.cap}` : ''}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-line/70 overflow-hidden mt-2">
                    <div
                      className={`h-full rounded-full ${barTone}`}
                      style={{ width: `${team.pct}%` }}
                    />
                  </div>
                  <p className="font-mono text-[8px] text-muted mt-1">
                    {team.pct ? `${team.pct}% · ` : ''}
                    {team.note}
                  </p>
                </div>
              )
            })}
          </div>

          <div className="rounded-xl border border-line overflow-hidden">
            <div className="grid grid-cols-[1.5fr_0.8fr_0.8fr_0.7fr] gap-2 px-3 py-2 bg-panel/60 border-b border-line font-mono text-[8px] uppercase tracking-wider text-muted">
              <span>key</span>
              <span>ceiling</span>
              <span>byom</span>
              <span className="text-right">spend</span>
            </div>
            {DASHBOARD_KEYS.map((key) => (
              <div
                key={key.name}
                className="grid grid-cols-[1.5fr_0.8fr_0.8fr_0.7fr] gap-2 items-center px-3 py-2.5 border-b border-line/50 last:border-0"
              >
                <span className="min-w-0">
                  <span className="block text-[11px] text-primary truncate">
                    {key.name}
                  </span>
                  <span className="block font-mono text-[8px] text-muted truncate">
                    {key.hint} · {key.team}
                  </span>
                </span>
                <span className="font-mono text-[9px] text-muted truncate">
                  {key.ceiling}
                </span>
                <span
                  className={`font-mono text-[8px] uppercase tracking-wider rounded-full px-1.5 py-0.5 text-center border truncate ${
                    key.byom === 'active'
                      ? 'text-cool border-cool/30 bg-cool/10'
                      : 'text-muted border-line bg-panel'
                  }`}
                >
                  {key.byom}
                </span>
                <span className="font-mono text-[9px] text-primary text-right num-tabular">
                  {key.spend}
                </span>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between gap-3 mt-3">
            <p className="font-mono text-[9px] text-muted leading-relaxed">
              Every request logs tier, policy, reason, and real cost.
            </p>
            <span className="font-mono text-[9px] text-cool whitespace-nowrap">
              live →
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}

function FeatureGlyph({ name }) {
  const props = {
    width: 18,
    height: 18,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.6,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
  }
  if (name === 'cache') {
    return (
      <svg {...props}>
        <ellipse cx="12" cy="5" rx="7" ry="3" />
        <path d="M5 5v6c0 1.7 3.1 3 7 3s7-1.3 7-3V5" />
        <path d="M5 11v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6" />
      </svg>
    )
  }
  if (name === 'shield') {
    return (
      <svg {...props}>
        <path d="M12 3 19 6v5c0 4.6-2.9 8.2-7 10-4.1-1.8-7-5.4-7-10V6l7-3Z" />
        <path d="m8.5 11.8 2.1 2.1 4.8-4.8" />
      </svg>
    )
  }
  if (name === 'failover') {
    return (
      <svg {...props}>
        <path d="M20 7h-7a4 4 0 0 0-4 4v2a4 4 0 0 1-4 4H4" />
        <polyline points="17,4 20,7 17,10" />
        <path d="M4 7h2a4 4 0 0 1 4 4v2a4 4 0 0 0 4 4h6" />
        <polyline points="17,14 20,17 17,20" />
      </svg>
    )
  }
  if (name === 'stream') {
    return (
      <svg {...props}>
        <path d="M4 7h10" />
        <path d="M4 12h16" />
        <path d="M4 17h7" />
        <path d="M17 17h3" />
      </svg>
    )
  }
  if (name === 'tag') {
    return (
      <svg {...props}>
        <path d="M20 13 13 20a2 2 0 0 1-2.8 0L4 13.8V4h9.8L20 10.2a2 2 0 0 1 0 2.8Z" />
        <circle cx="8.5" cy="8.5" r="1.3" />
      </svg>
    )
  }
  return (
    <svg {...props}>
      <path d="M18 8a6 6 0 1 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
      <path d="M10 21h4" />
    </svg>
  )
}

const EXTRA_FEATURES = [
  {
    icon: 'cache',
    title: 'Semantic cache',
    body: 'Near-duplicate queries are served from cache instantly. No model call, no marginal cost, no dropped quality.',
  },
  {
    icon: 'shield',
    title: 'Guardrails',
    body: 'Known prompt-injection patterns are rejected and sensitive values are redacted before logging.',
  },
  {
    icon: 'failover',
    title: 'Circuit-breaker failover',
    body: 'A rate limit or provider failure moves down the fallback chain instead of retrying the same dead tier. The circuit breaker stops the bleed.',
  },
  {
    icon: 'stream',
    title: 'Streaming',
    body: 'Tokens stream to the client as they arrive, in the same OpenAI-compatible shape you already handle.',
  },
  {
    icon: 'tag',
    title: 'Feature tags',
    body: 'Tag requests by feature or environment, then see which product surface is actually spending the money.',
  },
  {
    icon: 'alert',
    title: 'Spend alerts',
    body: 'Webhooks for spend, error rate, and latency thresholds, so the invoice is not the first warning.',
  },
]

const STEPS = [
  {
    n: '01',
    title: 'Score',
    body: 'A LightGBM ensemble predicts difficulty from the prompt and its conversation context. Local, fast, and free.',
    tone: 'cool',
  },
  {
    n: '02',
    title: 'Route',
    body: 'Apply your policy, key defaults, and budget state. Pick the cheapest tier that can do the work.',
    tone: 'signal',
  },
  {
    n: '03',
    title: 'Govern',
    body: 'Enforce team budgets, per-key ceilings, and BYOM config without turning a bill problem into an outage.',
    tone: 'signal',
  },
  {
    n: '04',
    title: 'Prove',
    body: 'Return the tier, the reason, and the real cost. Every decision is visible in the dashboard and the logs.',
    tone: 'cool',
  },
]

const POLICIES = [
  {
    name: 'emma',
    label: 'General purpose',
    body: 'Balanced 3-tier routing for mixed traffic. The default policy, with economy / balanced / quality sensitivity.',
  },
  {
    name: 'lisa',
    label: 'Support · balanced',
    body: 'Trained on support tickets. Routine tickets stay cheap, moderate ones get mid, only the hardest reach frontier.',
  },
  {
    name: 'kate',
    label: 'Support · maximum care',
    body: 'Support tickets with no middle tier. Anything not obviously routine goes straight to the strongest model.',
  },
]

const COMPARISON = [
  {
    label: 'Every request',
    frontier: 'Frontier prices',
    cheap: 'Cheapest model only',
    routewise: 'Cheapest tier that clears the score',
  },
  {
    label: 'Hard requests',
    frontier: 'Handled well',
    cheap: 'Silently degraded',
    routewise: 'Escalated to frontier',
  },
  {
    label: 'Cost control',
    frontier: 'One invoice, after the fact',
    cheap: 'Low, but blind',
    routewise: 'Budgets per team, ceilings per key, tags per feature',
  },
  {
    label: 'When a budget runs out',
    frontier: 'Surprise bill',
    cheap: 'No concept of a budget',
    routewise: 'Downgrade to cheap, never hard-stop',
  },
  {
    label: 'Audit trail',
    frontier: 'Provider usage page',
    cheap: 'Provider usage page',
    routewise: 'Tier, reason, policy, and real cost per request',
  },
  {
    label: 'Integration',
    frontier: 'Already done',
    cheap: 'Rewrite and re-test prompts',
    routewise: 'One base_url change',
  },
]

const FAQ = [
  {
    q: 'Does scoring the request call an LLM?',
    a: 'No. A small LightGBM ensemble reads the prompt and returns a 0–10 difficulty score on the router. No provider token is spent deciding the tier. The first LLM call is the answer itself.',
  },
  {
    q: 'Will my hard questions get a weak model?',
    a: 'The policy is trained to separate easy from hard work, and the frontier tier still handles the hard end. You can also force a tier per request, set a ceiling on a key, or choose a stricter support policy.',
  },
  {
    q: 'What happens when a team hits its budget?',
    a: 'New traffic is downgraded to the cheap tier. RouteWise does not hard-stop your product, and the exhausted cap appears in the response, the routing reason, the logs, and the dashboard.',
  },
  {
    q: 'Do we have to change providers?',
    a: 'No. Keep your OpenAI-compatible client and change the base URL. If you want your own provider accounts, bring your own model per key and RouteWise stores the credential encrypted server-side.',
  },
  {
    q: 'How is this different from a cheap-model proxy?',
    a: 'A proxy picks a model. RouteWise scores difficulty, applies your routing policy, enforces budgets, and makes every decision auditable — so the saving survives contact with a real team.',
  },
]

const SNIPPET = `from openai import OpenAI

client = OpenAI(
    base_url="https://llm-router-d2b2.onrender.com/v1",
    api_key=os.environ["ROUTEWISE_API_KEY"],
)

client.chat.completions.create(
    model="routewise",   # cheap, mid, or frontier — decided per request
    messages=[{"role": "user", "content": "..."}],
)`

function CodeBlock() {
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(SNIPPET)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {}
  }

  return (
    <div className="relative rounded-2xl border border-line bg-base shadow-pop overflow-hidden">
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-line bg-panel/60">
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-danger/60" />
          <span className="w-2.5 h-2.5 rounded-full bg-signal/60" />
          <span className="w-2.5 h-2.5 rounded-full bg-cool/60" />
          <span className="font-mono text-[10px] text-muted ml-2">routewise.py</span>
        </div>
        <button
          onClick={copy}
          className="font-mono text-[10px] text-muted hover:text-primary transition-colors"
        >
          {copied ? <span className="text-cool">copied</span> : 'copy'}
        </button>
      </div>
      <pre className="p-4 md:p-5 overflow-x-auto text-[12px] leading-relaxed font-mono">
        <code>
          <span className="text-muted">{'from openai import OpenAI\n\n'}</span>
          <span className="text-primary">client</span>
          <span className="text-muted">{' = OpenAI(\n'}</span>
          <span className="text-signal">{'    base_url'}</span>
          <span className="text-muted">{'='}</span>
          <span className="text-cool">{'"https://llm-router-d2b2.onrender.com/v1"'}</span>
          <span className="text-muted">{',\n'}</span>
          <span className="text-signal">{'    api_key'}</span>
          <span className="text-muted">{'=os.environ['}</span>
          <span className="text-cool">{'"ROUTEWISE_API_KEY"'}</span>
          <span className="text-muted">{'],\n)\n\n'}</span>
          <span className="text-primary">client</span>
          <span className="text-muted">{'.'}</span>
          <span className="text-primary">chat</span>
          <span className="text-muted">{'.'}</span>
          <span className="text-primary">completions</span>
          <span className="text-muted">{'.'}</span>
          <span className="text-primary">create</span>
          <span className="text-muted">{'(\n'}</span>
          <span className="text-signal">{'    model'}</span>
          <span className="text-muted">{'='}</span>
          <span className="text-cool">{'"routewise"'}</span>
          <span className="text-muted">
            {',   # cheap, mid, or frontier — decided per request\n'}
          </span>
          <span className="text-signal">{'    messages'}</span>
          <span className="text-muted">{'=[{'}</span>
          <span className="text-cool">{'"role"'}</span>
          <span className="text-muted">{': '}</span>
          <span className="text-cool">{'"user"'}</span>
          <span className="text-muted">{', '}</span>
          <span className="text-cool">{'"content"'}</span>
          <span className="text-muted">{': '}</span>
          <span className="text-cool">{'"..."'}</span>
          <span className="text-muted">{'}],\n)'}</span>
        </code>
      </pre>
    </div>
  )
}

export default function PitchPage() {
  const proof = useMemo(
    () => [
      {
        value: SAVINGS_PCT,
        suffix: '%',
        label: 'cheaper at our measured mix',
        detail: `${SAVINGS_EXACT_PCT}% unrounded · your mix will differ`,
      },
      {
        value: 0,
        label: 'extra LLM calls to score',
        detail: 'the tier decision spends no provider tokens',
      },
      {
        value: Number(EMMA_EVAL.mae.toFixed(3)),
        decimals: true,
        label: 'difficulty MAE',
        detail: `on ${EMMA_EVAL.holdoutRows.toLocaleString()} held-out labels`,
      },
      {
        value: EASY_BAND_AB.cheapWinOrTiePct,
        suffix: '%',
        label: 'cheap wins or ties',
        detail: `on easy work · n=${EASY_BAND_AB.nGraded}`,
      },
    ],
    []
  )

  return (
    <>
      {/* ---------------------------------------------------------------- hero */}
      <section className="relative overflow-hidden border-b border-line bg-panel">
        <div
          aria-hidden
          className="pointer-events-none absolute -top-40 -right-32 w-[38rem] h-[38rem] rounded-full opacity-[0.16] dark:opacity-[0.2]"
          style={{
            background:
              'radial-gradient(circle, var(--color-signal) 0%, transparent 65%)',
          }}
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-48 -left-40 w-[34rem] h-[34rem] rounded-full opacity-[0.12] dark:opacity-[0.16]"
          style={{
            background:
              'radial-gradient(circle, var(--color-cool) 0%, transparent 65%)',
          }}
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse at center, transparent 58%, var(--color-base) 100%)',
          }}
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 right-0 w-[45%] overflow-hidden [mask-image:radial-gradient(ellipse_at_center,black_10%,transparent_72%)]"
          style={{
            backgroundImage:
              'radial-gradient(var(--color-muted) 0.6px, transparent 0.6px)',
            backgroundSize: '22px 22px',
            opacity: 0.16,
          }}
        />

        <div className="max-w-6xl mx-auto px-6 pt-14 sm:pt-20 pb-16 sm:pb-20 relative">
          <div className="grid lg:grid-cols-[1.08fr_0.92fr] gap-12 lg:gap-10 items-center">
            <div>
              <p className="font-mono text-xs text-signal tracking-wide uppercase mb-5 flex items-center gap-2">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-signal opacity-60" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-signal" />
                </span>
                AI FinOps for teams that ship
              </p>
              <h1 className="font-display text-4xl sm:text-5xl md:text-6xl font-semibold leading-[1.03] tracking-tight mb-6">
                Your LLM bill
                <br />
                is a{' '}
                <span className="relative inline-block">
                  <span className="relative z-10 bg-gradient-to-r from-[var(--color-signal)] to-[var(--color-cool)] bg-clip-text text-transparent">
                    routing problem.
                  </span>
                  <span
                    aria-hidden
                    className="absolute left-0 -bottom-1 h-[3px] w-full rounded-full bg-gradient-to-r from-[var(--color-signal)] to-[var(--color-cool)] opacity-40"
                  />
                </span>
              </h1>
              <p className="text-muted text-base leading-relaxed max-w-xl mb-5">
                Most requests do not need a frontier model. RouteWise scores how
                hard every request actually is, sends it to the cheapest model
                that can answer it, and gives you the budget controls to keep the
                saving.
              </p>
              <p className="font-mono text-[11px] text-muted leading-relaxed max-w-xl mb-8">
                The tier decision is made by a small ML model — not by asking
                another LLM. No extra tokens. Scoring stays under 20 ms.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <a
                  href="#scorer"
                  className="inline-flex items-center gap-2 bg-signal text-white font-semibold text-sm px-6 py-3 rounded-full hover:brightness-110 hover:shadow-card-hover shadow-card transition-all"
                >
                  Score a request free
                  <ArrowRight />
                </a>
                <Link
                  to="/calculator"
                  className="inline-flex items-center gap-2 font-mono text-xs text-primary bg-base border border-line rounded-full px-6 py-3 hover:border-signal/50 hover:shadow-card transition-all"
                >
                  See what your traffic costs
                </Link>
              </div>

              <div className="flex flex-wrap gap-x-6 gap-y-2 mt-8 font-mono text-[10px] text-muted">
                <span className="flex items-center gap-1.5">
                  <span className="w-1 h-1 rounded-full bg-cool" />
                  {SCORING.latencyClaim} to score
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-1 h-1 rounded-full bg-cool" />
                  {FRONTIER_VS_CHEAP.toFixed(1)}x cheaper tier
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-1 h-1 rounded-full bg-cool" />
                  {DATASETS.emma.trainRows.toLocaleString()} labelled queries
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-1 h-1 rounded-full bg-cool" />
                  BYOM per key
                </span>
              </div>
            </div>

            <HeroDecisionCard />
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------- problem */}
      <section className="border-b border-line">
        <div className="max-w-6xl mx-auto px-6 py-16 sm:py-20">
          <Reveal>
            <div className="max-w-2xl mb-12">
              <SectionLabel tone="danger">The bill nobody owns</SectionLabel>
              <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight">
                You are paying frontier prices for a routing decision nobody made.
              </h2>
              <p className="text-muted text-sm leading-relaxed mt-4">
                Pointing every request at the best model is the safe default, and
                the most expensive one. The work to separate easy from hard never
                happens, so the bill never moves.
              </p>
            </div>
          </Reveal>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[
              {
                n: '01',
                title: 'One model for everything',
                body: 'A greeting, a refund check, and a genuinely hard design question all get the same frontier model. Most of that capacity is wasted.',
              },
              {
                n: '02',
                title: 'Budgets live in a spreadsheet',
                body: 'No per-team cap, no per-key ceiling, no idea which feature is spending the money until the invoice lands.',
              },
              {
                n: '03',
                title: 'Cheap-only is a quality gamble',
                body: 'Switching everything to the smallest model cuts the bill and quietly cuts the answers. The hard requests are exactly the ones that show it.',
              },
            ].map((item, i) => (
              <Reveal key={item.title} delay={i * 60}>
                <div className="h-full bg-surface border border-line rounded-2xl shadow-card p-6">
                  <span className="font-mono text-[10px] text-danger mb-3 block">
                    {item.n}
                  </span>
                  <h3 className="font-display text-lg font-semibold tracking-tight mb-2">
                    {item.title}
                  </h3>
                  <p className="text-muted text-sm leading-relaxed">{item.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ----------------------------------------------------------- what it does */}
      <section className="border-b border-line bg-panel">
        <div className="max-w-6xl mx-auto px-6 py-16 sm:py-20">
          <Reveal>
            <div className="max-w-2xl mb-10">
              <SectionLabel tone="cool">What RouteWise does</SectionLabel>
              <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight">
                One control plane for cost, quality, and proof.
              </h2>
              <p className="text-muted text-sm leading-relaxed mt-4">
                Routing is the engine. The product is the layer that lets a team
                trust it: policy, budgets, keys, tags, and an audit trail.
              </p>
            </div>
          </Reveal>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {STEPS.map((step, i) => (
              <Reveal key={step.title} delay={i * 60}>
                <div className="h-full bg-surface border border-line rounded-2xl shadow-card p-5 flex flex-col">
                  <div className="flex items-center justify-between mb-5">
                    <span
                      className={`font-mono text-[10px] ${
                        step.tone === 'cool' ? 'text-cool' : 'text-signal'
                      }`}
                    >
                      {step.n}
                    </span>
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        step.tone === 'cool' ? 'bg-cool' : 'bg-signal'
                      }`}
                    />
                  </div>
                  <h3 className="font-display text-lg font-semibold tracking-tight mb-2">
                    {step.title}
                  </h3>
                  <p className="text-muted text-sm leading-relaxed">{step.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* -------------------------------------------------------------- scorer */}
      <section id="scorer" className="border-b border-line scroll-mt-20">
        <div className="max-w-6xl mx-auto px-6 py-16 sm:py-20">
          <Reveal>
            <div className="max-w-2xl mb-10">
              <SectionLabel>The engine</SectionLabel>
              <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight">
                Difficulty is predicted by a model — not by another model call.
              </h2>
              <p className="text-muted text-sm leading-relaxed mt-4">
                Every request gets a 0–10 difficulty score from a{' '}
                {SCORING.ensembleSize}-model {SCORING.label} ensemble trained on{' '}
                {DATASETS.emma.trainRows.toLocaleString()} labelled queries. It
                runs locally in {SCORING.latencyClaim} and spends zero provider
                tokens. Paste a real prompt below and watch it choose.
              </p>
            </div>
          </Reveal>

          <Reveal delay={60}>
            <LiveScorer />
          </Reveal>

          <div className="grid sm:grid-cols-3 gap-4 mt-6">
            {[
              {
                title: 'Built for routing',
                body: `Trained on ${DATASETS.emma.trainRows.toLocaleString()} Claude-labelled queries and ${DATASETS.support.trainRows.toLocaleString()} support tickets, not on a generic benchmark.`,
              },
              {
                title: 'Measured, not promised',
                body: `MAE ${EMMA_EVAL.mae.toFixed(3)} on ${EMMA_EVAL.holdoutRows.toLocaleString()} held-out labels. The dashboard shows the live number, not a marketing one.`,
              },
              {
                title: 'Context aware',
                body: 'Follow-ups are scored with the conversation transcript too, and the higher of the two scores wins. A short follow-up cannot hide a hard thread.',
              },
            ].map((card) => (
              <div
                key={card.title}
                className="bg-surface border border-line rounded-xl p-5"
              >
                <h3 className="font-display text-sm font-semibold mb-1.5">
                  {card.title}
                </h3>
                <p className="text-muted text-xs leading-relaxed">{card.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ----------------------------------------------------------- governance */}
      <section className="border-b border-line bg-panel">
        <div className="max-w-6xl mx-auto px-6 py-16 sm:py-20">
          <div className="grid lg:grid-cols-[0.95fr_1.05fr] gap-10 lg:gap-14 items-center">
            <Reveal>
              <div>
                <SectionLabel tone="cool">Governance</SectionLabel>
                <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight mb-4">
                  Routing saves the money. Governance keeps it saved.
                </h2>
                <p className="text-muted text-sm leading-relaxed mb-6">
                  A lower average bill is not a control system. RouteWise gives
                  every team a budget, every key a ceiling, and every request a
                  reason — so nobody has to choose between shipping and blowing
                  the quarter.
                </p>
                <ul className="space-y-3">
                  {[
                    'Team budgets with a cap, not a surprise invoice.',
                    'Per-key routing defaults and BYOM, set by the owner.',
                    'Request tags for feature-level spend, not guesswork.',
                    'An audit trail with tier, reason, policy, and real cost.',
                  ].map((line) => (
                    <li key={line} className="flex items-start gap-2.5 text-sm text-muted">
                      <Check />
                      {line}
                    </li>
                  ))}
                </ul>
                <div className="mt-7 flex flex-wrap gap-3">
                  <Link
                    to="/dashboard"
                    className="inline-flex items-center gap-2 bg-signal text-white font-semibold text-sm px-5 py-2.5 rounded-full hover:brightness-110 shadow-card transition-all"
                  >
                    Open the dashboard
                    <ArrowRight />
                  </Link>
                  <Link
                    to="/guide"
                    className="inline-flex items-center gap-2 font-mono text-xs text-primary bg-base border border-line rounded-full px-5 py-2.5 hover:border-signal/50 hover:shadow-card transition-all"
                  >
                    Read the guide
                  </Link>
                </div>
              </div>
            </Reveal>

            <Reveal delay={60}>
              <BudgetMock />
            </Reveal>
          </div>
        </div>
      </section>

      {/* ---------------------------------------------------------------- byom */}
      <section className="border-b border-line">
        <div className="max-w-6xl mx-auto px-6 py-16 sm:py-20">
          <div className="grid lg:grid-cols-[0.95fr_1.05fr] gap-10 lg:gap-14 items-center">
            <Reveal>
              <div>
                <SectionLabel>Bring your own model</SectionLabel>
                <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight mb-4">
                  Your models. Your keys. Your prices.
                </h2>
                <p className="text-muted text-sm leading-relaxed mb-6">
                  RouteWise does not force you onto our provider accounts. Point
                  any tier at any OpenAI-compatible endpoint — your provider, your
                  model, your negotiated price. The routing, budgets, and audit
                  trail stay exactly the same.
                </p>
                <ul className="space-y-3">
                  {[
                    'Per tier, per key: cheap, mid, and frontier can each use a different provider.',
                    'Credentials are encrypted server-side and returned only as a masked hint.',
                    'Switch providers and the stored credential is dropped — secrets never cross providers.',
                    'Precedence is explicit: request → key → account → server default.',
                  ].map((line) => (
                    <li key={line} className="flex items-start gap-2.5 text-sm text-muted">
                      <Check />
                      {line}
                    </li>
                  ))}
                </ul>
                <div className="mt-7 flex flex-wrap gap-3">
                  <Link
                    to="/guide#byom"
                    className="inline-flex items-center gap-2 bg-signal text-white font-semibold text-sm px-5 py-2.5 rounded-full hover:brightness-110 shadow-card transition-all"
                  >
                    BYOM setup guide
                    <ArrowRight />
                  </Link>
                  <Link
                    to="/dashboard"
                    className="inline-flex items-center gap-2 font-mono text-xs text-primary bg-base border border-line rounded-full px-5 py-2.5 hover:border-signal/50 hover:shadow-card transition-all"
                  >
                    Configure a key
                  </Link>
                </div>
                <p className="font-mono text-[10px] text-muted mt-5 leading-relaxed">
                  Because BYOM is per key, a support bot and a coding agent can use
                  completely different models under the same workspace budget.
                </p>
              </div>
            </Reveal>

            <Reveal delay={60}>
              <ByomMock />
            </Reveal>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------ dashboard */}
      <section className="border-b border-line bg-panel">
        <div className="max-w-6xl mx-auto px-6 py-16 sm:py-20">
          <Reveal>
            <div className="max-w-2xl mb-10">
              <SectionLabel tone="cool">The console</SectionLabel>
              <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight">
                A budget you can see while it is being spent.
              </h2>
              <p className="text-muted text-sm leading-relaxed mt-4">
                Keys, teams, caps, BYOM, and the reason behind every request. The
                owner console is where governance stops being a spreadsheet.
              </p>
            </div>
          </Reveal>

          <Reveal delay={60}>
            <DashboardMock />
          </Reveal>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-6">
            {[
              {
                title: 'One key per owner',
                body: 'A person or a service gets its own key, so spend and ceilings have a name attached.',
              },
              {
                title: 'Tightest cap wins',
                body: 'Team budgets and key ceilings are both enforced. The lower one decides the tier.',
              },
              {
                title: 'Edit without a deploy',
                body: 'Change a policy, ceiling, cache setting, or BYOM config from the console.',
              },
              {
                title: 'Owner-only admin',
                body: 'API keys authenticate traffic. They cannot open the dashboard or change governance.',
              },
            ].map((card) => (
              <div
                key={card.title}
                className="bg-surface border border-line rounded-xl p-5"
              >
                <h3 className="font-display text-sm font-semibold mb-1.5">
                  {card.title}
                </h3>
                <p className="text-muted text-xs leading-relaxed">{card.body}</p>
              </div>
            ))}
          </div>

          <p className="font-mono text-[10px] text-muted mt-5">
            Preview of the owner console. Sign in to see live keys, teams, and
            spend.
          </p>
        </div>
      </section>

      {/* -------------------------------------------------------------- policies */}
      <section className="border-b border-line">
        <div className="max-w-6xl mx-auto px-6 py-16 sm:py-20">
          <Reveal>
            <div className="max-w-2xl mb-10">
              <SectionLabel tone="cool">Policies</SectionLabel>
              <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight">
                Three policies. One score. Pick the risk you want.
              </h2>
              <p className="text-muted text-sm leading-relaxed mt-4">
                Same engine, different cuts. Start balanced, or use a policy
                trained on the shape of your traffic.
              </p>
            </div>
          </Reveal>

          <div className="grid md:grid-cols-3 gap-4">
            {POLICIES.map((policy, i) => (
              <Reveal key={policy.name} delay={i * 60}>
                <div className="h-full bg-surface border border-line rounded-2xl shadow-card p-6">
                  <div className="flex items-center justify-between gap-3 mb-4">
                    <span className="font-mono text-sm text-signal">
                      {policy.name}
                    </span>
                    <span className="font-mono text-[9px] uppercase tracking-wider text-muted border border-line rounded-full px-2 py-0.5">
                      {policy.label}
                    </span>
                  </div>
                  <p className="text-muted text-sm leading-relaxed">{policy.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------ features */}
      <section className="border-b border-line">
        <div className="max-w-6xl mx-auto px-6 py-16 sm:py-20">
          <Reveal>
            <div className="max-w-2xl mb-10">
              <SectionLabel>Beyond the router</SectionLabel>
              <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight">
                The unglamorous features that keep the saving.
              </h2>
              <p className="text-muted text-sm leading-relaxed mt-4">
                Routing is the headline. These are the parts that stop the bill
                from leaking back out through retries, repeats, and blind spots.
              </p>
            </div>
          </Reveal>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {EXTRA_FEATURES.map((feature, i) => (
              <Reveal key={feature.title} delay={i * 50}>
                <div className="h-full bg-surface border border-line rounded-2xl shadow-card p-5">
                  <span className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-line bg-panel/60 text-signal mb-4">
                    <FeatureGlyph name={feature.icon} />
                  </span>
                  <h3 className="font-display text-base font-semibold mb-1.5">
                    {feature.title}
                  </h3>
                  <p className="text-muted text-sm leading-relaxed">{feature.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------ comparison */}
      <section className="border-b border-line bg-panel">
        <div className="max-w-6xl mx-auto px-6 py-16 sm:py-20">
          <Reveal>
            <div className="max-w-2xl mb-10">
              <SectionLabel>Why not just switch models?</SectionLabel>
              <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight">
                Because the bill is not the only thing that breaks.
              </h2>
              <p className="text-muted text-sm leading-relaxed mt-4">
                Sending everything to a cheap model is a cost decision. RouteWise
                makes it a routing decision, with the quality and the controls
                still attached.
              </p>
            </div>
          </Reveal>

          <Reveal delay={60}>
            <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-card">
              <table className="w-full min-w-[720px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-line bg-base/50">
                    <th className="px-5 py-3 font-mono text-[10px] uppercase tracking-wider text-muted font-normal">
                      &nbsp;
                    </th>
                    <th className="px-5 py-3 font-mono text-[10px] uppercase tracking-wider text-muted font-normal">
                      One frontier model
                    </th>
                    <th className="px-5 py-3 font-mono text-[10px] uppercase tracking-wider text-muted font-normal">
                      Cheap model only
                    </th>
                    <th className="px-5 py-3 font-mono text-[10px] uppercase tracking-wider text-signal font-normal">
                      RouteWise
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {COMPARISON.map((row) => (
                    <tr key={row.label} className="border-b border-line/60 last:border-0">
                      <td className="px-5 py-4 text-xs text-primary font-medium whitespace-nowrap">
                        {row.label}
                      </td>
                      <td className="px-5 py-4 text-xs text-muted">{row.frontier}</td>
                      <td className="px-5 py-4 text-xs text-muted">{row.cheap}</td>
                      <td className="px-5 py-4 text-xs text-primary bg-signal/5">
                        {row.routewise}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Reveal>
        </div>
      </section>

      {/* ---------------------------------------------------------------- proof */}
      <section className="border-b border-line">
        <div className="max-w-6xl mx-auto px-6 py-16 sm:py-20">
          <Reveal>
            <div className="max-w-2xl mb-9">
              <SectionLabel tone="cool">Proof</SectionLabel>
              <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight">
                Not a wrapper. A trained, measured system.
              </h2>
            </div>
          </Reveal>

          <div className="grid grid-cols-2 lg:grid-cols-4 border border-line rounded-xl overflow-hidden bg-surface divide-x divide-y lg:divide-y-0 divide-line">
            {proof.map((stat) => (
              <div key={stat.label} className="p-5 md:p-6">
                <p className="font-display text-3xl font-bold text-signal num-tabular">
                  {stat.decimals ? (
                    EMMA_EVAL.mae.toFixed(3)
                  ) : (
                    <AnimatedCounter
                      value={stat.value}
                      suffix={stat.suffix || ''}
                      duration={1100}
                    />
                  )}
                </p>
                <p className="text-sm text-primary mt-1">{stat.label}</p>
                <p className="font-mono text-[10px] text-muted mt-1 leading-relaxed">
                  {stat.detail}
                </p>
              </div>
            ))}
          </div>

          <p className="font-mono text-[10px] text-muted mt-5 leading-relaxed max-w-3xl">
            {SAVINGS_PCT}% is the figure measured on our own logged traffic at a
            real mix; your number depends on how much of your traffic is genuinely
            hard. {EASY_BAND_AB_FOOTNOTE}
          </p>
        </div>
      </section>

      {/* ------------------------------------------------------------ integration */}
      <section className="border-b border-line bg-panel">
        <div className="max-w-6xl mx-auto px-6 py-16 sm:py-20">
          <div className="grid lg:grid-cols-[0.85fr_1.15fr] gap-10 lg:gap-14 items-center">
            <Reveal>
              <div>
                <SectionLabel>Integration</SectionLabel>
                <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight mb-4">
                  Keep your client. Change one line.
                </h2>
                <p className="text-muted text-sm leading-relaxed mb-6">
                  RouteWise speaks the OpenAI wire format, so streaming, tools,
                  retries, and your existing error handling keep working. Point
                  the base URL at the router and ship.
                </p>
                <ul className="space-y-2.5">
                  {[
                    'No SDK and no new dependency.',
                    'Force a tier any time with model="cheap", "mid", or "frontier".',
                    'Every request returns the tier, the reason, and the real cost.',
                  ].map((line) => (
                    <li key={line} className="flex items-start gap-2.5 text-sm text-muted">
                      <Check />
                      {line}
                    </li>
                  ))}
                </ul>
              </div>
            </Reveal>

            <Reveal delay={60}>
              <CodeBlock />
            </Reveal>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------------ faq */}
      <section className="border-b border-line">
        <div className="max-w-4xl mx-auto px-6 py-16 sm:py-20">
          <Reveal>
            <div className="max-w-2xl mb-9">
              <SectionLabel tone="cool">Straight answers</SectionLabel>
              <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight">
                The questions a good engineer asks first.
              </h2>
            </div>
          </Reveal>

          <div className="space-y-3">
            {FAQ.map((item, i) => (
              <Reveal key={item.q} delay={i * 40}>
                <details className="group bg-surface border border-line rounded-xl px-5 py-4 open:shadow-card transition-shadow">
                  <summary className="flex items-center justify-between gap-4 cursor-pointer list-none">
                    <span className="text-sm font-medium text-primary">{item.q}</span>
                    <span className="font-mono text-muted group-open:rotate-45 transition-transform shrink-0">
                      +
                    </span>
                  </summary>
                  <p className="text-sm text-muted leading-relaxed mt-3 pr-6">
                    {item.a}
                  </p>
                </details>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------------------------------------------------------- close */}
      <section className="relative overflow-hidden bg-panel">
        <div
          aria-hidden
          className="pointer-events-none absolute -top-32 left-1/2 -translate-x-1/2 w-[44rem] h-[28rem] rounded-full opacity-10 dark:opacity-15"
          style={{
            background:
              'radial-gradient(ellipse, var(--color-cool) 0%, transparent 70%)',
          }}
        />
        <div className="max-w-6xl mx-auto px-6 py-20 sm:py-24 text-center relative">
          <p className="font-mono text-xs text-signal tracking-wide uppercase mb-4 flex items-center justify-center gap-2">
            <span className="w-1 h-4 rounded-full bg-signal" />
            The next invoice is optional
          </p>
          <h2 className="font-display text-3xl md:text-4xl font-semibold mb-4 text-primary">
            Cut the bill. Keep the answers that matter.
          </h2>
          <p className="text-muted text-sm max-w-lg mx-auto mb-8">
            Score your own traffic, set a budget, and watch every routing decision
            land with a reason attached.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <a
              href="#scorer"
              className="inline-flex items-center gap-2 bg-signal text-white font-semibold text-sm px-6 py-3 rounded-full hover:brightness-110 hover:shadow-card-hover shadow-card transition-all"
            >
              Score a request
              <ArrowRight />
            </a>
            <Link
              to="/get-started"
              className="inline-flex items-center gap-2 font-mono text-xs text-primary bg-base border border-line rounded-full px-6 py-3 hover:border-signal/50 hover:shadow-card transition-all"
            >
              Get started
            </Link>
            <Link
              to="/metrics"
              className="inline-flex items-center gap-2 font-mono text-xs text-muted bg-base border border-line rounded-full px-6 py-3 hover:border-signal/50 hover:text-primary hover:shadow-card transition-all"
            >
              See live metrics
            </Link>
          </div>
        </div>
      </section>
    </>
  )
}
