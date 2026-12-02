import { useEffect, useState } from 'react'
import { fetchTagAnalytics, describeRequestError } from '../api'

// Tags are the cheapest useful dimension in the product: every request already
// carries team and feature labels, but until now there was no view that answered
// "which feature is actually burning my budget?". This explorer groups by
// feature tag and keeps the routing context (tier mix, cache, latency) next to
// the money so a tag can be judged, not just ranked.
const WINDOWS = [
  { value: 7, label: '7 days' },
  { value: 30, label: '30 days' },
  { value: 90, label: '90 days' },
]

function Stat({ label, value, sub }) {
  return (
    <div className="rounded-xl border border-line bg-base/60 px-4 py-3.5">
      <p className="font-mono text-[10px] uppercase tracking-wide text-muted">{label}</p>
      <p className="font-display text-xl font-semibold mt-1 text-primary">{value}</p>
      {sub && <p className="font-mono text-[10px] text-muted mt-0.5 truncate">{sub}</p>}
    </div>
  )
}

function TierMix({ mix }) {
  const entries = Object.entries(mix || {}).sort((a, b) => b[1] - a[1])
  if (entries.length === 0) return <span className="text-muted">—</span>
  return (
    <div className="flex flex-wrap gap-1">
      {entries.map(([tier, count]) => (
        <span
          key={tier}
          className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-line text-muted"
        >
          {tier} {count}
        </span>
      ))}
    </div>
  )
}

export default function TagExplorer({ apiKey }) {
  const [days, setDays] = useState(30)
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    fetchTagAnalytics(days, apiKey)
      .then((res) => { if (!cancelled) setData(res) })
      .catch((e) => { if (!cancelled) setError(describeRequestError(e)) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [days, apiKey])

  const tags = data?.tags || []
  const totalCost = tags.reduce((sum, t) => sum + (Number(t.cost_usd) || 0), 0)
  const totalSaved = tags.reduce((sum, t) => sum + (Number(t.savings_usd) || 0), 0)
  const tagged = tags.filter((t) => t.tag !== '(untagged)').length

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <p className="font-mono text-[10px] text-muted uppercase tracking-wide">Feature &amp; team cost explorer</p>
          <p className="font-mono text-[11px] text-muted">
            Spend, cache hit rate, latency, and tier mix per feature tag. Send <span className="text-primary">X-RouteWise-Feature</span> to tag traffic.
          </p>
        </div>
        <div className="flex items-center gap-1">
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
        <div className="space-y-2">{[1, 2, 3].map((i) => <div key={i} className="h-16 bg-line rounded-xl animate-pulse" />)}</div>
      )}

      {data && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Stat label="Requests" value={(data.total_requests || 0).toLocaleString()} sub={`last ${data.window_days}d`} />
            <Stat label="Spend" value={`$${totalCost.toFixed(2)}`} sub={`${tags.length} tags`} />
            <Stat label="Saved vs frontier" value={`$${totalSaved.toFixed(2)}`} sub="same tokens, frontier price" />
            <Stat label="Tagged" value={tagged} sub={tags.length - tagged > 0 ? `${tags.length - tagged} untagged` : 'all traffic tagged'} />
          </div>

          {tags.length === 0 ? (
            <div className="rounded-xl border border-line bg-surface px-4 py-8 text-center">
              <p className="font-body text-sm text-primary">No tagged traffic in this window.</p>
              <p className="font-mono text-[10px] text-muted mt-1">
                Add <span className="text-signal">X-RouteWise-Feature: checkout</span> or assign a team to a key, then come back.
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-line bg-surface shadow-card overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-line">
                    {['Tag', 'Requests', 'Spend', 'Saved', 'Cache', 'Latency', 'Tier mix'].map((h) => (
                      <th key={h} className="font-mono text-[10px] uppercase tracking-wide text-muted px-3 py-2.5 whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {tags.map((t) => (
                    <tr key={t.tag} className="border-b border-line/60 last:border-0 hover:bg-base/40">
                      <td className="px-3 py-2.5 font-mono text-xs text-primary max-w-[180px] truncate">{t.tag}</td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-muted">{t.requests.toLocaleString()}</td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-primary">${Number(t.cost_usd).toFixed(4)}</td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-cool">
                        ${Number(t.savings_usd).toFixed(4)}
                        <span className="text-muted ml-1">{t.savings_pct}%</span>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-muted">{t.cache_hit_rate_pct}%</td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-muted">{Math.round(t.avg_latency_ms)}ms</td>
                      <td className="px-3 py-2.5"><TierMix mix={t.tier_mix} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data.tag_count > tags.length && (
            <p className="font-mono text-[10px] text-muted">
              Showing the {tags.length} tags that spend most, of {data.tag_count} total.
            </p>
          )}
        </>
      )}
    </div>
  )
}
