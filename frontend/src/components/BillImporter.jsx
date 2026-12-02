import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchCatalog, projectBill, describeRequestError } from '../api'

// Bill-first savings estimate.
//
// The calculator asks for volume and token counts, which most buyers do not
// know off the top of their head. This form starts from the one number they
// definitely have: what they pay today. The backend scales that bill by the
// router's cost ratio, so the answer is expressed against real spend. Every
// assumption is shown next to the result, never buried.

const WORKLOADS = [
  { key: 'simple', label: 'Mostly simple', desc: 'lookups, short replies' },
  { key: 'mixed', label: 'Mixed', desc: 'support, assistants, some hard work' },
  { key: 'complex', label: 'Mostly complex', desc: 'long reasoning, code, analysis' },
]

const usd = (n) => {
  if (n === null || n === undefined || Number.isNaN(n)) return '—'
  const abs = Math.abs(n)
  if (abs > 0 && abs < 0.01) return `$${n.toFixed(5)}`
  return `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

const inputCls =
  'w-full bg-base border border-line rounded-lg px-3 py-2 text-sm text-primary focus:outline-none focus:border-signal/60'
const inputMoneyCls = `${inputCls} pl-7`
const btnPrimary =
  'inline-flex items-center justify-center gap-2 bg-signal text-white font-semibold text-sm px-5 py-2.5 rounded-full hover:brightness-110 shadow-card transition disabled:opacity-50 disabled:cursor-not-allowed'
const btnGhost =
  'inline-flex items-center justify-center gap-2 font-mono text-xs text-muted bg-base border border-line rounded-full px-4 py-2.5 hover:text-primary hover:border-signal/50 transition'

function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="font-mono text-[10px] text-muted uppercase tracking-wide">{label}</span>
      {hint && <span className="block text-[11px] text-muted/70 mt-0.5 mb-2">{hint}</span>}
      {!hint && <span className="block mt-2" />}
      {children}
    </label>
  )
}

export default function BillImporter({ onContinue, compact = false }) {
  const [catalog, setCatalog] = useState(null)
  const [catalogError, setCatalogError] = useState(null)
  const [providerFilter, setProviderFilter] = useState('')
  const [frontierModel, setFrontierModel] = useState('')

  const [bill, setBill] = useState('')
  const [requests, setRequests] = useState('')
  const [inputTokens, setInputTokens] = useState(500)
  const [outputTokens, setOutputTokens] = useState(500)
  const [workload, setWorkload] = useState('mixed')

  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    let alive = true
    fetchCatalog()
      .then((data) => {
        if (!alive) return
        setCatalog(data)
        const preferred = data.models.find((m) => m.id === 'gpt-6-astra')
        if (preferred) setFrontierModel((current) => current || preferred.id)
      })
      .catch((e) => alive && setCatalogError(describeRequestError(e)))
    return () => { alive = false }
  }, [])

  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem('rw_bill_inputs') || 'null')
      if (!saved) return
      if (saved.bill) setBill(saved.bill)
      if (saved.requests) setRequests(saved.requests)
      if (saved.inputTokens) setInputTokens(saved.inputTokens)
      if (saved.outputTokens) setOutputTokens(saved.outputTokens)
      if (saved.workload) setWorkload(saved.workload)
      if (saved.frontierModel) setFrontierModel(saved.frontierModel)
    } catch { /* ignore malformed storage */ }
  }, [])

  const providers = useMemo(() => {
    const counts = new Map()
    for (const model of catalog?.models ?? []) {
      counts.set(model.provider, (counts.get(model.provider) ?? 0) + 1)
    }
    return [...counts.entries()]
      .map(([name, count]) => ({ name, count, label: name.replace(/-/g, ' ') }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  }, [catalog])

  const visibleModels = useMemo(
    () => (providerFilter ? (catalog?.models ?? []).filter((m) => m.provider === providerFilter) : (catalog?.models ?? [])),
    [catalog, providerFilter],
  )

  async function run(event) {
    event?.preventDefault?.()
    const amount = Number(String(bill).replace(/[$,\s]/g, ''))
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Enter your current monthly bill in dollars, for example 1200.')
      return
    }
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      const payload = {
        monthly_bill_usd: amount,
        workload,
        mode: 'balanced',
        input_tokens: Math.max(0, Number(inputTokens) || 0),
        output_tokens: Math.max(0, Number(outputTokens) || 0),
      }
      const requestCount = Number(String(requests).replace(/[,\s]/g, ''))
      if (Number.isFinite(requestCount) && requestCount > 0) {
        payload.requests_per_month = Math.max(1, Math.round(requestCount))
      }
      if (frontierModel) payload.frontier_model = frontierModel

      const data = await projectBill(payload)
      setResult(data)
      const saved = {
        bill: String(bill),
        requests: String(requests || ''),
        inputTokens,
        outputTokens,
        workload,
        frontierModel,
      }
      sessionStorage.setItem('rw_bill_inputs', JSON.stringify(saved))
    } catch (e) {
      setError(describeRequestError(e))
    } finally {
      setBusy(false)
    }
  }

  const calculatorHref = useMemo(() => {
    if (!result) return '/calculator'
    const params = new URLSearchParams()
    const perDay = Math.max(1, Math.round((result.bill.requests_per_month || 1) / 30))
    params.set('v', String(perDay))
    params.set('in', String(result.inputs.input_tokens))
    params.set('out', String(result.inputs.output_tokens))
    const mix = result.tier_mix
    params.set('mix', `${mix.cheap || 0},${mix.mid || 0},${mix.frontier || 0}`)
    params.set('bill', String(result.bill.monthly_usd))
    if (result.baseline_model) params.set('frontier', result.baseline_model)
    return `/calculator?${params.toString()}`
  }, [result])

  const savingsPositive = result ? result.monthly_saved > 0 : false

  return (
    <div className={compact ? 'space-y-5' : 'space-y-6'}>
      {!compact && (
        <div>
          <p className="font-mono text-[10px] text-signal uppercase tracking-wide mb-2">Start from your bill</p>
          <h2 className="font-display text-2xl font-semibold text-primary">
            Paste what you pay today
          </h2>
          <p className="text-sm text-muted mt-2 max-w-2xl">
            No request counts required. Tell us your current monthly LLM spend and the model
            you use most; we scale that bill by the router&apos;s measured cost ratio.
          </p>
        </div>
      )}

      <form onSubmit={run} className="rounded-2xl border border-line bg-surface shadow-card p-5 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Current monthly bill" hint="The total you pay across LLM providers today.">
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs text-muted">$</span>
              <input
                value={bill}
                onChange={(e) => setBill(e.target.value)}
                inputMode="decimal"
                placeholder="1,200"
                className={inputMoneyCls}
                aria-label="Current monthly bill in dollars"
              />
            </div>
          </Field>

          <Field label="Requests per month" hint="Optional. We estimate it from your bill if blank.">
            <input
              value={requests}
              onChange={(e) => setRequests(e.target.value)}
              inputMode="numeric"
              placeholder="estimated"
              className={inputCls}
              aria-label="Requests per month"
            />
          </Field>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Current provider" hint="What you send most traffic to today.">
            <select
              value={providerFilter}
              onChange={(e) => {
                const provider = e.target.value
                setProviderFilter(provider)
                const first = catalog?.models.find((m) => m.provider === provider)
                setFrontierModel(first ? first.id : '')
              }}
              className={inputCls}
            >
              <option value="">RouteWise default frontier</option>
              {providers.map((p) => (
                <option key={p.name} value={p.name}>{p.label} ({p.count} models)</option>
              ))}
            </select>
          </Field>

          <Field label="Model" hint={providerFilter ? `Showing ${providerFilter} only.` : 'Every model in the live price list.'}>
            <select
              value={frontierModel}
              onChange={(e) => setFrontierModel(e.target.value)}
              className={inputCls}
            >
              <option value="">RouteWise default frontier</option>
              {visibleModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} &mdash; ${m.input_per_m}/${m.output_per_m} per M
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <Field label="Avg input tokens">
            <input
              type="number" min="0" value={inputTokens}
              onChange={(e) => setInputTokens(Math.max(0, Number(e.target.value) || 0))}
              className={inputCls}
            />
          </Field>
          <Field label="Avg output tokens" hint="500/500 is typical chat traffic.">
            <input
              type="number" min="0" value={outputTokens}
              onChange={(e) => setOutputTokens(Math.max(0, Number(e.target.value) || 0))}
              className={inputCls}
            />
          </Field>
        </div>

        <div>
          <p className="font-mono text-[10px] text-muted uppercase tracking-wide mb-2">What is your traffic like?</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {WORKLOADS.map((w) => (
              <button
                key={w.key}
                type="button"
                onClick={() => setWorkload(w.key)}
                className={`text-left px-3 py-2 rounded-lg border text-sm transition ${
                  workload === w.key
                    ? 'border-signal/50 bg-signal/10 text-primary'
                    : 'border-line text-muted hover:border-signal/30'
                }`}
              >
                <span className="font-medium">{w.label}</span>
                <span className="block text-[11px] text-muted/70">{w.desc}</span>
              </button>
            ))}
          </div>
        </div>

        {catalogError && (
          <p className="font-mono text-[10px] text-danger">
            Price list unavailable ({catalogError}). Using the configured tier rates.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={busy} className={btnPrimary}>
            {busy ? 'Calculating…' : 'See my projected savings'}
          </button>
          {result && onContinue && (
            <button type="button" onClick={onContinue} className={btnGhost}>
              Continue →
            </button>
          )}
        </div>
        {error && <p className="font-mono text-xs text-danger">{error}</p>}
      </form>

      {result && (
        <div className="space-y-4 animate-[page-fade-in_0.3s_ease-out]">
          <div className={`rounded-2xl border p-6 ${savingsPositive ? 'border-signal/30 bg-signal/5' : 'border-line bg-panel'}`}>
            <p className="font-mono text-[10px] text-muted uppercase tracking-wide mb-2">
              {savingsPositive ? 'Projected saving' : 'Projected change'}
            </p>
            <p className={`font-display text-4xl font-semibold ${savingsPositive ? 'text-signal' : 'text-muted'}`}>
              {usd(result.monthly_saved)}<span className="text-lg text-muted">/month</span>
            </p>
            <p className="text-sm text-muted mt-2">
              <span className="text-primary font-medium">{result.savings_pct}%</span> off your bill
              {' · '}pay {usd(result.monthly_cost_routed)} instead of {usd(result.monthly_cost_baseline)}
              {' · '}{usd(result.yearly_saved)}/year
            </p>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mt-6 pt-5 border-t border-line">
              <div>
                <p className="font-mono text-[10px] text-muted">Requests/mo</p>
                <p className="text-lg text-primary mt-1">
                  {result.bill.requests_per_month.toLocaleString()}
                  {result.bill.requests_estimated && (
                    <span className="block font-mono text-[9px] text-muted">estimated</span>
                  )}
                </p>
              </div>
              <div>
                <p className="font-mono text-[10px] text-muted">Per request</p>
                <p className="text-lg text-primary mt-1">{usd(result.cost_per_request_routed)}</p>
              </div>
              <div>
                <p className="font-mono text-[10px] text-muted">Down-routed</p>
                <p className="text-lg text-primary mt-1">{100 - (result.tier_mix.frontier || 0)}%</p>
              </div>
              <div>
                <p className="font-mono text-[10px] text-muted">Baseline</p>
                <p className="text-sm text-primary mt-1 truncate" title={result.baseline_model}>{result.baseline_model}</p>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-line bg-panel p-5">
            <p className="font-mono text-[10px] text-muted uppercase tracking-wide mb-3">Where the requests go</p>
            <div className="space-y-3">
              {['cheap', 'mid', 'frontier'].filter((t) => result.tiers[t]).map((tier) => {
                const row = result.tiers[tier]
                const tone = tier === 'cheap' ? 'text-cool' : tier === 'mid' ? 'text-signal' : 'text-danger'
                const bar = tier === 'cheap' ? 'bg-cool/60' : tier === 'mid' ? 'bg-signal/60' : 'bg-danger/60'
                return (
                  <div key={tier}>
                    <div className="flex items-center justify-between text-sm mb-1.5">
                      <span className={tone}>
                        {tier} <span className="font-mono text-xs text-muted">· {row.name || row.model}</span>
                      </span>
                      <span className="font-mono text-[10px] text-muted">
                        {row.share_pct}% · {usd(row.cost_per_request)}/req
                      </span>
                    </div>
                    <div className="h-2 bg-line/50 rounded-full overflow-hidden">
                      <div className={`h-full ${bar}`} style={{ width: `${row.share_pct}%` }} />
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="rounded-xl border border-line p-5 space-y-2">
            <p className="font-mono text-[10px] text-muted uppercase tracking-wide">Assumptions behind this number</p>
            <ul className="space-y-1">
              {result.assumptions.map((line) => (
                <li key={line} className="font-mono text-[11px] text-muted">· {line}</li>
              ))}
            </ul>
            <p className="text-[11px] text-muted/70 pt-1">{result.caveat}</p>
          </div>

          <div className="flex flex-wrap gap-3">
            <Link to={calculatorHref} className={btnGhost}>
              Open in the full calculator
            </Link>
            {onContinue && (
              <button type="button" onClick={onContinue} className={btnPrimary}>
                Continue →
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
