import { useEffect, useState } from 'react'
import { PieChart, Pie, Cell, BarChart, Bar, LineChart, Line, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer, CartesianGrid, LabelList } from 'recharts'
import { fetchStats, fetchCompare, describeRequestError } from '../api'
import Money from './Money'
import AnimatedCounter from './AnimatedCounter'
import {
  TIER_ORDER as CORE_TIER_ORDER,
  TIERS,
  SCORING,
  EMMA_EVAL,
  SAVINGS_PCT,
  savingsBreakdown,
} from '../productMetrics'

// Core routing tiers plus the two tiers that exist outside the routing decision
// (web search, and the cross-provider last resort). Anything else the backend
// logs gets appended at render time -- see tierOrder below.
const TIER_ORDER = [...CORE_TIER_ORDER, 'web']

const TIER_LABELS = {
  cheap: 'Cheap',
  mid: 'Mid',
  frontier: 'Frontier',
  web: 'Web',
  gemini: 'Gemini (fallback)',
  failed: 'Failed',
}

export default function MetricsDashboard({ isDark, backendOnline = true }) {
  const [stats, setStats] = useState(null)
  const [compareData, setCompareData] = useState(null)
  const [error, setError] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const [lastUpdated, setLastUpdated] = useState(null)

  function loadStats() {
    return fetchStats().then((s) => { setStats(s); setLastUpdated(new Date()) }).catch((e) => setError(describeRequestError(e)))
  }

  function loadCompare() {
    return fetchCompare().then(setCompareData).catch(() => {})
  }

  async function handleRefresh() {
    setRefreshing(true)
    await loadStats()
    await loadCompare()
    setRefreshing(false)
  }

  useEffect(() => {
    if (!backendOnline) return
    loadStats()
    loadCompare()
    const id = setInterval(loadStats, 30_000)
    return () => clearInterval(id)
  }, [backendOnline])

  const p = isDark
    ? { line: '#232D3B', muted: '#7C8B9A', panel: '#121821', surface: '#0B0F14', signal: '#FF9F1C', cool: '#3FB8AF', danger: '#E85D5D', primary: '#E6EDF3', cheap: '#3FB8AF', mid: '#FF9F1C', frontier: '#E85D5D', web: '#818CF8' }
    : { line: '#E2E2DD', muted: '#6B7078', panel: '#F6F6F4', surface: '#FFFFFF', signal: '#C2570C', cool: '#0F766E', danger: '#B91C1C', primary: '#16181C', cheap: '#0F766E', mid: '#C2570C', frontier: '#B91C1C', web: '#4F46E5' }

  const tooltipStyle = { background: p.panel, border: `1px solid ${p.line}`, borderRadius: 8, fontFamily: 'JetBrains Mono', fontSize: 11 }
  const tickStyle = { fill: p.muted, fontSize: 11, fontFamily: 'JetBrains Mono' }

  if (error) {
    return (
      <section id="metrics" className="max-w-6xl mx-auto px-6 py-16">
        <p className="font-mono text-xs text-danger">Couldn't load metrics — {error}</p>
      </section>
    )
  }

  if (!stats) {
    return (
      <section id="metrics" className="max-w-6xl mx-auto px-6 py-20">
        <div className="h-7 w-48 skeleton rounded mb-2" />
        <div className="h-4 w-72 skeleton rounded mb-12" />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-12">
          {Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-24 skeleton rounded-lg" />)}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
          <div className="h-64 skeleton rounded-lg" />
          <div className="h-64 skeleton rounded-lg" />
        </div>
      </section>
    )
  }

  const savedPct = Math.round(stats.savings_pct || 0)

  // Cache saved + Routing saved must add up to Total saved at display precision.
  const breakdown = savingsBreakdown(stats)

  const successRate = Math.round(stats.success_rate_pct ?? 100)

  const avgLatency = Math.round(stats.avg_latency_ms || 0)

  // A fallback is a served request. Only rows logged as tier "failed" were
  // actually dropped, so the trust badge must read from the same signal as the
  // success rate rather than claiming zero unconditionally.
  const failedCount = stats.failed_count || 0
  const fallbackCount = stats.fallback_count || 0

  // Driven by whatever the backend actually logged, not by a hardcoded tier
  // list. The list was missing 'gemini' (a real tier -- routes/route.py logs it
  // when the cross-provider fallback fires) and 'failed', so the breakdown
  // silently dropped those rows while the "Total" line below printed every
  // request. On the demo key that was 13 of 396 requests, 3.3% unaccounted for.
  const tierOrder = [
    ...TIER_ORDER,
    ...Object.keys(stats.tier_counts || {}).filter((t) => !TIER_ORDER.includes(t)),
  ]

  const pieData = tierOrder
    .filter((t) => stats.tier_counts?.[t])
    .map((t) => ({ name: TIER_LABELS[t] || t, value: stats.tier_counts[t], color: p[t] || 'var(--color-muted)' }))

  const costCompare = [
    { name: 'You paid', value: stats.total_actual_cost, fill: p.cool },
    { name: 'Without routing', value: stats.total_hypothetical_cost, fill: p.frontier },
  ]

  const timeSeriesData = (stats.daily_costs || []).map((d) => ({
    date: d.date.slice(5),
    'You paid': d.actual_cost,
    'Without routing': d.hypothetical_cost,
  }))
  const uniqueDays = new Set((stats.daily_costs || []).map((d) => d.date)).size

  return (
    <section id="metrics" className="max-w-6xl mx-auto px-6 py-20">
      {/* Header */}
      <div className="flex items-center justify-between mb-2">
        <div>
          <p className="font-mono text-[10px] text-signal tracking-wide uppercase mb-1">Live metrics</p>
          <h2 className="font-display text-2xl font-semibold text-primary">Real savings, real data</h2>
        </div>
        <div className="flex items-center gap-3">
          {lastUpdated && (
            <span className="font-mono text-[10px] text-muted hidden sm:block">
              updated {lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
          <button
            onClick={handleRefresh}
            disabled={refreshing}
            className="font-mono text-[10px] px-3 py-1.5 rounded border border-line text-muted hover:text-primary hover:border-signal/50 transition disabled:opacity-50"
          >
            {refreshing ? '...' : '↻ refresh'}
          </button>
        </div>
      </div>
      <p className="text-sm text-muted mb-10">Every number comes from actual production traffic routed through this system.</p>

      {/* Hero stat — savings + quality */}
      <div className="bg-panel border border-line rounded-xl p-6 md:p-8 mb-6">
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
          <div>
            <p className="font-mono text-[10px] text-muted uppercase tracking-wide mb-2">Total saved vs. all-frontier · live</p>
            <div className="flex items-baseline gap-3">
              <Money value={stats.total_savings_usd || 0} size="xl" className="text-signal" />
              {savedPct > 0 && (
                <span className="font-mono text-sm font-semibold text-signal bg-signal/10 border border-signal/20 rounded-full px-3 py-1">
                  <AnimatedCounter value={savedPct} suffix="% saved" />
                </span>
              )}
              {stats.judged_quality_avg != null && stats.judged_quality_avg > 0 && (
                <span className="font-mono text-sm font-semibold text-cool bg-cool/10 border border-cool/20 rounded-full px-3 py-1">
                  <AnimatedCounter value={Math.round(stats.judged_quality_avg * 100)} suffix="% quality" />
                </span>
              )}
            </div>
            <p className="font-mono text-xs text-muted mt-2">
              ${stats.total_actual_cost?.toFixed(4)} actual vs. ${stats.total_hypothetical_cost?.toFixed(4)} if all frontier
            </p>
            <p className="font-mono text-[10px] text-muted/80 mt-1">
              Live deployment traffic, cache included. The {SAVINGS_PCT}% headline is our
              benchmark mix before cache, so the two are not the same measurement.
            </p>
          </div>
          <div className="flex gap-6 md:gap-8">
            <div className="text-right">
              <p className="font-mono text-[10px] text-muted uppercase">Cache saved</p>
              <p className="font-display text-lg font-semibold text-cool">${breakdown.cache.toFixed(4)}</p>
            </div>
            <div className="text-right">
              <p className="font-mono text-[10px] text-muted uppercase">Routing saved</p>
              <p className="font-display text-lg font-semibold text-signal">${breakdown.routing.toFixed(4)}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Router vs LLM-judged difficulty — differentiator */}
      {stats.labeling && stats.labeling.labeled_count > 0 && (
        <div className="bg-panel border border-line rounded-xl p-5 md:p-6 mb-6">
          <div className="flex items-center justify-between gap-3 mb-5">
            <h3 className="font-mono text-[10px] text-muted uppercase tracking-wide">Router vs LLM-judged difficulty</h3>
            <span className="font-mono text-[10px] text-muted hidden sm:inline">
              {stats.labeling.labeled_count} labeled queries · openai/gpt-oss-120b
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-[1.2fr_1fr] gap-6 items-center">
            <div>
              <div className="flex items-baseline gap-3 mb-2">
                <span className="font-display text-4xl font-bold text-cool">{stats.labeling.agreement_pct ?? '—'}%</span>
                <span className="font-mono text-[10px] text-muted">
                  live label agreement between the router&apos;s tier and an independent LLM judge
                </span>
              </div>
              <div className="h-2 rounded-full bg-surface border border-line overflow-hidden">
                <div className="h-full rounded-full transition-all duration-700"
                  style={{ width: `${Math.min(100, stats.labeling.agreement_pct ?? 0)}%`, background: 'var(--color-cool)' }} />
              </div>
              <p className="font-mono text-[10px] text-muted mt-3">
                Mean absolute error in difficulty score: {stats.labeling.mae ?? '—'}
                {' · '}
                held-out exact-tier accuracy is {EMMA_EVAL.tierAccuracyPct}%, a different test.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <MiniStat
                label="Over-routed"
                value={`${stats.labeling.over_routed} · ${stats.labeling.over_routed_pct}%`}
                note="spent more than needed"
                accent="text-signal"
              />
              <MiniStat
                label="Under-routed"
                value={`${stats.labeling.under_routed} · ${stats.labeling.under_routed_pct}%`}
                note="riskier than ideal"
                accent="text-danger"
              />
            </div>
          </div>
        </div>
      )}

      {/* stat cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 mb-10">
        <StatBox
          label="Requests routed"
          value={stats.total_requests}
          icon={<PathIcon />}
          color="primary"
        />
        <StatBox
          label="Cache hit rate"
          value={`${Math.round((stats.cache_hit_rate || 0) * 100)}%`}
          icon={<CacheIcon />}
          color="cool"
          sub={stats.total_requests > 0 ? `${Math.round((stats.cache_hit_rate || 0) * stats.total_requests)} served from cache` : null}
        />
        <StatBox
          label="Routing decision"
          value={`~${Math.round(SCORING.latencyMs)}ms`}
          icon={<PathIcon />}
          color="primary"
          sub="before the model call"
        />
        <StatBox
          label="End-to-end latency"
          value={`${avgLatency}ms`}
          icon={<SpeedIcon />}
          color="signal"
          sub="incl. provider model call"
        />
        <StatBox
          label="Success rate"
          value={`${successRate}%`}
          icon={<ShieldIcon />}
          color={successRate >= 99 ? 'cool' : successRate >= 95 ? 'signal' : 'danger'}
          sub={`${stats.failed_count || 0} failed · ${stats.fallback_count || 0} served by fallback`}
        />
        <StatBox
          label="Answer quality"
          value={stats.judged_quality_avg != null && stats.judged_quality_avg > 0 ? `${(stats.judged_quality_avg * 100).toFixed(0)}%` : '—'}
          icon={<StarIcon />}
          color={stats.judged_quality_avg >= 0.97 ? 'cool' : stats.judged_quality_avg >= 0.90 ? 'signal' : 'danger'}
          sub={stats.quality_judged_count > 0 ? `judge-scored ${stats.quality_judged_count} responses` : 'will appear after first response'}
        />
      </div>

      {/* Quality + feedback */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-10">
        <div className="bg-panel border border-line rounded-xl p-5">
          <h3 className="font-mono text-[10px] text-muted uppercase tracking-wide mb-1">Judge-measured quality</h3>
          <p className="font-mono text-[10px] text-muted mb-4">
            Every live response is scored 0–100 by an LLM judge in the background — zero added latency
          </p>
          <div className="flex items-baseline gap-2 mb-3">
            <span className={`font-display text-4xl font-bold ${stats.judged_quality_avg >= 0.9 ? 'text-cool' : stats.judged_quality_avg >= 0.75 ? 'text-signal' : 'text-danger'}`}>
              {stats.quality_judged_count > 0 ? `${(stats.judged_quality_avg * 100).toFixed(0)}%` : '—'}
            </span>
            <span className="font-mono text-[10px] text-muted">
              {stats.quality_judged_count > 0 ? `avg of ${stats.quality_judged_count} judge-scored responses` : 'awaiting first scored response'}
            </span>
          </div>
          {stats.quality_judged_count > 0 && (
            <div className="h-2 rounded-full bg-surface border border-line overflow-hidden">
              <div className="h-full rounded-full" style={{ width: `${Math.min(100, Math.round(stats.judged_quality_avg * 100))}%`, background: stats.judged_quality_avg >= 0.9 ? 'var(--color-cool)' : stats.judged_quality_avg >= 0.75 ? 'var(--color-signal)' : 'var(--color-danger)' }} />
            </div>
          )}
          <p className="font-mono text-[10px] text-muted mt-4">
            Scored by openai/gpt-oss-120b on Groq — penalizes refusals, hallucinations, and missing answers.
          </p>
        </div>

        <div className="bg-panel border border-line rounded-xl p-5">
          <h3 className="font-mono text-[10px] text-muted uppercase tracking-wide mb-4">User feedback</h3>
          {stats.feedback_total > 0 ? (
            <>
              <div className="flex items-center gap-6 mb-4">
                <div>
                  <p className="font-display text-4xl font-bold text-cool">
                    {Math.round(((stats.feedback_counts?.up || 0) / stats.feedback_total) * 100)}%
                  </p>
                  <p className="font-mono text-[10px] text-muted mt-1">{stats.feedback_total} ratings given</p>
                </div>
                <div className="flex-1 space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-mono text-[10px] text-muted">▲ up</span>
                    <span className="font-mono text-xs text-primary font-medium">{stats.feedback_counts?.up || 0}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-surface border border-line overflow-hidden">
                    <div className="h-full rounded-full" style={{ width: `${Math.round(((stats.feedback_counts?.up || 0) / stats.feedback_total) * 100)}%`, background: 'var(--color-cool)' }} />
                  </div>
                  <div className="flex items-center justify-between gap-3 mt-2">
                    <span className="font-mono text-[10px] text-muted">▼ down</span>
                    <span className="font-mono text-xs text-primary font-medium">{stats.feedback_counts?.down || 0}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-surface border border-line overflow-hidden">
                    <div className="h-full rounded-full" style={{ width: `${Math.round(((stats.feedback_counts?.down || 0) / stats.feedback_total) * 100)}%`, background: 'var(--color-danger)' }} />
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="h-24 border border-dashed border-line rounded-lg flex items-center justify-center">
              <p className="font-mono text-xs text-muted text-center px-6">
                No feedback yet — rate any response with the thumbs up/down on the results page.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Charts row 1: Cost comparison + Tier pie */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-10">
        {/* Cost comparison */}
        <div className="bg-panel border border-line rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-mono text-[10px] text-muted uppercase tracking-wide">Cost comparison</h3>
            {savedPct > 0 && <span className="font-mono text-xs font-semibold text-signal">{savedPct}% saved</span>}
          </div>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={costCompare} margin={{ top: 25, right: 0, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={p.line} vertical={false} />
              <XAxis dataKey="name" tick={tickStyle} axisLine={{ stroke: p.line }} />
              <YAxis tick={tickStyle} axisLine={{ stroke: p.line }} />
              <Tooltip contentStyle={tooltipStyle} formatter={(v) => [`$${v.toFixed(4)}`, 'cost']} />
              <Bar dataKey="value" radius={[4, 4, 0, 0]} barSize={48}>
                {costCompare.map((entry, i) => <Cell key={i} fill={entry.fill} />)}
                <LabelList dataKey="value" position="top" formatter={(v) => `$${v.toFixed(4)}`} style={{ ...tickStyle, fontSize: 10 }} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Tier distribution */}
        <div className="bg-panel border border-line rounded-xl p-5">
          <h3 className="font-mono text-[10px] text-muted uppercase tracking-wide mb-4">Tier distribution</h3>
          {pieData.length > 0 ? (
            <div className="flex items-center gap-6">
              <ResponsiveContainer width="50%" height={180}>
                <PieChart>
                  <Pie data={pieData} dataKey="value" nameKey="name" innerRadius={45} outerRadius={72} paddingAngle={3} strokeWidth={0}>
                    {pieData.map((entry) => <Cell key={entry.name} fill={entry.color} />)}
                  </Pie>
                  <Tooltip contentStyle={tooltipStyle} />
                </PieChart>
              </ResponsiveContainer>
              <div className="flex-1 space-y-3">
                {pieData.map((d) => (
                  <div key={d.name} className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full" style={{ background: d.color }} />
                      <span className="font-mono text-xs text-muted">{d.name}</span>
                    </div>
                    <span className="font-mono text-xs text-primary font-medium">{d.value}</span>
                  </div>
                ))}
                <div className="pt-2 border-t border-line">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] text-muted">Total</span>
                    <span className="font-mono text-xs text-primary font-semibold">{stats.total_requests}</span>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="h-[180px] flex items-center justify-center">
              <p className="font-mono text-xs text-muted">No data yet</p>
            </div>
          )}
        </div>
      </div>

      {/* Charts row 2: Cost over time + Latency */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-10">
        {/* Cost over time */}
        <div className="bg-panel border border-line rounded-xl p-5">
          <h3 className="font-mono text-[10px] text-muted uppercase tracking-wide mb-4">Cost over time</h3>
          {uniqueDays >= 2 ? (
            <ResponsiveContainer width="100%" height={200}>
              <LineChart data={timeSeriesData}>
                <CartesianGrid stroke={p.line} vertical={false} />
                <XAxis dataKey="date" tick={tickStyle} axisLine={{ stroke: p.line }} />
                <YAxis tick={tickStyle} axisLine={{ stroke: p.line }} />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontFamily: 'JetBrains Mono', fontSize: 10, paddingTop: 4 }} />
                <Line type="monotone" dataKey="You paid" stroke={p.cool} strokeWidth={2} dot={{ r: 3, fill: p.cool }} />
                <Line type="monotone" dataKey="Without routing" stroke={p.frontier} strokeWidth={2} strokeDasharray="4 3" dot={{ r: 3, fill: p.frontier }} />
              </LineChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-[200px] border border-dashed border-line rounded-lg flex items-center justify-center">
              <p className="font-mono text-xs text-muted">Trend fills in over multiple days</p>
            </div>
          )}
        </div>

        {/* Latency by tier */}
        <div className="bg-panel border border-line rounded-xl p-5">
          <h3 className="font-mono text-[10px] text-muted uppercase tracking-wide mb-1">Avg model-call latency by tier</h3>
          <p className="font-mono text-[10px] text-muted mb-4">
            Provider wall-clock time per tier, cache hits excluded. Routing adds
            ~{Math.round(SCORING.latencyMs)}ms before any model call. Bars include
            queueing and 429 backoff, so Groq&apos;s cheap tier can be slower than the
            frontier tier &mdash; this is not a measure of answer quality and a lower
            bar does not mean a worse tier.
          </p>
          {Object.keys(stats.avg_latency_by_tier || {}).length > 0 ? (
            <ResponsiveContainer width="100%" height={200}>
              <BarChart
                data={TIER_ORDER.filter((t) => stats.avg_latency_by_tier?.[t] != null).map((t) => ({
                  name: TIERS[t]?.provider ? `${TIER_LABELS[t] || t} · ${TIERS[t].provider}` : (TIER_LABELS[t] || t),
                  value: Math.round(stats.avg_latency_by_tier[t]),
                  color: p[t],
                }))}
                layout="vertical" margin={{ left: 0 }}
              >
                <CartesianGrid stroke={p.line} horizontal={false} />
                <XAxis type="number" tick={tickStyle} axisLine={{ stroke: p.line }} />
                <YAxis type="category" dataKey="name" tick={tickStyle} axisLine={{ stroke: p.line }} width={65} />
                <Tooltip contentStyle={tooltipStyle} formatter={(v) => [`${v}ms`, 'latency']} />
                <Bar dataKey="value" radius={[0, 4, 4, 0]} barSize={20}>
                  {TIER_ORDER.filter((t) => stats.avg_latency_by_tier?.[t] != null).map((t) => (
                    <Cell key={t} fill={p[t]} />
                  ))}
                  <LabelList dataKey="value" position="right" formatter={(v) => `${v}ms`} style={{ ...tickStyle, fontSize: 10 }} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-[200px] flex items-center justify-center">
              <p className="font-mono text-xs text-muted">No latency data yet</p>
            </div>
          )}
        </div>
      </div>

      {/* Multi-router comparison */}
      {compareData && compareData.modes && compareData.modes.length > 0 && (
        <div className="bg-panel border border-line rounded-xl p-5 mb-6">
          <h3 className="font-mono text-[10px] text-muted uppercase tracking-wide mb-3">Mode comparison</h3>
          <p className="font-mono text-[10px] text-muted mb-4">
            What {compareData.analyzed_requests} recent requests would cost with different thresholds.
            These are model calls only &mdash; cache hits and web searches are excluded, and the
            baseline is frontier pricing for that same {compareData.analyzed_requests}-request window,
            so they are lower than the headline saving above, which also counts cache.
          </p>
          <div className="grid grid-cols-3 gap-3">
            {compareData.modes.map((m) => {
              const isEconomy = m.mode === 'economy'
              const isBalanced = m.mode === 'balanced'
              const isQuality = m.mode === 'quality'
              const borderClass = isEconomy ? 'border-cool/20' : isBalanced ? 'border-signal/20' : 'border-danger/20'
              const textClass = isEconomy ? 'text-cool' : isBalanced ? 'text-signal' : 'text-danger'
              return (
                <div key={m.mode} className={`bg-surface border ${borderClass} rounded-lg p-3`}>
                  <div className={`font-mono text-[10px] font-semibold ${textClass} capitalize mb-1`}>{m.mode}</div>
                  <div className="font-display text-lg font-semibold text-primary">${m.estimated_cost.toFixed(4)}</div>
                  <div className="font-mono text-[10px] text-muted mt-1">Save {m.savings_pct}% vs all-frontier</div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Trust badges */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <TrustBadge
          icon={<ShieldCheckIcon />}
          title={
            failedCount === 0
              ? (fallbackCount > 0 ? `${fallbackCount} recovered by fallback` : 'No request dropped')
              : `${failedCount} failed after every tier`
          }
          desc={
            failedCount === 0
              ? 'Fallback steps in before any tier can drop a request.'
              : `${fallbackCount} served by fallback; the rest were logged as failed.`
          }
          color={failedCount === 0 ? 'cool' : 'signal'}
        />
        <TrustBadge
          icon={<CacheIcon />}
          title={`${Math.round((stats.cache_hit_rate || 0) * 100)}% cache hit rate`}
          desc="Near-duplicate queries served from cache, zero cost."
          color="signal"
        />
        <TrustBadge
          icon={<BoltIcon />}
          title={`${stats.total_requests} requests routed`}
          desc="Every query scored, routed, and logged in real time."
          color="primary"
        />
      </div>
    </section>
  )
}

function StatBox({ label, value, icon, color, sub }) {
  const colors = {
    primary: { text: 'text-primary', bar: 'bg-line' },
    cool: { text: 'text-cool', bar: 'bg-cool' },
    signal: { text: 'text-signal', bar: 'bg-signal' },
    danger: { text: 'text-danger', bar: 'bg-danger' },
  }
  const c = colors[color] || colors.primary
  return (
    <div className="bg-panel border border-line rounded-xl p-4 hover:border-signal/30 hover:-translate-y-0.5 transition-all relative overflow-hidden">
      <div className={`absolute inset-x-0 top-0 h-0.5 ${c.bar} opacity-60`} />
      <div className="flex items-center gap-2 mb-3">
        <div className={`w-7 h-7 rounded-md bg-surface border border-line flex items-center justify-center ${c.text}`}>
          {icon}
        </div>
        <p className="font-mono text-[10px] text-muted uppercase tracking-wide truncate">{label}</p>
      </div>
      <p className={`font-display text-2xl font-bold ${c.text}`}>{value}</p>
      {sub && <p className="font-mono text-[10px] text-muted mt-1">{sub}</p>}
    </div>
  )
}

function MiniStat({ label, value, note, accent }) {
  return (
    <div className="bg-surface border border-line rounded-lg p-3">
      <p className="font-mono text-[10px] text-muted uppercase tracking-wide mb-1">{label}</p>
      <p className={`font-display text-xl font-bold ${accent}`}>{value}</p>
      <p className="font-mono text-[10px] text-muted mt-0.5">{note}</p>
    </div>
  )
}

function TrustBadge({ icon, title, desc, color }) {
  const borderColor = color === 'cool' ? 'border-cool/20' : color === 'signal' ? 'border-signal/20' : 'border-line'
  const iconColor = color === 'cool' ? 'text-cool' : color === 'signal' ? 'text-signal' : 'text-primary'
  return (
    <div className={`border ${borderColor} rounded-xl p-4 bg-panel`}>
      <div className={`w-8 h-8 rounded-lg bg-surface border border-line flex items-center justify-center mb-3 ${iconColor}`}>
        {icon}
      </div>
      <p className="text-sm font-semibold text-primary mb-0.5">{title}</p>
      <p className="font-mono text-[11px] text-muted leading-relaxed">{desc}</p>
    </div>
  )
}

function PathIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  )
}

function CacheIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
    </svg>
  )
}

function SpeedIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
    </svg>
  )
}

function ShieldIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </svg>
  )
}

function ShieldCheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <polyline points="9 12 11 14 15 10" />
    </svg>
  )
}

function BoltIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
    </svg>
  )
}

function StarIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
    </svg>
  )
}
