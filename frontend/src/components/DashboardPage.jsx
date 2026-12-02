import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabase'
import { API_BASE } from '../config'
import { fetchLogs, fetchLogDetail, fetchAnalytics, fetchTeams, fetchProviders, simulateRouting, describeRequestError } from '../api'
import RequestLogs from './RequestLogs'
import CostAnalytics from './CostAnalytics'
import ApiPlayground from './ApiPlayground'
import TeamsTab from './TeamsTab'
import TagExplorer from './TagExplorer'
import SavingsReport from './SavingsReport'
import LabelingQueue from './LabelingQueue'
import HealthPage from './HealthPage'

async function authHeaders() {
  const { data: { session } } = await supabase.auth.getSession()
  return {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${session?.access_token}`,
  }
}

const ALERT_TYPES = [
  { value: 'daily_spend', label: 'Daily Spend', unit: '$', placeholder: '1.00', hint: 'Alert when daily spend exceeds this amount in USD' },
  { value: 'error_rate', label: 'Error Rate', unit: '%', placeholder: '5', hint: 'Alert when error rate exceeds this % in the last hour' },
  { value: 'latency', label: 'Avg Latency', unit: 'ms', placeholder: '3000', hint: 'Alert when average latency exceeds this in the last hour' },
  { value: 'spend_spike', label: 'Spend Spike', unit: '% above baseline', placeholder: '100', hint: 'Alert when last-hour spend exceeds baseline hourly spend by this percent (baseline = prior 23h avg).' },
  { value: 'spend_anomaly', label: 'Spend Anomaly', unit: '% above 7-day baseline', placeholder: '150', hint: 'Alert when any key or team spends this much above its own 7-day daily average over the last 24h. Catches one runaway key even when the account total looks normal.' },
  { value: 'budget_forecast', label: 'Budget Forecast', unit: 'days runway', placeholder: '7', hint: 'Alert when a key or team monthly budget is already over cap, projected to exceed it, or will run out within this many days.' },
]

// A key's cap state, in the same three colours the rest of the dashboard uses.
const BUDGET_CHIP = {
  ok: 'text-cool bg-cool/10 border-cool/30',
  warning: 'text-signal bg-signal/10 border-signal/30',
  exhausted: 'text-danger bg-danger/10 border-danger/30',
}

const POLICY_SHORT = {
  generic: 'emma (general)',
  '3tier': 'lisa (support 3-tier)',
  '2tier': 'kate (support 2-tier)',
}

// The policies are named after their models, so every place the user picks one
// shows the name plus one line saying what it is for.
const POLICY_CHOICES = [
  {
    value: '',
    name: 'auto',
    desc: 'account default',
    title: 'Use whatever the account setting and the request say.',
  },
  {
    value: 'generic',
    name: 'emma',
    desc: 'general chat · 3 tiers',
    title: 'emma: general-purpose routing. Cheap, mid or frontier depending on difficulty.',
  },
  {
    value: '3tier',
    name: 'lisa',
    desc: 'support · 3 tiers',
    title: 'lisa: customer support with a mid band, so mid-difficulty tickets stay on a cheaper model.',
  },
  {
    value: '2tier',
    name: 'kate',
    desc: 'support · 2 tiers',
    title: 'kate: customer support without a mid band - cheap below the cut, frontier above it.',
  },
]

const BYOM_TIERS = [
  { value: 'cheap', label: 'cheap' },
  { value: 'mid', label: 'mid' },
  { value: 'frontier', label: 'frontier' },
]

// Stable identity so the editor is not rebuilt by unrelated parent renders.
const EMPTY_BYOM = {}

function emptyByomRows() {
  return Object.fromEntries(
    BYOM_TIERS.map(({ value }) => [
      value,
      { enabled: false, provider: '', model_id: '', api_key: '', price_in: '', price_out: '' },
    ])
  )
}

function byomRowsFromSummary(byom) {
  const rows = emptyByomRows()
  BYOM_TIERS.forEach(({ value }) => {
    const saved = byom?.[value]
    if (!saved) return
    rows[value] = {
      enabled: true,
      provider: saved.provider || '',
      model_id: saved.model_id || '',
      api_key: '',
      price_in: saved.price_per_m_input ?? '',
      price_out: saved.price_per_m_output ?? '',
    }
  })
  return rows
}

// PUT replaces the whole config, so a disabled tier must be sent as null.
function buildByomPayload(rows) {
  const payload = {}
  BYOM_TIERS.forEach(({ value }) => {
    const row = rows[value]
    if (!row.enabled || !row.provider || !row.model_id.trim()) {
      payload[value] = null
      return
    }
    const entry = { provider: row.provider, model_id: row.model_id.trim() }
    const secret = row.api_key.trim()
    if (secret) entry.api_key = secret
    const priceIn = String(row.price_in).trim()
    const priceOut = String(row.price_out).trim()
    if (priceIn !== '') entry.price_per_m_input = Number(priceIn)
    if (priceOut !== '') entry.price_per_m_output = Number(priceOut)
    payload[value] = entry
  })
  return payload
}

function byomSummaryText(byom) {
  const configured = BYOM_TIERS.filter(({ value }) => byom?.[value])
  if (configured.length === 0) return null
  return configured
    .map(({ value }) => `${value} ${byom[value].provider}/${byom[value].model_id}`)
    .join(' · ')
}

// A tier whose stored credential no longer decrypts still reads as configured
// in the summary, but routing ignores it. These two checks make that visible
// instead of leaving a saved-but-inactive tier looking fine.
function byomBrokenTiers(byom) {
  return BYOM_TIERS.filter(({ value }) => {
    const tier = byom?.[value]
    return tier && tier.has_api_key && tier.credential_ok === false
  }).map(({ value }) => value)
}

function byomKeylessTiers(byom) {
  return BYOM_TIERS.filter(({ value }) => {
    const tier = byom?.[value]
    return tier && tier.provider !== 'ollama' && !tier.has_api_key
  }).map(({ value }) => value)
}

// Used only when /providers cannot be reached. Without it the editor renders an
// empty dropdown, which silently makes BYOM impossible to configure.
const PROVIDER_FALLBACK = [
  ['groq', 'Groq'],
  ['openrouter', 'OpenRouter'],
  ['openai', 'OpenAI'],
  ['anthropic', 'Anthropic'],
  ['gemini', 'Gemini'],
  ['deepseek', 'DeepSeek'],
  ['perplexity', 'Perplexity'],
  ['mistral', 'Mistral'],
  ['xai', 'xAI'],
  ['ollama', 'Ollama'],
]

function describeDetail(payload) {
  const detail = payload?.detail
  if (Array.isArray(detail)) return detail[0]?.msg || 'invalid input'
  return detail || 'request failed'
}

// A tier row with its own provider, model and credential. The credential is
// write-only: the API returns a hint, and a blank field keeps the saved one.
function ByomEditor({ providers, initial, onChange }) {
  const [rows, setRows] = useState(() => byomRowsFromSummary(initial))

  // Publish the starting point too, so saving an untouched editor rewrites the
  // current config instead of sending an empty (clear-everything) map.
  useEffect(() => {
    onChange(buildByomPayload(rows))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function update(tier, field, value) {
    const next = { ...rows, [tier]: { ...rows[tier], [field]: value } }
    setRows(next)
    onChange(buildByomPayload(next))
  }

  const providerOptions = Object.keys(providers || {}).length
    ? Object.entries(providers)
    : PROVIDER_FALLBACK
  const incomplete = BYOM_TIERS.filter(
    ({ value }) => rows[value].enabled && (!rows[value].provider || !rows[value].model_id.trim())
  ).map(({ value }) => value)
  const fieldClass = 'bg-surface border border-line rounded-md px-2 py-1.5 font-mono text-[11px] text-primary placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-signal/50'

  return (
    <div className="flex flex-col gap-2">
      {BYOM_TIERS.map(({ value, label }) => {
        const row = rows[value]
        const saved = initial?.[value]
        const savedHint = saved?.api_key_masked
        const savedUnreadable = Boolean(saved?.has_api_key && saved?.credential_ok === false)
        return (
          <div key={value} className="rounded-lg border border-line bg-base p-2.5">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={row.enabled}
                onChange={(e) => update(value, 'enabled', e.target.checked)}
                className="accent-[var(--color-signal)]"
              />
              <span className="font-mono text-[10px] uppercase tracking-wide text-primary">{label}</span>
              <span className="font-mono text-[9px] text-muted">override this tier</span>
            </label>
            {savedUnreadable && (
              <p className="font-mono text-[9px] text-danger mt-1.5 leading-relaxed">
                saved credential can&apos;t be decrypted (the server encryption key changed) —
                re-enter the provider key or this tier falls back to the account model.
              </p>
            )}
            {row.enabled && (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2 mt-2">
                <select
                  value={row.provider}
                  onChange={(e) => update(value, 'provider', e.target.value)}
                  className={fieldClass}
                >
                  <option value="">Provider…</option>
                  {providerOptions.map(([slug, info]) => (
                    <option key={slug} value={slug}>{info.label || slug}</option>
                  ))}
                </select>
                <input
                  value={row.model_id}
                  onChange={(e) => update(value, 'model_id', e.target.value)}
                  placeholder="model id"
                  className={fieldClass}
                />
                <input
                  type="password"
                  autoComplete="off"
                  value={row.api_key}
                  onChange={(e) => update(value, 'api_key', e.target.value)}
                  placeholder={
                    savedUnreadable
                      ? 're-enter the provider key'
                      : savedHint
                        ? `saved ${savedHint} - blank keeps it`
                        : 'provider key'
                  }
                  className={fieldClass}
                />
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={row.price_in}
                    onChange={(e) => update(value, 'price_in', e.target.value)}
                    placeholder="in $/M"
                    title="Optional. Used to cost requests against your model; the price table fills it in when the model is known."
                    className={`${fieldClass} min-w-0 w-1/2`}
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={row.price_out}
                    onChange={(e) => update(value, 'price_out', e.target.value)}
                    placeholder="out $/M"
                    title="Optional output price per million tokens."
                    className={`${fieldClass} min-w-0 w-1/2`}
                  />
                </div>
              </div>
            )}
          </div>
        )
      })}
      {incomplete.length > 0 && (
        <p className="font-mono text-[9px] text-danger leading-relaxed">
          {incomplete.join(', ')} {incomplete.length === 1 ? 'is' : 'are'} ticked but missing a
          provider or model id — {incomplete.length === 1 ? 'it' : 'they'} will not be saved.
        </p>
      )}
      <p className="font-mono text-[9px] text-muted leading-relaxed">
        Encrypted at rest and never shown again. Leave the key blank to keep the saved one.
        Uncheck every tier and save to remove BYOM.
      </p>
    </div>
  )
}

function describeBudget(budget) {
  if (!budget || budget.state === 'unlimited') return null
  if (budget.state === 'exhausted') {
    return { text: 'budget exhausted · routing cheap', cls: BUDGET_CHIP.exhausted }
  }
  if (budget.state === 'warning') {
    return { text: `${budget.percent_used}% of budget used`, cls: BUDGET_CHIP.warning }
  }
  return { text: `${budget.percent_used}% of budget used`, cls: BUDGET_CHIP.ok }
}

function StatTile({ label, value, hint, accent = 'text-muted' }) {
  return (
    <div className="rounded-xl border border-line bg-base/60 px-4 py-3.5">
      <div className="flex items-center gap-1.5">
        <span className={`h-1.5 w-1.5 rounded-full bg-current ${accent}`} aria-hidden />
        <p className="font-mono text-[10px] uppercase tracking-wide text-muted">{label}</p>
      </div>
      <p className="font-display text-2xl font-semibold mt-1.5 text-primary">{value}</p>
      <p className="font-mono text-[10px] text-muted mt-0.5 truncate">{hint}</p>
    </div>
  )
}

function summarizeBudget(keys) {
  const states = keys.map((k) => k.budget?.state).filter((s) => s && s !== 'unlimited')
  const exhausted = states.filter((s) => s === 'exhausted').length
  const warning = states.filter((s) => s === 'warning').length
  if (exhausted > 0) {
    return {
      label: 'Exhausted',
      hint: `${exhausted} ${exhausted === 1 ? 'key is' : 'keys are'} routing cheap`,
      accent: 'text-danger',
    }
  }
  if (warning > 0) {
    return {
      label: 'Warning',
      hint: `${warning} ${warning === 1 ? 'key is' : 'keys are'} past 80%`,
      accent: 'text-signal',
    }
  }
  if (states.length === 0) {
    return { label: 'Unlimited', hint: 'no caps set yet', accent: 'text-muted' }
  }
  return {
    label: 'On track',
    hint: `${states.length} ${states.length === 1 ? 'key' : 'keys'} under cap`,
    accent: 'text-cool',
  }
}

const TAB_META = {
  overview: {
    eyebrow: 'FinOps console',
    title: 'Workspace overview',
    sub: 'Spend, budget health and the routing decisions behind them.',
  },
  keys: {
    eyebrow: 'Access',
    title: 'API keys',
    sub: 'One key per person or service. Caps are optional; exhausted keys keep working.',
  },
  teams: {
    eyebrow: 'Governance',
    title: 'Teams',
    sub: 'Shared monthly budgets. The tightest cap decides which tier answers.',
  },
  analytics: {
    eyebrow: 'Cost',
    title: 'Analytics',
    sub: 'Where the money went, and what routing saved.',
  },
  health: {
    eyebrow: 'Ops',
    title: 'Provider health',
    sub: 'Circuit breaker state, key pools, and every failover in one timeline.',
  },
  tags: {
    eyebrow: 'Cost',
    title: 'Feature & team costs',
    sub: 'Spend, cache, latency, and tier mix per feature tag.',
  },
  savings: {
    eyebrow: 'Report',
    title: 'Savings report',
    sub: 'A shareable summary of what routing saved over a window.',
  },
  labeling: {
    eyebrow: 'Quality',
    title: 'Labeling queue',
    sub: 'Review requests and record the tier they should have used.',
  },
  replay: {
    eyebrow: 'What-if',
    title: 'Policy replay',
    sub: 'Replay your traffic or sample prompts through another policy before you change it.',
  },
  logs: {
    eyebrow: 'Audit',
    title: 'Request logs',
    sub: 'Every request, the tier it used and why it was downgraded.',
  },
  playground: {
    eyebrow: 'Try it',
    title: 'Playground',
    sub: 'Send a live query and watch the router pick a tier.',
  },
  alerts: {
    eyebrow: 'Ops',
    title: 'Alerts',
    sub: 'Webhooks for spend, error rate and latency thresholds.',
  },
}

function Panel({ title, action, children, className = '' }) {
  return (
    <section className={`rounded-2xl border border-line bg-surface shadow-card ${className}`}>
      <div className="flex items-center justify-between gap-3 px-4 sm:px-5 pt-4 pb-3 border-b border-line/70">
        <h2 className="font-display text-sm font-semibold text-primary">{title}</h2>
        {action}
      </div>
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  )
}

function PanelLink({ onClick, children }) {
  return (
    <button
      onClick={onClick}
      className="font-mono text-[10px] text-muted hover:text-signal transition-colors"
    >
      {children}
    </button>
  )
}

function KeySwitcher({ keys, selectedKeyId, onChange, mask }) {
  if (keys.length < 2) return null
  return (
    <label className="flex items-center gap-2 font-mono text-[10px] text-muted">
      key
      <select
        value={selectedKeyId || ''}
        onChange={(e) => onChange(Number(e.target.value))}
        className="bg-base border border-line rounded px-2 py-1 text-[10px] text-primary font-mono focus:outline-none focus:ring-1 focus:ring-signal/50"
      >
        {keys.map((k) => (
          <option key={k.id} value={k.id}>{k.name} ({mask(k.key)})</option>
        ))}
      </select>
    </label>
  )
}

function TeamBudgetBar({ team }) {
  const hasCap = team.monthly_budget_usd != null
  const pct = Math.min(100, Math.max(0, Number(team.percent_used) || 0))
  const tone =
    team.state === 'exhausted'
      ? 'bg-danger'
      : team.state === 'warning'
        ? 'bg-signal'
        : 'bg-cool'
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <p className="font-body text-xs text-primary truncate">{team.name}</p>
        <p className="font-mono text-[10px] text-muted shrink-0">
          ${Number(team.spent_this_month || 0).toFixed(2)}
          {hasCap ? ` / $${Number(team.monthly_budget_usd).toFixed(2)}` : ' spent'}
        </p>
      </div>
      <div className="mt-1.5 h-1.5 rounded-full bg-line overflow-hidden">
        <div
          className={`h-full rounded-full ${hasCap ? tone : 'bg-muted/40'}`}
          style={{ width: `${hasCap ? pct : 0}%` }}
        />
      </div>
      <p className="font-mono text-[10px] text-muted mt-1">
        {hasCap
          ? team.state === 'exhausted'
            ? `${pct}% · cap exhausted, routing cheap`
            : `${pct}% used · ${team.key_count} ${team.key_count === 1 ? 'key' : 'keys'}`
          : `${team.key_count} ${team.key_count === 1 ? 'key' : 'keys'} · no cap`}
      </p>
    </div>
  )
}

function SetupStep({ done, title, body }) {
  return (
    <div className="flex items-start gap-3">
      <span
        className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border font-mono text-[10px] ${
          done ? 'border-cool/40 bg-cool/10 text-cool' : 'border-line text-muted'
        }`}
      >
        {done ? '✓' : '·'}
      </span>
      <div className="min-w-0">
        <p className={`font-body text-xs ${done ? 'text-muted' : 'text-primary'}`}>{title}</p>
        <p className="font-mono text-[10px] text-muted mt-0.5">{body}</p>
      </div>
    </div>
  )
}

function BudgetControl({ label, suffix, value, editing, draft, saving, onStart, onChange, onSave, onCancel }) {
  if (editing) {
    return (
      <div className="flex items-center gap-2">
        <input
          type="number"
          min="0"
          step="0.01"
          autoFocus
          value={draft}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onSave()
            if (e.key === 'Escape') onCancel()
          }}
          placeholder="blank = no limit"
          className="w-36 bg-surface border border-line rounded px-2 py-1 font-mono text-xs text-primary focus:outline-none focus:ring-1 focus:ring-signal/50"
        />
        <button
          onClick={onSave}
          disabled={saving}
          className="font-mono text-[10px] px-2 py-1 rounded border border-signal/50 text-signal hover:bg-signal/10 transition disabled:opacity-50"
        >
          {saving ? 'saving…' : 'save'}
        </button>
        <button
          onClick={onCancel}
          className="font-mono text-[10px] px-2 py-1 rounded border border-line text-muted hover:text-primary transition"
        >
          cancel
        </button>
      </div>
    )
  }
  return (
    <button
      onClick={onStart}
      title={`Set a ${label} spend cap for this key`}
      className="font-mono text-[10px] text-muted hover:text-signal transition text-left"
    >
      {value == null
        ? `${label} budget: none — set one`
        : `${label} budget: $${value.toFixed(2)}${suffix} — edit`}
    </button>
  )
}

const REPLAY_SAMPLE = [
  'What is the capital of France?',
  'Summarize this support ticket in one sentence: my package was marked delivered, but it never arrived.',
  'Design a multi-region rate limiter that stays correct during partitions, and explain the trade-offs.',
]

function money(v) {
  if (v == null || !Number.isFinite(Number(v))) return '—'
  const n = Number(v)
  if (Math.abs(n) >= 1) return `$${n.toFixed(2)}`
  return `$${n.toFixed(4)}`
}

function ReplayTab({ apiKey }) {
  const [source, setSource] = useState('logs')
  const [limit, setLimit] = useState(100)
  const [policy, setPolicy] = useState('generic')
  const [threshold, setThreshold] = useState(1.0)
  const [maxTier, setMaxTier] = useState('')
  const [queriesText, setQueriesText] = useState(REPLAY_SAMPLE.join('\n'))
  const [running, setRunning] = useState(false)
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null)

  async function run() {
    setRunning(true)
    setError(null)
    try {
      const payload = {
        source,
        limit: Number(limit) || 100,
        policy,
        threshold: Number(threshold),
        max_tier: maxTier || null,
      }
      if (source === 'queries') {
        payload.queries = queriesText.split('\n').map((q) => q.trim()).filter(Boolean)
      }
      const data = await simulateRouting(payload, apiKey)
      setResult(data)
    } catch (e) {
      setError(describeRequestError(e))
    } finally {
      setRunning(false)
    }
  }

  const rows = result?.rows || []
  const summary = result?.summary

  return (
    <div className="space-y-4">
      <Panel title="Replay setup" action={<span className="font-mono text-[10px] text-muted">no LLM calls</span>}>
        <div className="grid grid-cols-1 lg:grid-cols-[1.1fr_0.9fr] gap-4">
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {['logs', 'queries'].map((s) => (
                <button
                  key={s}
                  onClick={() => setSource(s)}
                  className={`font-mono text-[10px] uppercase tracking-wider px-3 py-1.5 rounded-full border transition ${source === s ? 'border-signal bg-signal/10 text-signal' : 'border-line text-muted hover:text-primary'}`}
                >
                  {s === 'logs' ? 'Replay logs' : 'Sample prompts'}
                </button>
              ))}
            </div>
            {source === 'logs' ? (
              <label className="block">
                <span className="font-mono text-[10px] text-muted block mb-1">Recent requests to replay</span>
                <input type="number" min="1" max="500" value={limit} onChange={(e) => setLimit(e.target.value)} className="w-40 bg-base border border-line rounded-lg px-3 py-2 text-sm text-primary focus:outline-none focus:border-signal" />
              </label>
            ) : (
              <label className="block">
                <span className="font-mono text-[10px] text-muted block mb-1">One prompt per line</span>
                <textarea value={queriesText} onChange={(e) => setQueriesText(e.target.value)} rows={6} className="w-full bg-base border border-line rounded-lg px-3 py-2 text-sm text-primary focus:outline-none focus:border-signal resize-y" />
              </label>
            )}
            <p className="font-mono text-[10px] text-muted leading-relaxed">
              Replay uses the real difficulty scorer and policy cuts. It estimates cost from the tier's configured prices. It does not call an LLM, and it does not reproduce live cache hits or provider failures.
            </p>
          </div>

          <div className="space-y-3">
            <label className="block">
              <span className="font-mono text-[10px] text-muted block mb-1">Policy</span>
              <select value={policy} onChange={(e) => setPolicy(e.target.value)} className="w-full bg-base border border-line rounded-lg px-3 py-2 text-sm text-primary focus:outline-none focus:border-signal">
                <option value="generic">emma · generic</option>
                <option value="3tier">lisa · 3tier support</option>
                <option value="2tier">kate · 2tier support</option>
              </select>
            </label>
            <label className="block">
              <span className="font-mono text-[10px] text-muted block mb-1">Sensitivity threshold ({Number(threshold).toFixed(2)})</span>
              <input type="range" min="0" max="2" step="0.1" value={threshold} onChange={(e) => setThreshold(e.target.value)} disabled={policy !== 'generic'} className="w-full" />
              <span className="font-mono text-[9px] text-muted">Only emma/generic uses the threshold slider.</span>
            </label>
            <label className="block">
              <span className="font-mono text-[10px] text-muted block mb-1">Max tier ceiling</span>
              <select value={maxTier} onChange={(e) => setMaxTier(e.target.value)} className="w-full bg-base border border-line rounded-lg px-3 py-2 text-sm text-primary focus:outline-none focus:border-signal">
                <option value="">No ceiling</option>
                <option value="cheap">cheap only</option>
                <option value="mid">up to mid</option>
                <option value="frontier">up to frontier</option>
              </select>
            </label>
            <button onClick={run} disabled={running} className="inline-flex items-center gap-2 bg-signal text-white font-semibold text-sm px-5 py-2.5 rounded-lg hover:brightness-110 transition disabled:opacity-50">
              {running ? 'Replaying…' : 'Run replay'}
            </button>
            {error && <p className="font-mono text-[10px] text-danger">{error}</p>}
          </div>
        </div>
      </Panel>

      {summary && (
        <>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            <StatTile label="Projected cost" value={money(summary.projected_cost_usd)} hint={summary.actual_cost_usd != null ? `actual ${money(summary.actual_cost_usd)}` : 'sample prompts'} accent="text-signal" />
            <StatTile label="Vs frontier" value={money(summary.saved_vs_frontier_usd)} hint={`${summary.savings_vs_frontier_pct}% saved`} accent="text-cool" />
            <StatTile label="Tier changes" value={summary.tier_changes} hint={`${summary.escalations} up / ${summary.deescalations} down`} accent={summary.escalations > 0 ? 'text-signal' : 'text-muted'} />
            <StatTile label="Requests replayed" value={summary.requests} hint={summary.max_tier ? `ceiling ${summary.max_tier}` : 'no ceiling'} />
          </div>

          <Panel title="Projected tier mix">
            <div className="flex flex-wrap gap-3">
              {['cheap', 'mid', 'frontier'].map((tier) => (
                <div key={tier} className="rounded-xl border border-line bg-base/60 px-4 py-3 min-w-[120px]">
                  <p className="font-mono text-[9px] uppercase tracking-wider text-muted">{tier}</p>
                  <p className="font-display text-2xl font-bold text-primary num-tabular">{summary.projected_tier_counts?.[tier] || 0}</p>
                </div>
              ))}
            </div>
          </Panel>

          <Panel title="Replay rows" action={<span className="font-mono text-[10px] text-muted">{rows.length} rows</span>}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-line font-mono text-[9px] uppercase tracking-wider text-muted">
                    <th className="px-2 py-2 font-normal">query</th>
                    <th className="px-2 py-2 font-normal">score</th>
                    <th className="px-2 py-2 font-normal">actual</th>
                    <th className="px-2 py-2 font-normal">projected</th>
                    <th className="px-2 py-2 font-normal text-right">actual $</th>
                    <th className="px-2 py-2 font-normal text-right">projected $</th>
                    <th className="px-2 py-2 font-normal text-right">delta</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 50).map((row) => {
                    const delta = row.actual_cost_usd == null ? null : row.projected_cost_usd - row.actual_cost_usd
                    return (
                      <tr key={row.id} className="border-b border-line/50 last:border-0 align-top">
                        <td className="px-2 py-2 text-xs text-primary max-w-[360px]"><div className="line-clamp-2">{row.query}</div></td>
                        <td className="px-2 py-2 font-mono text-[10px] text-muted num-tabular">{row.difficulty_score?.toFixed(2)}</td>
                        <td className="px-2 py-2 font-mono text-[10px] text-muted">{row.actual_tier || '—'}</td>
                        <td className="px-2 py-2 font-mono text-[10px] text-primary">
                          {row.projected_tier}
                          {row.changed ? <span className="ml-1 text-signal">changed</span> : null}
                          {row.capped_by_max_tier ? <span className="ml-1 text-muted">capped</span> : null}
                        </td>
                        <td className="px-2 py-2 font-mono text-[10px] text-muted text-right num-tabular">{money(row.actual_cost_usd)}</td>
                        <td className="px-2 py-2 font-mono text-[10px] text-primary text-right num-tabular">{money(row.projected_cost_usd)}</td>
                        <td className={`px-2 py-2 font-mono text-[10px] text-right num-tabular ${delta == null ? 'text-muted' : delta > 0 ? 'text-danger' : delta < 0 ? 'text-cool' : 'text-muted'}`}>
                          {delta == null ? '—' : `${delta > 0 ? '+' : ''}${money(delta).replace('$', '$')}`}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      )}

      {!summary && !running && (
        <Panel title="What this is good for">
          <div className="grid sm:grid-cols-3 gap-3">
            {[
              ['Policy changes', 'See how many requests would move tiers before changing emma/lisa/kate in production.'],
              ['Budget caps', 'Test a max-tier ceiling and see the cost/quality tradeoff on real traffic.'],
              ['Sales proof', 'Turn “routing saves money” into a concrete before/after replay.'],
            ].map(([title, body]) => (
              <div key={title} className="rounded-xl border border-line bg-base/50 p-4">
                <p className="font-display text-sm font-semibold text-primary mb-1">{title}</p>
                <p className="text-xs text-muted leading-relaxed">{body}</p>
              </div>
            ))}
          </div>
        </Panel>
      )}
    </div>
  )
}

function AlertsTab() {
  const [alerts, setAlerts] = useState([])
  const [loading, setLoading] = useState(true)
  const [alertType, setAlertType] = useState('daily_spend')
  const [threshold, setThreshold] = useState('')
  const [webhookUrl, setWebhookUrl] = useState('')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState(null)
  const [success, setSuccess] = useState(null)
  const [confirmingAlert, setConfirmingAlert] = useState(null)
  const [testingAlert, setTestingAlert] = useState(null)
  const [testResults, setTestResults] = useState({})
  const [history, setHistory] = useState([])

  useEffect(() => { loadAlerts(); loadHistory() }, [])

  async function loadAlerts() {
    setLoading(true)
    try {
      const headers = await authHeaders()
      const res = await fetch(`${API_BASE}/alerts`, { headers })
      if (!res.ok) throw new Error('Failed to load alert rules')
      setAlerts(await res.json())
    } catch (e) {
      setError(describeRequestError(e))
    } finally {
      setLoading(false)
    }
  }

  async function loadHistory() {
    try {
      const headers = await authHeaders()
      const res = await fetch(`${API_BASE}/alerts/history?limit=20`, { headers })
      if (!res.ok) return
      setHistory(await res.json())
    } catch {
      // The feed is supplementary; a failure here must not hide the rules.
    }
  }

  async function handleCreate(e) {
    e.preventDefault()
    if (!threshold || !webhookUrl) return
    setCreating(true)
    setError(null)
    setSuccess(null)
    const headers = await authHeaders()
    const res = await fetch(`${API_BASE}/alerts`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ alert_type: alertType, threshold: parseFloat(threshold), webhook_url: webhookUrl }),
    })
    if (res.ok) {
      setThreshold('')
      setWebhookUrl('')
      setSuccess('Alert created.')
      loadAlerts()
    } else {
      const err = await res.json().catch(() => ({}))
      setError(err.detail || 'Failed to create alert')
    }
    setCreating(false)
  }

  async function handleDelete(id) {
    if (confirmingAlert !== id) {
      setConfirmingAlert(id)
      setTimeout(() => setConfirmingAlert((current) => (current === id ? null : current)), 4000)
      return
    }
    try {
      const headers = await authHeaders()
      const res = await fetch(`${API_BASE}/alerts/${id}`, { method: 'DELETE', headers })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.detail || 'Failed to delete alert')
      }
      setAlerts((prev) => prev.filter((a) => a.id !== id))
      setConfirmingAlert(null)
    } catch (e) {
      setError(describeRequestError(e))
    }
  }

  async function handleTest(id) {
    setTestingAlert(id)
    setTestResults((prev) => ({ ...prev, [id]: null }))
    try {
      const headers = await authHeaders()
      const res = await fetch(`${API_BASE}/alerts/${id}/test`, { method: 'POST', headers })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.detail || 'Test failed')
      setTestResults((prev) => ({ ...prev, [id]: body }))
      loadHistory()
    } catch (e) {
      setTestResults((prev) => ({ ...prev, [id]: { delivered: false, error: describeRequestError(e) } }))
    } finally {
      setTestingAlert(null)
    }
  }

  const selectedType = ALERT_TYPES.find((t) => t.value === alertType)

  return (
    <div>
      <p className="text-muted text-sm mb-8">
        Get notified via webhook when cost, error rate, latency, a spend spike, a per-key spend anomaly, or a budget forecast crosses a threshold.
        Works with Slack, Discord, or any HTTP endpoint.
      </p>

      <form onSubmit={handleCreate} className="bg-surface border border-line rounded-xl shadow-card p-5 mb-8 flex flex-col gap-4">
        <p className="font-mono text-[10px] text-muted uppercase tracking-wide">New alert rule</p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="flex flex-col gap-1">
            <label className="font-mono text-[10px] text-muted">Alert type</label>
            <select
              value={alertType}
              onChange={(e) => setAlertType(e.target.value)}
              className="bg-surface border border-line rounded-lg px-3 py-2.5 font-mono text-xs text-primary focus:outline-none focus:ring-1 focus:ring-signal/50"
            >
              {ALERT_TYPES.map((t) => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label className="font-mono text-[10px] text-muted">Threshold ({selectedType?.unit})</label>
            <input
              type="number"
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
              placeholder={selectedType?.placeholder}
              min="0"
              step="any"
              className="bg-surface border border-line rounded-lg px-3 py-2.5 font-mono text-xs text-primary placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-signal/50"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label className="font-mono text-[10px] text-muted">Webhook URL (https://)</label>
            <input
              type="url"
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder="https://hooks.slack.com/..."
              className="bg-surface border border-line rounded-lg px-3 py-2.5 font-mono text-xs text-primary placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-signal/50"
            />
          </div>
        </div>

        {selectedType && (
          <p className="font-mono text-[10px] text-muted">{selectedType.hint}</p>
        )}

        {error && <p className="font-mono text-xs text-danger">{error}</p>}
        {success && <p className="font-mono text-xs text-cool">{success}</p>}

        <button
          type="submit"
          disabled={creating || !threshold || !webhookUrl}
          className="self-start bg-signal text-white font-semibold text-xs px-5 py-2.5 rounded-lg hover:brightness-110 transition disabled:opacity-50"
        >
          {creating ? 'Creating…' : 'Create alert'}
        </button>
      </form>

      <div className="space-y-3">
        {loading ? (
          <div className="py-4 flex flex-col gap-3">
            {[1, 2].map((i) => <div key={i} className="h-14 bg-line rounded-xl animate-pulse" />)}
          </div>
        ) : alerts.length === 0 ? (
          <p className="font-mono text-xs text-muted py-8">No alert rules yet.</p>
        ) : (
          alerts.map((a) => {
            const type = ALERT_TYPES.find((t) => t.value === a.alert_type)
            return (
              <div key={a.id} className="group flex items-center justify-between gap-4 bg-surface border border-line rounded-xl shadow-card px-4 py-4 hover:border-signal/30 transition-colors">
                <div className="flex-1 min-w-0">
                  <p className="font-body text-sm font-medium">{type?.label} &gt; {a.threshold}{type?.unit}</p>
                  <p className="font-mono text-[10px] text-muted truncate">{a.webhook_url}</p>
                  {a.last_fired_at && (
                    <p className="font-mono text-[10px] text-signal">last fired {new Date(a.last_fired_at).toLocaleString()}</p>
                  )}
                  {testResults[a.id] && (
                    <p className={`font-mono text-[10px] ${testResults[a.id].delivered ? 'text-cool' : 'text-danger'}`}>
                      {testResults[a.id].delivered
                        ? 'test delivered'
                        : `test failed: ${testResults[a.id].error || 'unknown error'}`}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => handleTest(a.id)}
                    disabled={testingAlert === a.id}
                    className="font-mono text-[10px] px-3 py-1.5 rounded border border-signal/40 text-signal hover:bg-signal/10 transition disabled:opacity-50"
                  >
                    {testingAlert === a.id ? 'testing…' : 'test'}
                  </button>
                  <button
                    onClick={() => handleDelete(a.id)}
                    className="font-mono text-[10px] px-3 py-1.5 rounded border border-danger/40 text-danger hover:bg-danger/10 transition"
                  >
                    {confirmingAlert === a.id ? 'confirm delete' : 'delete'}
                  </button>
                </div>
              </div>
            )
          })
        )}
      </div>

      <div className="mt-10">
        <p className="font-mono text-[10px] text-muted uppercase tracking-wide mb-3">Recent alert activity</p>
        {history.length === 0 ? (
          <p className="font-mono text-xs text-muted py-4">No alerts have fired yet.</p>
        ) : (
          <div className="space-y-2">
            {history.map((h) => {
              const type = ALERT_TYPES.find((t) => t.value === h.alert_type)
              return (
                <div key={h.id} className="bg-surface border border-line rounded-xl shadow-card px-4 py-3">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`font-mono text-[10px] px-1.5 py-0.5 rounded-md border ${h.delivered ? 'text-cool border-cool/30 bg-cool/10' : 'text-danger border-danger/30 bg-danger/10'}`}>
                      {h.delivered ? 'delivered' : 'failed'}
                    </span>
                    <span className="font-mono text-[10px] text-muted">{type?.label || h.alert_type}</span>
                    {h.is_test && (
                      <span className="font-mono text-[10px] text-muted border border-line px-1.5 py-0.5 rounded-md">test</span>
                    )}
                    <span className="font-mono text-[10px] text-muted ml-auto">
                      {h.fired_at ? new Date(h.fired_at).toLocaleString() : ''}
                    </span>
                  </div>
                  <p className="font-body text-xs text-primary mt-1">{h.message || 'Alert fired'}</p>
                  {!h.delivered && h.error && (
                    <p className="font-mono text-[10px] text-danger mt-1">{h.error}</p>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

export default function DashboardPage() {
  const [keys, setKeys] = useState([])
  const [teams, setTeams] = useState([])
  const [keyName, setKeyName] = useState('')
  const [newKey, setNewKey] = useState(null)
  const [loadingKeys, setLoadingKeys] = useState(true)
  const [creating, setCreating] = useState(false)
  const [revoking, setRevoking] = useState(null)
  const [keyBudget, setKeyBudget] = useState('')
  const [keyMonthlyBudget, setKeyMonthlyBudget] = useState('')
  const [keyTeamId, setKeyTeamId] = useState('')
  const [keyPolicy, setKeyPolicy] = useState('')
  const [keyMaxTier, setKeyMaxTier] = useState('')
  const [keyThreshold, setKeyThreshold] = useState('')
  const [keyCache, setKeyCache] = useState(true)
  const [showByomForm, setShowByomForm] = useState(false)
  const [keyByom, setKeyByom] = useState({})
  const [providers, setProviders] = useState({})
  const [editingByomId, setEditingByomId] = useState(null)
  const [byomDraft, setByomDraft] = useState({})
  const [savingByom, setSavingByom] = useState(false)
  const [editingBudget, setEditingBudget] = useState(null)
  const [budgetDraft, setBudgetDraft] = useState('')
  const [savingBudget, setSavingBudget] = useState(false)
  const [editingRouting, setEditingRouting] = useState(null)
  const [routingDraft, setRoutingDraft] = useState({ policy: '', maxTier: '', threshold: '', cache: true })
  const [savingRouting, setSavingRouting] = useState(false)
  const [error, setError] = useState(null)
  const [teamsError, setTeamsError] = useState(null)
  const [copiedId, setCopiedId] = useState(null)
  const [confirmingRevoke, setConfirmingRevoke] = useState(null)
  const [activeTab, setActiveTab] = useState('overview')
  const [selectedKeyId, setSelectedKeyId] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const [lastUpdated, setLastUpdated] = useState(null)
  const [refreshToken, setRefreshToken] = useState(0)

  useEffect(() => {
    refreshAll()
    fetchProviders().then(setProviders).catch(() => {})
  }, [])

  useEffect(() => {
    if (keys.length > 0 && !selectedKeyId) {
      setSelectedKeyId(keys[0].id)
    }
  }, [keys])

  async function loadTeams() {
    try {
      setTeams(await fetchTeams())
      setTeamsError(null)
    } catch (e) {
      setTeamsError(describeRequestError(e))
    }
  }

  async function loadKeys() {
    setLoadingKeys(true)
    try {
      const headers = await authHeaders()
      const res = await fetch(`${API_BASE}/keys`, { headers })
      if (!res.ok) throw new Error('Failed to load API keys')
      setKeys(await res.json())
    } catch (e) {
      setError(describeRequestError(e))
    } finally {
      setLoadingKeys(false)
    }
  }

  async function refreshAll() {
    setRefreshing(true)
    try {
      await Promise.all([loadKeys(), loadTeams()])
      setRefreshToken((v) => v + 1)
      setLastUpdated(new Date().toLocaleTimeString())
    } finally {
      setRefreshing(false)
    }
  }

  async function handleCreate(e) {
    e.preventDefault()
    if (!keyName.trim()) return
    setCreating(true)
    setError(null)
    setNewKey(null)
    const headers = await authHeaders()
    // Blank means unlimited; anything typed must be a real non-negative number.
    const body = { name: keyName.trim() }
    for (const [field, raw] of [['daily_budget_usd', keyBudget], ['monthly_budget_usd', keyMonthlyBudget]]) {
      const trimmed = raw.trim()
      if (trimmed === '') continue
      const parsed = Number(trimmed)
      if (!Number.isFinite(parsed) || parsed < 0) {
        setError('Budgets must be zero or greater')
        setCreating(false)
        return
      }
      body[field] = parsed
    }
    if (keyTeamId !== '') body.team_id = Number(keyTeamId)
    if (keyPolicy) body.default_policy = keyPolicy
    if (keyMaxTier) body.max_tier = keyMaxTier
    if (keyThreshold.trim() !== '') {
      const parsed = Number(keyThreshold)
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 2) {
        setError('Routing sensitivity must be between 0 and 2')
        setCreating(false)
        return
      }
      body.default_threshold = parsed
    }
    body.cache_enabled = keyCache
    const res = await fetch(`${API_BASE}/keys`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    })
    if (res.ok) {
      const data = await res.json()
      // BYOM is a second write because it lives in its own table and can hold
      // credentials; a failure here must not hide the key that was created.
      if (Object.values(keyByom || {}).some(Boolean)) {
        const byomRes = await fetch(`${API_BASE}/keys/${data.id}/byom`, {
          method: 'PUT',
          headers,
          body: JSON.stringify(keyByom),
        })
        if (!byomRes.ok) {
          const err = await byomRes.json().catch(() => ({}))
          setError(`Key created, but BYOM was not saved: ${describeDetail(err)}`)
        }
      }
      setNewKey(data.key)
      setKeyName('')
      setKeyBudget('')
      setKeyMonthlyBudget('')
      setKeyTeamId('')
      setKeyPolicy('')
      setKeyMaxTier('')
      setKeyThreshold('')
      setKeyCache(true)
      setShowByomForm(false)
      setKeyByom({})
      loadKeys()
      loadTeams()
    } else {
      const err = await res.json().catch(() => ({}))
      setError(err.detail || 'Failed to create key')
    }
    setCreating(false)
  }

  async function saveByom(keyId) {
    setSavingByom(true)
    setError(null)
    const headers = await authHeaders()
    const res = await fetch(`${API_BASE}/keys/${keyId}/byom`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(byomDraft),
    })
    if (res.ok) {
      setEditingByomId(null)
      setByomDraft({})
      loadKeys()
    } else {
      const err = await res.json().catch(() => ({}))
      setError(`BYOM was not saved: ${describeDetail(err)}`)
    }
    setSavingByom(false)
  }

  function startEditBudget(k, field) {
    setEditingBudget(`${k.id}:${field}`)
    setBudgetDraft(k[field] == null ? '' : String(k[field]))
  }

  async function saveBudget(id, field) {
    const trimmed = budgetDraft.trim()
    let value = null
    if (trimmed !== '') {
      const parsed = Number(trimmed)
      if (!Number.isFinite(parsed) || parsed < 0) {
        setError('Budget must be zero or greater')
        return
      }
      value = parsed
    }
    setSavingBudget(true)
    setError(null)
    const headers = await authHeaders()
    const res = await fetch(`${API_BASE}/keys/${id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ [field]: value }),
    })
    if (res.ok) {
      const updated = await res.json()
      setKeys((prev) => prev.map((k) => (k.id === id ? updated : k)))
      setEditingBudget(null)
      setBudgetDraft('')
    } else {
      const err = await res.json().catch(() => ({}))
      setError(err.detail || 'Failed to update budget')
    }
    setSavingBudget(false)
  }

  function startEditRouting(k) {
    setRoutingDraft({
      policy: k.default_policy || '',
      maxTier: k.max_tier || '',
      threshold: k.default_threshold == null ? '' : String(k.default_threshold),
      cache: k.cache_enabled !== false,
    })
    setEditingRouting(editingRouting === k.id ? null : k.id)
    setError(null)
  }

  async function saveRouting(id) {
    const body = {
      default_policy: routingDraft.policy || null,
      max_tier: routingDraft.maxTier || null,
      cache_enabled: routingDraft.cache,
    }
    if (routingDraft.threshold.trim() !== '') {
      const parsed = Number(routingDraft.threshold)
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 2) {
        setError('Routing sensitivity must be between 0 and 2')
        return
      }
      body.default_threshold = parsed
    } else {
      body.default_threshold = null
    }
    setSavingRouting(true)
    setError(null)
    try {
      const headers = await authHeaders()
      const res = await fetch(`${API_BASE}/keys/${id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.detail || 'Failed to update routing defaults')
      }
      const updated = await res.json()
      setKeys((prev) => prev.map((k) => (k.id === id ? updated : k)))
      setEditingRouting(null)
    } catch (e) {
      setError(describeRequestError(e))
    } finally {
      setSavingRouting(false)
    }
  }

  async function assignTeam(id, teamId) {
    setError(null)
    const headers = await authHeaders()
    const res = await fetch(`${API_BASE}/keys/${id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ team_id: teamId === '' ? null : Number(teamId) }),
    })
    if (res.ok) {
      const updated = await res.json()
      setKeys((prev) => prev.map((k) => (k.id === id ? updated : k)))
      loadTeams()
    } else {
      const err = await res.json().catch(() => ({}))
      setError(err.detail || 'Failed to move key')
    }
  }

  async function handleRevoke(id) {
    if (confirmingRevoke !== id) {
      setConfirmingRevoke(id)
      setTimeout(() => setConfirmingRevoke((current) => (current === id ? null : current)), 4000)
      return
    }
    const safeId = Math.floor(Number(id))
    if (!Number.isFinite(safeId) || safeId <= 0) return
    setRevoking(id)
    setError(null)
    try {
      const headers = await authHeaders()
      const res = await fetch(`${API_BASE}/keys/${safeId}`, { method: 'DELETE', headers })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.detail || 'Failed to revoke key')
      }
      setKeys((prev) => prev.filter((k) => k.id !== id))
      if (selectedKeyId === id) setSelectedKeyId(keys.find((k) => k.id !== id)?.id || null)
      setConfirmingRevoke(null)
    } catch (e) {
      setError(describeRequestError(e))
    } finally {
      setRevoking(null)
    }
  }

  function copyKey(key, id = 'new') {
    navigator.clipboard.writeText(key).then(() => {
      setCopiedId(id)
      setTimeout(() => setCopiedId((current) => (current === id ? null : current)), 2000)
    }).catch(() => {
      setError('Could not copy — check the browser clipboard permission')
    })
  }

  function maskKey(key) {
    if (!key || key.length < 16) return key
    return key.slice(0, 8) + '...' + key.slice(-4)
  }

  const selectedKey = keys.find((k) => k.id === selectedKeyId)
  const hasKeys = keys.length > 0
  const monthSpend = keys.reduce((sum, k) => sum + (Number(k.spent_this_month) || 0), 0)
  const budgetSummary = summarizeBudget(keys)
  const budgetedTeams = teams.filter((t) => t.monthly_budget_usd != null).length
  const cappedTeams = teams.filter((t) => t.state === 'exhausted').length

  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'keys', label: 'API keys', count: keys.length },
    { id: 'teams', label: 'Teams', count: teams.length },
    ...(hasKeys ? [
      { id: 'playground', label: 'Playground' },
      { id: 'analytics', label: 'Analytics' },
      { id: 'health', label: 'Provider health' },
      { id: 'tags', label: 'Tags' },
      { id: 'savings', label: 'Savings report' },
      { id: 'replay', label: 'Replay' },
      { id: 'logs', label: 'Request logs' },
      { id: 'labeling', label: 'Labeling' },
      { id: 'alerts', label: 'Alerts' },
    ] : []),
  ]
  const meta = TAB_META[activeTab] || TAB_META.overview

  return (
    <div className="mx-auto max-w-[1440px] px-4 sm:px-6 py-6 sm:py-10">
      <div className="flex flex-col lg:flex-row gap-5 lg:gap-6">
        {/* Persistent workspace nav, the way a console is usually laid out */}
        <aside className="lg:w-60 xl:w-64 shrink-0">
          <div className="lg:sticky lg:top-24 space-y-3">
            <div className="rounded-2xl border border-line bg-surface shadow-card p-3.5">
              <div className="flex items-center gap-2.5 px-1">
                <span className="grid h-9 w-9 place-items-center rounded-xl border border-signal/30 bg-signal/10 font-display text-base font-semibold text-signal">
                  R
                </span>
                <div className="min-w-0">
                  <p className="font-display text-sm font-semibold leading-tight text-primary truncate">RouteWise</p>
                  <p className="font-mono text-[10px] text-muted">FinOps console</p>
                </div>
              </div>
              <nav aria-label="Dashboard sections" className="mt-3.5 flex lg:flex-col gap-1 overflow-x-auto pb-1 lg:pb-0">
                {tabs.map((tab) => {
                  const on = activeTab === tab.id
                  return (
                    <button
                      key={tab.id}
                      onClick={() => setActiveTab(tab.id)}
                      aria-current={on ? 'page' : undefined}
                      className={`flex items-center justify-between gap-2 whitespace-nowrap rounded-lg border px-3 py-2 font-body text-[13px] transition-colors ${
                        on
                          ? 'border-signal/25 bg-signal/10 text-signal'
                          : 'border-transparent text-muted hover:bg-panel hover:text-primary'
                      }`}
                    >
                      <span>{tab.label}</span>
                      {tab.count != null && (
                        <span className={`font-mono text-[10px] ${on ? 'text-signal' : 'text-muted'}`}>{tab.count}</span>
                      )}
                    </button>
                  )
                })}
              </nav>
            </div>

            <div className="hidden lg:block rounded-2xl border border-line bg-panel p-4">
              <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Spend this month</p>
              <p className="font-display text-2xl font-semibold text-primary mt-1">${monthSpend.toFixed(2)}</p>
              <p className="font-mono text-[10px] text-muted mt-0.5">
                {keys.length} {keys.length === 1 ? 'key' : 'keys'} · UTC month
              </p>
              <div className="mt-3 flex items-start gap-1.5">
                <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-current ${budgetSummary.accent}`} aria-hidden />
                <p className={`font-mono text-[10px] leading-relaxed ${budgetSummary.accent}`}>
                  {budgetSummary.label} — {budgetSummary.hint}
                </p>
              </div>
              <div className="mt-4 flex flex-col gap-1.5">
                <Link to="/guide" className="font-mono text-[10px] text-muted hover:text-signal transition-colors">Read the guide →</Link>
                <Link to="/models" className="font-mono text-[10px] text-muted hover:text-signal transition-colors">Model pricing →</Link>
              </div>
            </div>
          </div>
        </aside>

        <main className="flex-1 min-w-0">
          <header className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0">
              <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-signal">{meta.eyebrow}</p>
              <h1 className="font-display text-2xl sm:text-3xl font-semibold text-primary mt-1.5">{meta.title}</h1>
              <p className="text-muted text-sm mt-1.5 max-w-2xl">{meta.sub}</p>
            </div>
            <div className="flex flex-col items-start gap-1.5 sm:items-end shrink-0">
              <p className="font-mono text-[10px] text-muted">
                {lastUpdated ? `Updated ${lastUpdated}` : 'Loading workspace…'}
              </p>
              <div className="flex flex-wrap gap-2">
                {activeTab !== 'keys' && (
                  <button
                    onClick={() => setActiveTab('keys')}
                    className="inline-flex items-center bg-signal text-white font-semibold text-xs px-4 py-2.5 rounded-lg hover:brightness-110 shadow-card transition"
                  >
                    New key
                  </button>
                )}
                <button
                  onClick={refreshAll}
                  disabled={refreshing}
                  title="Reload keys, teams, spend and logs"
                  className="inline-flex items-center gap-1.5 font-mono text-xs text-primary bg-surface border border-line px-4 py-2.5 rounded-lg hover:border-signal/50 hover:shadow-card transition disabled:opacity-50"
                >
                  <span aria-hidden="true" className={refreshing ? 'inline-block animate-spin' : ''}>↻</span>
                  {refreshing ? 'Refreshing…' : 'Refresh'}
                </button>
                <Link
                  to="/playground"
                  className="inline-flex items-center font-mono text-xs text-primary bg-surface border border-line px-4 py-2.5 rounded-lg hover:border-signal/50 hover:shadow-card transition"
                >
                  Playground
                </Link>
              </div>
            </div>
          </header>

          {activeTab === 'overview' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
                <StatTile
                  label="API keys"
                  value={keys.length}
                  hint={hasKeys ? `${keys.filter((k) => k.team_id).length} attached to a team` : 'create one to start'}
                  accent={hasKeys ? 'text-cool' : 'text-muted'}
                />
                <StatTile
                  label="Teams"
                  value={teams.length}
                  hint={
                    cappedTeams > 0
                      ? `${cappedTeams} ${cappedTeams === 1 ? 'budget is' : 'budgets are'} exhausted`
                      : teams.length > 0
                        ? `${budgetedTeams} with monthly caps`
                        : 'no shared budgets yet'
                  }
                  accent={cappedTeams > 0 ? 'text-danger' : teams.length > 0 ? 'text-cool' : 'text-muted'}
                />
                <StatTile
                  label="Spend this month"
                  value={`$${monthSpend.toFixed(2)}`}
                  hint="sum of key spend, UTC month"
                  accent={monthSpend > 0 ? 'text-signal' : 'text-muted'}
                />
                <StatTile
                  label="Budget health"
                  value={budgetSummary.label}
                  hint={budgetSummary.hint}
                  accent={budgetSummary.accent}
                />
              </div>

              <div className="grid gap-4 xl:grid-cols-3">
                <div className="xl:col-span-2 space-y-4">
                  <Panel
                    title="Spend & routing"
                    action={
                      <KeySwitcher
                        keys={keys}
                        selectedKeyId={selectedKeyId}
                        onChange={setSelectedKeyId}
                        mask={maskKey}
                      />
                    }
                  >
                    {hasKeys && selectedKey ? (
                      <CostAnalytics key={`overview:${selectedKey.id}:${refreshToken}`} apiKey={selectedKey.key} />
                    ) : (
                      <div className="space-y-4">
                        <div className="space-y-3">
                          <SetupStep done={keys.length > 0} title="Create an API key" body="One key per person or service." />
                          <SetupStep done={teams.length > 0} title="Create a team with a monthly budget" body="Every key under it shares the cap." />
                          <SetupStep done={monthSpend > 0} title="Send your first request" body="Spend, savings and routing reasons land here." />
                        </div>
                        <button
                          onClick={() => setActiveTab('keys')}
                          className="font-mono text-[10px] px-3 py-1.5 rounded border border-signal/40 text-signal hover:bg-signal/10 transition"
                        >
                          Create a key
                        </button>
                      </div>
                    )}
                  </Panel>

                  <Panel
                    title="Recent requests"
                    action={hasKeys ? <PanelLink onClick={() => setActiveTab('logs')}>View all</PanelLink> : null}
                  >
                    {hasKeys ? (
                      <RequestLogs key={`overview-logs:${selectedKey?.id}:${refreshToken}`} apiKey={selectedKey?.key} showTitle={false} />
                    ) : (
                      <p className="font-mono text-[11px] text-muted py-4">
                        Nothing routed yet. Each request appears here with the tier used and the budget reason behind it.
                      </p>
                    )}
                  </Panel>
                </div>

                <div className="space-y-4">
                  <Panel
                    title="Budget by team"
                    action={<PanelLink onClick={() => setActiveTab('teams')}>{teams.length > 0 ? 'Manage' : 'Create'}</PanelLink>}
                  >
                    {teams.length === 0 ? (
                      <p className="font-mono text-[11px] text-muted leading-relaxed">
                        No teams yet. A team is the monthly budget bucket your keys share, so one number covers everyone under it.
                      </p>
                    ) : (
                      <div className="space-y-3.5">
                        {teams.slice(0, 4).map((team) => <TeamBudgetBar key={team.id} team={team} />)}
                        {teams.length > 4 && (
                          <PanelLink onClick={() => setActiveTab('teams')}>+{teams.length - 4} more teams</PanelLink>
                        )}
                      </div>
                    )}
                  </Panel>

                  <Panel title="Keys" action={<PanelLink onClick={() => setActiveTab('keys')}>Manage</PanelLink>}>
                    {keys.length === 0 ? (
                      <p className="font-mono text-[11px] text-muted">No keys yet.</p>
                    ) : (
                      <div className="space-y-2.5">
                        {keys.slice(0, 4).map((k) => (
                          <div key={k.id} className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-body text-xs text-primary truncate">{k.name}</p>
                              <p className="font-mono text-[10px] text-muted truncate">
                                {k.team_name || 'no team'} · ${Number(k.spent_this_month || 0).toFixed(2)}
                              </p>
                            </div>
                            <span
                              className={`font-mono text-[9px] px-1.5 py-0.5 rounded border shrink-0 ${
                                k.budget?.state === 'exhausted'
                                  ? BUDGET_CHIP.exhausted
                                  : k.budget?.state === 'warning'
                                    ? BUDGET_CHIP.warning
                                    : 'border-line text-muted'
                              }`}
                            >
                              {k.budget?.state === 'exhausted'
                                ? 'cheap'
                                : k.budget?.state === 'warning'
                                  ? `${k.budget.percent_used}%`
                                  : 'ok'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </Panel>

                  <Panel title="Quickstart">
                    <pre className="font-mono text-[10px] leading-relaxed text-muted bg-base border border-line rounded-lg p-3 overflow-x-auto whitespace-pre">{`curl ${API_BASE}/route \\
  -H "Authorization: Bearer $ROUTEWISE_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"query":"summarise this ticket"}'`}</pre>
                    <p className="font-mono text-[10px] text-muted mt-2 leading-relaxed">
                      OpenAI clients: point <span className="text-primary">base_url</span> at{' '}
                      <span className="text-primary">{API_BASE}/v1</span>.
                    </p>
                  </Panel>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'keys' && (
        <>
          <p className="text-muted text-sm mb-8">
            Use these keys in the <code className="font-mono text-xs bg-line px-1.5 py-0.5 rounded">Authorization: Bearer &lt;key&gt;</code> header when calling <code className="font-mono text-xs bg-line px-1.5 py-0.5 rounded">/route</code>.
            A key can belong to a team, carry optional daily and monthly caps, hold its own routing policy,
            tier ceiling, sensitivity and cache switch, and bring its own provider and model per tier.
            When a cap is exhausted the key keeps working on the cheap tier.
          </p>

          {/* Create key */}
          <div className="rounded-xl border border-line bg-panel/40 p-4 sm:p-5 mb-8">
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
              <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Create a key</p>
              <p className="font-mono text-[10px] text-muted">caps optional · exhausted keys keep working</p>
            </div>
            <form onSubmit={handleCreate} className="flex flex-wrap gap-3">
            <input
              type="text"
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
              placeholder="Key name (e.g. my-app)"
              className="flex-1 min-w-[12rem] bg-surface border border-line rounded-lg px-4 py-3 font-body text-sm placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-signal/50 focus:border-signal shadow-card"
            />
            <input
              type="number"
              min="0"
              step="0.01"
              value={keyBudget}
              onChange={(e) => setKeyBudget(e.target.value)}
              placeholder="Daily budget $ (optional)"
              title="Once this key's spend today passes the cap, the router forces it to the cheap tier. Leave blank for no cap."
              className="w-full sm:w-48 bg-surface border border-line rounded-lg px-4 py-3 font-mono text-sm placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-signal/50 focus:border-signal shadow-card"
            />
            <input
              type="number"
              min="0"
              step="0.01"
              value={keyMonthlyBudget}
              onChange={(e) => setKeyMonthlyBudget(e.target.value)}
              placeholder="Monthly budget $ (optional)"
              title="A cap just for this key, inside its team budget. Leave blank to inherit only the team's cap."
              className="w-full sm:w-48 bg-surface border border-line rounded-lg px-4 py-3 font-mono text-sm placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-signal/50 focus:border-signal shadow-card"
            />
            <select
              value={keyTeamId}
              onChange={(e) => setKeyTeamId(e.target.value)}
              title="Keys inherit the team's monthly budget and use its name as the default spend tag."
              className="w-full sm:w-48 bg-surface border border-line rounded-lg px-3 py-3 font-mono text-sm text-primary focus:outline-none focus:ring-2 focus:ring-signal/50 focus:border-signal shadow-card"
            >
              <option value="">No team</option>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>{team.name}</option>
              ))}
            </select>

            {/* Routing defaults make the key a profile, not just a spend cap. */}
            <div className="w-full rounded-lg border border-line bg-surface/70 p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2.5">
                <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Routing defaults</p>
                <p className="font-mono text-[10px] text-muted">optional · a request can override them</p>
              </div>
              <div className="flex flex-col gap-1">
                <span className="font-mono text-[10px] text-muted">Policy</span>
                <div className="grid grid-cols-2 xl:grid-cols-4 gap-2">
                  {POLICY_CHOICES.map((p) => {
                    const selected = keyPolicy === p.value
                    return (
                      <button
                        key={p.name}
                        type="button"
                        onClick={() => setKeyPolicy(p.value)}
                        aria-pressed={selected}
                        title={p.title}
                        className={`text-left rounded-lg border px-2.5 py-2 transition ${
                          selected
                            ? 'border-signal bg-signal/10'
                            : 'border-line bg-base hover:border-signal/40'
                        }`}
                      >
                        <span className="block font-mono text-xs text-primary">{p.name}</span>
                        <span className="block font-mono text-[9px] text-muted leading-tight mt-0.5">
                          {p.desc}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mt-2.5">
                <label className="flex flex-col gap-1">
                  <span className="font-mono text-[10px] text-muted">Max tier</span>
                  <select
                    value={keyMaxTier}
                    onChange={(e) => setKeyMaxTier(e.target.value)}
                    title="A ceiling this key can never route above, even if a request asks for a bigger model."
                    className="bg-base border border-line rounded-lg px-2.5 py-2 font-mono text-xs text-primary focus:outline-none focus:ring-1 focus:ring-signal/50"
                  >
                    <option value="">No ceiling</option>
                    <option value="cheap">Cheap only</option>
                    <option value="mid">Up to mid</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-mono text-[10px] text-muted">Sensitivity</span>
                  <input
                    type="number"
                    min="0"
                    max="2"
                    step="0.1"
                    value={keyThreshold}
                    onChange={(e) => setKeyThreshold(e.target.value)}
                    placeholder="1.0 default"
                    title="0.0 sends more traffic to cheap, 2.0 sends more to frontier. Range 0-2."
                    className="bg-base border border-line rounded-lg px-2.5 py-2 font-mono text-xs text-primary placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-signal/50"
                  />
                </label>
                <label className="flex items-start gap-2 rounded-lg border border-line bg-base px-2.5 py-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={keyCache}
                    onChange={(e) => setKeyCache(e.target.checked)}
                    className="mt-0.5 accent-[var(--color-signal)]"
                  />
                  <span className="min-w-0">
                    <span className="block font-mono text-[10px] text-primary">Response cache</span>
                    <span className="block font-mono text-[9px] text-muted leading-tight mt-0.5">
                      off = every call hits a model
                    </span>
                  </span>
                </label>
              </div>
            </div>

            {/* BYOM: the key can call the customer's own model on any tier. */}
            <div className="w-full rounded-lg border border-line bg-surface/70 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Bring your own model</p>
                  <p className="font-mono text-[10px] text-muted mt-1">
                    optional · overrides these tiers for every client using the key · encrypted at rest
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowByomForm((open) => !open)}
                  className="font-mono text-[10px] px-3 py-1.5 rounded border border-line text-muted hover:text-primary hover:border-signal/50 transition"
                >
                  {showByomForm ? 'hide' : 'configure'}
                </button>
              </div>
              {showByomForm && (
                <div className="mt-3">
                  <ByomEditor providers={providers} initial={EMPTY_BYOM} onChange={setKeyByom} />
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={creating}
              className="bg-signal text-white font-semibold text-sm px-5 py-3 rounded-lg hover:brightness-110 transition disabled:opacity-50 whitespace-nowrap"
            >
              {creating ? 'Creating…' : 'Generate key'}
            </button>
            </form>
          </div>

          {error && <p className="font-mono text-xs text-danger mb-4">{error}</p>}

          {/* Newly created key — show once */}
          {newKey && (
            <div className="border border-signal/40 bg-signal/5 rounded-xl p-4 mb-8 shadow-card">
              <p className="font-mono text-[10px] text-signal uppercase tracking-wide mb-2">Copy it now — the list only shows a masked version</p>
              <div className="flex items-center gap-3">
                <code className="font-mono text-xs text-primary break-all flex-1">{newKey}</code>
                <button
                  onClick={() => copyKey(newKey)}
                  className="font-mono text-[10px] px-3 py-1.5 rounded border border-line text-muted hover:text-primary hover:border-signal/50 transition shrink-0"
                >
                  {copiedId === 'new' ? 'copied ✓' : 'copy'}
                </button>
              </div>
            </div>
          )}

          {/* Key list */}
          <div className="space-y-3">
            {loadingKeys ? (
              <div className="py-8 flex flex-col gap-3">
                {[1, 2].map((i) => (
                  <div key={i} className="h-14 bg-line rounded-xl animate-pulse" />
                ))}
              </div>
            ) : keys.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line bg-panel/50 px-6 py-10 text-center">
                <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-signal mb-2">No keys yet</p>
                <p className="font-display text-lg font-semibold text-primary">Create your first key above</p>
                <p className="text-muted text-sm mt-2 max-w-md mx-auto">
                  Point any OpenAI client at this workspace, or call <code className="font-mono text-xs bg-line px-1.5 py-0.5 rounded">/route</code> directly.
                  Spend and budget state fill in as soon as traffic starts.
                </p>
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  <Link
                    to="/playground"
                    className="inline-flex items-center bg-signal text-white font-semibold text-xs px-4 py-2.5 rounded-lg hover:brightness-110 shadow-card transition"
                  >
                    Try the playground
                  </Link>
                  <Link
                    to="/guide"
                    className="inline-flex items-center font-mono text-xs text-muted border border-line px-4 py-2.5 rounded-lg hover:text-primary hover:border-signal/50 transition"
                  >
                    Read the guide
                  </Link>
                </div>
              </div>
            ) : (
              keys.map((k) => {
                const chip = describeBudget(k.budget)
                return (
                <div key={k.id} className="group bg-surface border border-line rounded-xl shadow-card px-4 py-4 hover:border-signal/30 hover:shadow-card-hover transition-all">
                  <div className="flex items-start justify-between gap-4">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-body text-sm font-medium group-hover:text-signal transition-colors">{k.name}</p>
                      {chip && (
                        <span className={`font-mono text-[10px] px-1.5 py-0.5 rounded border ${chip.cls}`}>
                          {chip.text}
                        </span>
                      )}
                      {k.usage?.stale && (
                        <span
                          title={`No requests in the last ${k.usage.window_days} days`}
                          className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-line text-muted"
                        >
                          stale
                        </span>
                      )}
                    </div>
                    <p className="font-mono text-[10px] text-muted">{maskKey(k.key)}</p>
                    <p className="font-mono text-[10px] text-muted">
                      created {new Date(k.created_at).toLocaleDateString()}
                      <span className="mx-1.5">·</span>
                      {k.team_name ? (
                        <span className="text-signal">{k.team_name}</span>
                      ) : (
                        <span>no team</span>
                      )}
                      {k.spent_this_month > 0 && (
                        <>
                          <span className="mx-1.5">·</span>
                          <span>${k.spent_this_month.toFixed(2)} spent this month</span>
                        </>
                      )}
                    </p>
                    {k.usage && (
                      <p className="font-mono text-[10px] text-muted mt-0.5">
                        {k.usage.last_used_at
                          ? `last used ${new Date(k.usage.last_used_at).toLocaleDateString()}`
                          : 'never used'}
                        <span className="mx-1.5">·</span>
                        {k.usage.requests_30d} req / {k.usage.window_days}d
                        {k.usage.cost_30d > 0 && (
                          <>
                            <span className="mx-1.5">·</span>
                            <span>${Number(k.usage.cost_30d).toFixed(2)}</span>
                          </>
                        )}
                        {k.usage.error_rate_30d > 0 && (
                          <>
                            <span className="mx-1.5">·</span>
                            <span className="text-danger">{k.usage.error_rate_30d}% errors</span>
                          </>
                        )}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1.5">
                      <BudgetControl
                        label="daily"
                        suffix="/day"
                        value={k.daily_budget_usd}
                        editing={editingBudget === `${k.id}:daily_budget_usd`}
                        draft={budgetDraft}
                        saving={savingBudget}
                        onStart={() => startEditBudget(k, 'daily_budget_usd')}
                        onChange={setBudgetDraft}
                        onSave={() => saveBudget(k.id, 'daily_budget_usd')}
                        onCancel={() => setEditingBudget(null)}
                      />
                      <BudgetControl
                        label="monthly"
                        suffix="/mo"
                        value={k.monthly_budget_usd}
                        editing={editingBudget === `${k.id}:monthly_budget_usd`}
                        draft={budgetDraft}
                        saving={savingBudget}
                        onStart={() => startEditBudget(k, 'monthly_budget_usd')}
                        onChange={setBudgetDraft}
                        onSave={() => saveBudget(k.id, 'monthly_budget_usd')}
                        onCancel={() => setEditingBudget(null)}
                      />
                    </div>
                    {k.forecast && k.monthly_budget_usd != null && (
                      <div className="mt-2 pt-2 border-t border-line/50 grid grid-cols-3 gap-2 font-mono text-[10px]">
                        <div><span className="text-muted block">Burn/day</span><span className="text-primary">${Number(k.forecast.daily_burn_usd || 0).toFixed(4)}</span></div>
                        <div><span className="text-muted block">Projected</span><span className={k.forecast.will_exceed_budget ? 'text-danger' : 'text-primary'}>${Number(k.forecast.projected_month_end_usd || 0).toFixed(2)}</span></div>
                        <div><span className="text-muted block">Runway</span><span className={k.forecast.runway_days != null && k.forecast.runway_days < 7 ? 'text-signal' : 'text-primary'}>{k.forecast.runway_days == null ? '—' : `${k.forecast.runway_days}d`}</span></div>
                      </div>
                    )}
                    {teams.length > 0 && (
                      <label className="flex items-center gap-1.5 mt-1.5 font-mono text-[10px] text-muted">
                        team:
                        <select
                          value={k.team_id ?? ''}
                          onChange={(e) => assignTeam(k.id, e.target.value)}
                          className="bg-surface border border-line rounded px-1.5 py-0.5 font-mono text-[10px] text-primary focus:outline-none focus:ring-1 focus:ring-signal/50"
                        >
                          <option value="">no team (no shared cap)</option>
                          {teams.map((team) => (
                            <option key={team.id} value={team.id}>{team.name}</option>
                          ))}
                        </select>
                      </label>
                    )}
                    <p className="font-mono text-[10px] text-muted mt-1.5">
                      routing: {POLICY_SHORT[k.default_policy] || 'auto (account default)'}
                      <span className="mx-1.5">·</span>
                      ceiling {k.max_tier || 'none'}
                      <span className="mx-1.5">·</span>
                      sensitivity {k.default_threshold ?? 1.0}
                      <span className="mx-1.5">·</span>
                      cache {k.cache_enabled ? 'on' : 'off'}
                      <span className="mx-1.5">·</span>
                      <button
                        type="button"
                        onClick={() => startEditRouting(k)}
                        className="underline decoration-dotted hover:text-signal transition"
                      >
                        {editingRouting === k.id ? 'close' : 'edit routing'}
                      </button>
                    </p>
                    {editingRouting === k.id && (
                      <div className="mt-2 rounded-lg border border-line bg-panel/40 p-3">
                        <div className="flex flex-col gap-1">
                          <span className="font-mono text-[10px] text-muted">Policy</span>
                          <div className="grid grid-cols-2 xl:grid-cols-4 gap-2">
                            {POLICY_CHOICES.map((p) => (
                              <button
                                key={p.name}
                                type="button"
                                onClick={() => setRoutingDraft((prev) => ({ ...prev, policy: p.value }))}
                                aria-pressed={routingDraft.policy === p.value}
                                title={p.title}
                                className={`text-left rounded-lg border px-2.5 py-2 transition ${
                                  routingDraft.policy === p.value
                                    ? 'border-signal bg-signal/10'
                                    : 'border-line bg-base hover:border-signal/40'
                                }`}
                              >
                                <span className="block font-mono text-xs text-primary">{p.name}</span>
                                <span className="block font-mono text-[9px] text-muted leading-tight mt-0.5">{p.desc}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mt-2.5">
                          <label className="flex flex-col gap-1">
                            <span className="font-mono text-[10px] text-muted">Max tier</span>
                            <select
                              value={routingDraft.maxTier}
                              onChange={(e) => setRoutingDraft((prev) => ({ ...prev, maxTier: e.target.value }))}
                              className="bg-base border border-line rounded-lg px-2.5 py-2 font-mono text-xs text-primary focus:outline-none focus:ring-1 focus:ring-signal/50"
                            >
                              <option value="">No ceiling</option>
                              <option value="cheap">Cheap only</option>
                              <option value="mid">Up to mid</option>
                            </select>
                          </label>
                          <label className="flex flex-col gap-1">
                            <span className="font-mono text-[10px] text-muted">Sensitivity</span>
                            <input
                              type="number"
                              min="0"
                              max="2"
                              step="0.1"
                              value={routingDraft.threshold}
                              onChange={(e) => setRoutingDraft((prev) => ({ ...prev, threshold: e.target.value }))}
                              placeholder="1.0 default"
                              className="bg-base border border-line rounded-lg px-2.5 py-2 font-mono text-xs text-primary placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-signal/50"
                            />
                          </label>
                          <label className="flex items-start gap-2 rounded-lg border border-line bg-base px-2.5 py-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={routingDraft.cache}
                              onChange={(e) => setRoutingDraft((prev) => ({ ...prev, cache: e.target.checked }))}
                              className="mt-0.5 accent-[var(--color-signal)]"
                            />
                            <span className="min-w-0">
                              <span className="block font-mono text-[10px] text-primary">Response cache</span>
                              <span className="block font-mono text-[9px] text-muted leading-tight mt-0.5">off = every call hits a model</span>
                            </span>
                          </label>
                        </div>
                        <div className="flex items-center gap-2 mt-3">
                          <button
                            type="button"
                            onClick={() => saveRouting(k.id)}
                            disabled={savingRouting}
                            className="bg-signal text-white font-semibold text-xs px-4 py-2 rounded-lg hover:brightness-110 transition disabled:opacity-50"
                          >
                            {savingRouting ? 'saving…' : 'Save routing'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingRouting(null)}
                            className="font-mono text-[10px] px-3 py-1.5 rounded border border-line text-muted hover:text-primary transition"
                          >
                            cancel
                          </button>
                        </div>
                      </div>
                    )}
                    <p className="font-mono text-[10px] text-muted mt-1">
                      BYOM: {byomSummaryText(k.byom) || 'account default'}
                      <span className="mx-1.5">·</span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingByomId(editingByomId === k.id ? null : k.id)
                          setByomDraft({})
                          setError(null)
                        }}
                        className="underline decoration-dotted hover:text-signal transition"
                      >
                        {editingByomId === k.id ? 'close' : 'edit'}
                      </button>
                      {byomBrokenTiers(k.byom).length > 0 && (
                        <span className="text-danger">
                          {' '}· {byomBrokenTiers(k.byom).join(', ')}: re-enter the key
                          (saved one can&apos;t be decrypted)
                        </span>
                      )}
                      {byomBrokenTiers(k.byom).length === 0 && byomKeylessTiers(k.byom).length > 0 && (
                        <span className="text-danger">
                          {' '}· {byomKeylessTiers(k.byom).join(', ')}: no credential saved,
                          using the account model
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => copyKey(k.key, k.id)}
                      className="font-mono text-[10px] px-3 py-1.5 rounded border border-line text-muted hover:text-primary hover:border-signal/50 transition"
                    >
                      {copiedId === k.id ? 'copied ✓' : 'copy'}
                    </button>
                    <button
                      onClick={() => handleRevoke(k.id)}
                      disabled={revoking === k.id}
                      className="font-mono text-[10px] px-3 py-1.5 rounded border border-danger/40 text-danger hover:bg-danger/10 transition disabled:opacity-50"
                    >
                      {revoking === k.id ? 'revoking…' : confirmingRevoke === k.id ? 'confirm revoke' : 'revoke'}
                    </button>
                  </div>
                  </div>
                  {editingByomId === k.id && (
                    <div className="mt-3 rounded-lg border border-line bg-panel/40 p-3">
                      <ByomEditor providers={providers} initial={k.byom} onChange={setByomDraft} />
                      <div className="flex items-center gap-2 mt-3">
                        <button
                          type="button"
                          onClick={() => saveByom(k.id)}
                          disabled={savingByom}
                          className="bg-signal text-white font-semibold text-xs px-4 py-2 rounded-lg hover:brightness-110 transition disabled:opacity-50"
                        >
                          {savingByom ? 'saving…' : 'Save BYOM'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingByomId(null)}
                          className="font-mono text-[10px] px-3 py-1.5 rounded border border-line text-muted hover:text-primary hover:border-signal/50 transition"
                        >
                          cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                )
              })
            )}
          </div>
        </>
      )}

      {activeTab === 'teams' && (
        <TeamsTab
          teams={teams}
          loadError={teamsError}
          onChanged={() => { loadTeams(); loadKeys() }}
        />
      )}

          {activeTab === 'playground' && hasKeys && (
            <ApiPlayground key={`playground:${selectedKey?.id}:${refreshToken}`} apiKey={selectedKey?.key} />
          )}

          {activeTab === 'analytics' && hasKeys && (
            <div>
              <div className="mb-4">
                <KeySwitcher keys={keys} selectedKeyId={selectedKeyId} onChange={setSelectedKeyId} mask={maskKey} />
              </div>
              <CostAnalytics key={`analytics:${selectedKey?.id}:${refreshToken}`} apiKey={selectedKey?.key} />
            </div>
          )}

          {activeTab === 'health' && hasKeys && (
            <div>
              <div className="mb-4">
                <KeySwitcher keys={keys} selectedKeyId={selectedKeyId} onChange={setSelectedKeyId} mask={maskKey} />
              </div>
              <HealthPage key={`health:${selectedKey?.id}:${refreshToken}`} apiKey={selectedKey?.key} />
            </div>
          )}

          {activeTab === 'tags' && hasKeys && (
            <div>
              <div className="mb-4">
                <KeySwitcher keys={keys} selectedKeyId={selectedKeyId} onChange={setSelectedKeyId} mask={maskKey} />
              </div>
              <TagExplorer key={`tags:${selectedKey?.id}:${refreshToken}`} apiKey={selectedKey?.key} />
            </div>
          )}

          {activeTab === 'savings' && hasKeys && (
            <div>
              <div className="mb-4">
                <KeySwitcher keys={keys} selectedKeyId={selectedKeyId} onChange={setSelectedKeyId} mask={maskKey} />
              </div>
              <SavingsReport key={`savings:${selectedKey?.id}:${refreshToken}`} apiKey={selectedKey?.key} />
            </div>
          )}

          {activeTab === 'replay' && hasKeys && (
            <div>
              <div className="mb-4">
                <KeySwitcher keys={keys} selectedKeyId={selectedKeyId} onChange={setSelectedKeyId} mask={maskKey} />
              </div>
              <ReplayTab key={`replay:${selectedKey?.id}:${refreshToken}`} apiKey={selectedKey?.key} />
            </div>
          )}

          {activeTab === 'logs' && hasKeys && (
            <div>
              <div className="mb-4">
                <KeySwitcher keys={keys} selectedKeyId={selectedKeyId} onChange={setSelectedKeyId} mask={maskKey} />
              </div>
              <RequestLogs key={`logs:${selectedKey?.id}:${refreshToken}`} apiKey={selectedKey?.key} showTitle={false} />
            </div>
          )}

          {activeTab === 'labeling' && hasKeys && (
            <div>
              <div className="mb-4">
                <KeySwitcher keys={keys} selectedKeyId={selectedKeyId} onChange={setSelectedKeyId} mask={maskKey} />
              </div>
              <LabelingQueue key={`labeling:${selectedKey?.id}:${refreshToken}`} apiKey={selectedKey?.key} />
            </div>
          )}

          {activeTab === 'alerts' && hasKeys && <AlertsTab />}
        </main>
      </div>
    </div>
  )
}
