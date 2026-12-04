import { useEffect, useState } from 'react'
import { fetchSavingsReport, describeRequestError } from '../api'

// A report is only useful if someone else can read it. This view is designed to
// be forwarded: one headline sentence, the numbers that justify it, and a few
// breakdowns. "Print / save PDF" uses the browser's own print-to-PDF so there is
// no server-side document generator to keep in sync.
const WINDOWS = [
  { value: 7, label: '7 days' },
  { value: 30, label: '30 days' },
  { value: 90, label: '90 days' },
]

function Stat({ label, value, sub, tone = 'text-primary' }) {
  return (
    <div className="rounded-xl border border-line bg-base/60 px-4 py-3.5">
      <p className="font-mono text-[10px] uppercase tracking-wide text-muted">{label}</p>
      <p className={`font-display text-xl font-semibold mt-1 ${tone}`}>{value}</p>
      {sub && <p className="font-mono text-[10px] text-muted mt-0.5 truncate">{sub}</p>}
    </div>
  )
}

function Breakdown({ title, rows, labelKey }) {
  return (
    <div className="rounded-xl border border-line bg-surface shadow-card">
      <p className="font-mono text-[10px] text-muted uppercase tracking-wide px-4 pt-3.5 pb-2">{title}</p>
      <div className="px-4 pb-3.5 space-y-1.5">
        {rows.length === 0 && <p className="font-mono text-[10px] text-muted">No data in this window.</p>}
        {rows.map((r) => (
          <div key={r[labelKey]} className="flex items-center justify-between gap-2 font-mono text-[11px]">
            <span className="text-primary truncate">{r[labelKey]}</span>
            <span className="text-muted shrink-0">
              {r.requests} req · ${Number(r.cost_usd).toFixed(4)}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

export default function SavingsReport({ apiKey }) {
  const [days, setDays] = useState(30)
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    fetchSavingsReport(days, apiKey)
      .then((res) => { if (!cancelled) setData(res) })
      .catch((e) => { if (!cancelled) setError(describeRequestError(e)) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [days, apiKey])

  async function copySummary() {
    if (!data) return
    const s = data.summary
    const text = [
      data.headline,
      `Spend: $${s.cost_usd.toFixed(2)} vs $${s.hypothetical_frontier_usd.toFixed(2)} frontier`,
      `Requests: ${s.requests} · cache hit rate ${s.cache_hit_rate_pct}% · ${data.downgrade_rate_pct}% downgraded`,
      `Generated ${new Date(data.generated_at).toLocaleString()}`,
    ].join('\n')
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setError('Could not copy to clipboard')
    }
  }

  const summary = data?.summary

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <p className="font-mono text-[10px] text-muted uppercase tracking-wide">Shareable savings report</p>
          <p className="font-mono text-[11px] text-muted">A one-page summary you can forward to finance or leadership.</p>
        </div>
        <div className="flex items-center gap-2">
          {WINDOWS.map((w) => (
            <button
              key={w.value}
              onClick={() => setDays(w.value)}
              className={`font-mono text-[10px] px-2.5 py-1.5 rounded border transition ${
                days === w.value
                  ? 'border-signal/50 text-signal bg-signal/10'
                  : 'border-line text-muted hover:text-signal'
              }`}
            >
              {w.label}
            </button>
          ))}
        </div>
      </div>

      {error && <p className="font-mono text-xs text-danger">{error}</p>}
      {loading && !data && (
        <div className="space-y-2">{[1, 2, 3].map((i) => <div key={i} className="h-20 bg-line rounded-xl animate-pulse" />)}</div>
      )}

      {data && summary && (
        <div id="savings-report" className="rounded-2xl border border-line bg-surface shadow-card p-5 sm:p-6 space-y-5">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div className="max-w-2xl">
              <p className="font-mono text-[10px] text-signal uppercase tracking-wide">RouteWise · last {data.window_days} days</p>
              <h3 className="font-display text-xl sm:text-2xl font-semibold text-primary mt-1.5">{data.headline}</h3>
              <p className="font-mono text-[10px] text-muted mt-1">
                Generated {new Date(data.generated_at).toLocaleString()} · window starts {new Date(data.window_start).toLocaleDateString()}
              </p>
            </div>
            <div className="flex items-center gap-2 print:hidden">
              <button
                onClick={copySummary}
                className="font-mono text-[10px] px-3 py-1.5 rounded border border-line text-primary hover:border-signal/50 hover:text-signal transition"
              >
                {copied ? 'copied' : 'copy summary'}
              </button>
              <button
                onClick={() => window.print()}
                className="font-mono text-[10px] px-3 py-1.5 rounded border border-signal/40 text-signal hover:bg-signal/10 transition"
              >
                print / save PDF
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Stat label="Saved" value={`$${summary.savings_usd.toFixed(2)}`} sub={`${summary.savings_pct}% vs frontier · your traffic`} tone="text-cool" />
            <Stat label="Actual spend" value={`$${summary.cost_usd.toFixed(2)}`} sub={`${summary.requests.toLocaleString()} requests`} />
            <Stat label="Frontier equivalent" value={`$${summary.hypothetical_frontier_usd.toFixed(2)}`} sub="same tokens" />
            <Stat label="Cache hit rate" value={`${summary.cache_hit_rate_pct}%`} sub={`$${summary.cache_savings_usd.toFixed(2)} cache savings`} />
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Stat label="Downgraded" value={`${data.downgrade_rate_pct}%`} sub={`${data.downgraded_requests} requests`} />
            <Stat label="Fallbacks" value={`${summary.fallback_rate_pct}%`} sub="provider failover" />
            <Stat label="Budget-capped" value={summary.budget_capped} sub="requests routed cheap by cap" />
            <Stat label="End-to-end latency" value={`${Math.round(summary.avg_latency_ms)}ms`} sub="incl. provider model" />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Breakdown
              title="By tier"
              rows={data.by_tier.map((t) => ({ tier: t.tier, requests: t.requests, cost_usd: t.cost_usd }))}
              labelKey="tier"
            />
            <Breakdown title="Top teams" rows={data.top_teams} labelKey="team" />
            <Breakdown title="Top feature tags" rows={data.top_tags} labelKey="tag" />
          </div>
        </div>
      )}
    </div>
  )
}
