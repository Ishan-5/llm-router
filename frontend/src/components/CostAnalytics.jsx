import { useEffect, useState } from 'react'
import { fetchAnalytics, fetchSpendInsights, downloadChargebackCsv, describeRequestError } from '../api'
import { useTheme } from '../useTheme'
import { SCORING } from '../productMetrics'
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell, LineChart, Line, CartesianGrid,
} from 'recharts'

const SCOPE_LABELS = {
  key_daily: "This key's daily budget",
  key_monthly: "This key's monthly budget",
  team_monthly: 'Team monthly budget',
}

// The one thing a finance owner opens this page to see: how much room is left,
// and whether the router has already started choosing cheaper models because
// there is none. The cap never rejects traffic, so the banner has to say what
// actually happens instead.
function BudgetBanner({ budget, downgrades, forecast }) {
  if (!budget || budget.state === 'unlimited') return null

  const exhausted = budget.state === 'exhausted'
  const warning = budget.state === 'warning'
  const tone = exhausted
    ? { wrap: 'border-danger/40 bg-danger/5', text: 'text-danger', bar: 'bg-danger' }
    : warning
      ? { wrap: 'border-signal/40 bg-signal/5', text: 'text-signal', bar: 'bg-signal' }
      : { wrap: 'border-line bg-surface', text: 'text-cool', bar: 'bg-cool' }

  const scope = SCOPE_LABELS[budget.scope] || 'Spend budget'
  const percent = budget.percent_used ?? 0
  const period = budget.period === 'day' ? 'day' : 'month'
  const burn = forecast?.daily_burn_usd ?? 0
  const projected = forecast?.projected_month_end_usd
  const runway = forecast?.runway_days
  const willExceed = Boolean(forecast?.will_exceed_budget)

  return (
    <div className={`border rounded-xl px-4 py-4 ${tone.wrap}`}>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="font-mono text-[10px] text-muted uppercase tracking-wide">{scope}</p>
        <span className={`font-mono text-[10px] uppercase tracking-wide ${tone.text}`}>
          {exhausted ? 'exhausted' : warning ? 'warning · above 80%' : 'healthy'}
        </span>
      </div>

      <div className="flex items-baseline justify-between gap-3 flex-wrap mt-1.5">
        <p className="font-mono text-sm text-primary">
          ${Number(budget.spent_usd).toFixed(2)}
          <span className="text-muted"> of ${Number(budget.budget_usd).toFixed(2)}</span>
        </p>
        <p className={`font-mono text-xs ${tone.text}`}>{percent}% used</p>
      </div>

      <div className="bg-line rounded-full h-2 overflow-hidden mt-1.5">
        <div className={`h-2 rounded-full transition-all ${tone.bar}`} style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
      </div>

      <div className="flex items-center justify-between gap-3 flex-wrap font-mono text-[10px] text-muted mt-1.5">
        <span>${Number(budget.remaining_usd ?? 0).toFixed(2)} left this {period}</span>
        {budget.team_name && <span>team: {budget.team_name}</span>}
      </div>

      <p className="font-mono text-[11px] text-primary leading-relaxed mt-2.5">
        {exhausted ? (
          <>
            The {scope.toLowerCase()} is used up. Nothing is blocked — requests keep
            working on the <span className="text-cool">cheap tier</span> until the {period} resets.
            Every response and log row says this budget caused the downgrade.
          </>
        ) : warning ? (
          <>
            {scope} is above 80%. At 100% requests keep working, but the router
            switches them to the <span className="text-cool">cheap tier</span> instead of
            rejecting them.
          </>
        ) : (
          <>Spend is tracked against this cap. At 100% requests fall back to the cheap tier rather than failing.</>
        )}
      </p>

      {forecast && (
        <div className="mt-3 pt-3 border-t border-line/60 grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <p className="font-mono text-[9px] text-muted uppercase tracking-wide">Burn / day</p>
            <p className="font-mono text-xs text-primary">${Number(burn).toFixed(4)}</p>
          </div>
          <div>
            <p className="font-mono text-[9px] text-muted uppercase tracking-wide">Projected month end</p>
            <p className={`font-mono text-xs ${willExceed ? 'text-danger' : 'text-primary'}`}>${Number(projected || 0).toFixed(2)}</p>
          </div>
          <div>
            <p className="font-mono text-[9px] text-muted uppercase tracking-wide">Runway</p>
            <p className={`font-mono text-xs ${runway != null && runway < 7 ? 'text-signal' : 'text-primary'}`}>
              {runway == null ? '—' : exhausted ? '0 days' : `${runway} days`}
            </p>
          </div>
          <div>
            <p className="font-mono text-[9px] text-muted uppercase tracking-wide">Forecast</p>
            <p className={`font-mono text-xs ${willExceed ? 'text-danger' : 'text-cool'}`}>{willExceed ? 'over cap' : 'on track'}</p>
          </div>
        </div>
      )}

      {downgrades > 0 && (
        <p className={`font-mono text-[10px] mt-2 ${tone.text}`}>
          {downgrades.toLocaleString()} request{downgrades === 1 ? '' : 's'} downgraded to cheap this month.
        </p>
      )}
    </div>
  )
}

const DARK_PALETTE = { line: '#1e293b', tick: '#64748b', grid: '#1e293b', bar: '#38bdf8', lineStroke: '#facc15', tooltipBg: '#0f172a', tooltipBorder: '#1e293b' }
const LIGHT_PALETTE = { line: '#E2E2DD', tick: '#6B7078', grid: '#E2E2DD', bar: '#0F766E', lineStroke: '#C2570C', tooltipBg: '#FFFFFF', tooltipBorder: '#E2E2DD' }

const TIER_COLORS_DARK = { cheap: '#38bdf8', mid: '#facc15', frontier: '#f87171' }
const TIER_COLORS_LIGHT = { cheap: '#0F766E', mid: '#C2570C', frontier: '#B91C1C' }
const PIE_COLORS_DARK = ['#38bdf8', '#facc15', '#f87171', '#a78bfa', '#34d399', '#fb923c', '#94a3b8']
const PIE_COLORS_LIGHT = ['#0F766E', '#C2570C', '#B91C1C', '#6D28D9', '#059669', '#EA580C', '#64748b']

function Stat({ label, value, sub }) {
  return (
    <div className="bg-surface border border-line rounded-xl shadow-card px-4 py-3">
      <div className="text-muted text-[10px] uppercase tracking-wide mb-1">{label}</div>
      <div className="text-primary font-mono text-lg font-semibold">{value}</div>
      {sub && <div className="text-muted text-[10px] mt-0.5">{sub}</div>}
    </div>
  )
}

function Section({ title, children }) {
  return (
    <div className="space-y-2">
      <h4 className="font-mono text-[10px] text-muted uppercase tracking-wide">{title}</h4>
      {children}
    </div>
  )
}

function TooltipStyle({ active, payload, label }) {
  if (!active || !payload?.length) return null
  return (
    <div className="bg-panel border border-line rounded-lg px-3 py-2 text-xs font-mono">
      <div className="text-muted mb-1">{label}</div>
      {payload.map((p, i) => (
        <div key={i} style={{ color: p.color }} className="flex justify-between gap-4">
          <span>{p.name}</span>
          <span>{typeof p.value === 'number' && p.name?.includes('cost') ? `$${p.value.toFixed(4)}` : p.value}</span>
        </div>
      ))}
    </div>
  )
}

function Delta({ label, value, suffix = '%', invert = false }) {
  if (value == null) return <div className="font-mono text-[10px] text-muted">{label}: n/a</div>
  const good = invert ? value < 0 : value > 0
  const bad = invert ? value > 0 : value < 0
  const tone = good ? 'text-cool' : bad ? 'text-danger' : 'text-muted'
  const sign = value > 0 ? '+' : ''
  return <div className="font-mono text-[10px] text-muted">{label}: <span className={tone}>{sign}{value}{suffix}</span></div>
}

export default function CostAnalytics({ apiKey }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState(null)
  const [insights, setInsights] = useState(null)
  const [insightsError, setInsightsError] = useState(null)
  const { isDark } = useTheme()

  const palette = isDark ? DARK_PALETTE : LIGHT_PALETTE
  const tierColors = isDark ? TIER_COLORS_DARK : TIER_COLORS_LIGHT
  const pieColors = isDark ? PIE_COLORS_DARK : PIE_COLORS_LIGHT

  useEffect(() => {
    fetchAnalytics(apiKey).then(setData).catch((e) => setError(describeRequestError(e)))
    fetchSpendInsights(24, apiKey).then(setInsights).catch((e) => setInsightsError(describeRequestError(e)))
  }, [apiKey])

  if (error) return <p className="font-mono text-xs text-danger">Failed to load analytics: {error}</p>
  if (!data) return <div className="space-y-3">{[1,2,3].map(i => <div key={i} className="h-20 bg-line rounded-xl animate-pulse" />)}</div>

  const { summary, tier_costs, model_costs, daily, latency_by_tier, top_expensive, teams = [], team_count = 0, budget, budget_downgrades_this_month = 0, forecast } = data

  const tierPieData = Object.entries(tier_costs).map(([name, value]) => ({ name, value: Math.round(value * 10000) / 10000 }))
  const modelBarData = Object.entries(model_costs)
    .map(([name, value]) => ({ name: name.split('/').pop(), fullName: name, cost: Math.round(value * 10000) / 10000 }))
    .sort((a, b) => b.cost - a.cost)

  async function handleExport() {
    setExporting(true)
    setExportError(null)
    try {
      await downloadChargebackCsv(30, apiKey)
    } catch (e) {
      setExportError(describeRequestError(e))
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <p className="font-mono text-[10px] text-muted uppercase tracking-wide">FinOps export</p>
          <p className="font-mono text-[11px] text-muted">Download a 30-day chargeback CSV by team, feature tag, and key.</p>
        </div>
        <div className="flex items-center gap-2">
          {exportError && <span className="font-mono text-[10px] text-danger">{exportError}</span>}
          <button
            onClick={handleExport}
            disabled={exporting}
            className="font-mono text-[10px] px-3 py-1.5 rounded border border-line text-primary hover:border-signal/50 hover:text-signal transition disabled:opacity-50"
          >
            {exporting ? 'Exporting…' : 'Export chargeback CSV'}
          </button>
        </div>
      </div>

      <BudgetBanner budget={budget} downgrades={budget_downgrades_this_month} forecast={forecast} />

      <Section title="Spend Insights (24h vs previous 24h)">
        <div className="bg-surface border border-line rounded-xl shadow-card p-4 space-y-3">
          {insightsError && <p className="font-mono text-[10px] text-danger">Failed to load insights: {insightsError}</p>}
          {!insights && !insightsError && <p className="font-mono text-[10px] text-muted">Loading spend insights...</p>}
          {insights?.current && insights?.previous && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <Stat label="Current Spend" value={`$${insights.current.cost_usd.toFixed(4)}`} sub={`${insights.current.requests} req`} />
                <Stat label="Previous Spend" value={`$${insights.previous.cost_usd.toFixed(4)}`} sub={`${insights.previous.requests} req`} />
                <Stat label="Cost / Req" value={`$${insights.current.avg_cost_per_request_usd.toFixed(5)}`} sub={`prev $${insights.previous.avg_cost_per_request_usd.toFixed(5)}`} />
                <Stat label="Cache Hit Rate" value={`${insights.current.cache_hit_rate_pct}%`} sub={`prev ${insights.previous.cache_hit_rate_pct}%`} />
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                <Delta label="Cost" value={insights.deltas?.cost_pct} invert />
                <Delta label="Requests" value={insights.deltas?.requests_pct} />
                <Delta label="Cost/req" value={insights.deltas?.avg_cost_per_request_pct} invert />
                <Delta label="Cache hit rate" value={insights.deltas?.cache_hit_rate_pp} suffix="pp" />
              </div>
              {insights.highlights?.length > 0 && (
                <div className="space-y-1">
                  {insights.highlights.map((h, i) => <p key={i} className="font-mono text-[10px] text-muted">• {h}</p>)}
                </div>
              )}
              {insights.recommendations?.length > 0 && (
                <div className="border border-signal/30 bg-signal/5 rounded-lg p-3 space-y-1">
                  <p className="font-mono text-[10px] text-signal uppercase tracking-wide">Recommended actions</p>
                  {insights.recommendations.map((r, i) => <p key={i} className="font-mono text-[10px] text-primary">- {r}</p>)}
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {[
                  ['Top Team Drivers', insights.drivers?.teams || [], 'team'],
                  ['Top Feature Drivers', insights.drivers?.feature_tags || [], 'feature_tag'],
                ].map(([title, rows, key]) => (
                  <div key={title} className="border border-line rounded-lg p-3">
                    <p className="font-mono text-[10px] text-muted uppercase tracking-wide mb-2">{title}</p>
                    <div className="space-y-1.5">
                      {rows.length === 0 && <p className="font-mono text-[10px] text-muted">No data</p>}
                      {rows.slice(0, 4).map((r) => (
                        <div key={r[key]} className="flex items-center justify-between gap-2 font-mono text-[10px]">
                          <span className="text-primary truncate">{r[key]}</span>
                          <span className={r.delta_cost_usd > 0 ? 'text-danger' : r.delta_cost_usd < 0 ? 'text-cool' : 'text-muted'}>
                            {r.delta_cost_usd > 0 ? '+' : ''}${r.delta_cost_usd.toFixed(4)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </Section>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Stat label="Total Spent" value={`$${summary.total_cost.toFixed(4)}`} />
        <Stat label="Savings" value={`$${summary.savings.toFixed(4)}`} sub={`${summary.savings_pct}% vs frontier · live`} />
        <Stat label="Cache Hit Rate" value={`${summary.cache_hit_rate}%`} sub={`$${summary.cache_savings.toFixed(4)} saved`} />
        <Stat label="Fallback Rate" value={`${summary.fallback_rate}%`} />
      </div>

      {teams.length > 0 && (
        <Section title="Spend by Team">
          <div className="bg-surface border border-line rounded-xl shadow-card overflow-x-auto">
            <table className="w-full text-xs min-w-[560px]">
              <thead>
                <tr className="border-b border-line">
                  <th className="text-left px-3 py-2 text-muted font-mono text-[10px] uppercase">Team</th>
                  <th className="text-right px-3 py-2 text-muted font-mono text-[10px] uppercase">Requests</th>
                  <th className="text-right px-3 py-2 text-muted font-mono text-[10px] uppercase">Spend</th>
                  <th className="text-right px-3 py-2 text-muted font-mono text-[10px] uppercase">All-frontier</th>
                  <th className="text-right px-3 py-2 text-muted font-mono text-[10px] uppercase">Saved</th>
                </tr>
              </thead>
              <tbody>
                {teams.map((team) => (
                  <tr key={team.team_id ?? '__untagged'} className="border-b border-line/50 hover:bg-panel transition-colors">
                    <td className="px-3 py-2">
                      <span className={`font-mono px-1.5 py-0.5 rounded border text-[10px] ${
                        team.team_id
                          ? 'text-signal bg-signal/10 border-signal/30'
                          : 'text-muted bg-panel border-line'
                      }`}>
                        {team.team_id ?? 'untagged'}
                      </span>
                      {team.cache_hits > 0 && (
                        <span className="ml-2 font-mono text-[10px] text-cool">{team.cache_hits} cached</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-primary font-mono text-right">{team.requests.toLocaleString()}</td>
                    <td className="px-3 py-2 text-primary font-mono text-right">${team.cost_usd.toFixed(4)}</td>
                    <td className="px-3 py-2 text-muted font-mono text-right">${team.hypothetical_cost_usd.toFixed(4)}</td>
                    <td className="px-3 py-2 text-right">
                      <span className="font-mono text-cool">${team.saved_usd.toFixed(4)}</span>
                      <span className="font-mono text-[10px] text-muted ml-1">{team.savings_pct}%</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {teams.every((team) => !team.team_id) ? (
            <p className="font-mono text-[10px] text-muted px-1">
              Every request so far is untagged. Assign a key to a team to tag its traffic automatically, or send <span className="text-primary">X-RouteWise-Team: growth</span> on a request.
            </p>
          ) : (
            team_count > teams.length && (
              <p className="font-mono text-[10px] text-muted px-1">
                Showing the {teams.length} teams that spend most, of {team_count} total.
              </p>
            )
          )}
        </Section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {daily.length > 0 && (
          <Section title="Cost Over Time">
            <div className="bg-surface border border-line rounded-xl shadow-card p-4 h-56">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={daily}>
                  <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} />
                  <XAxis dataKey="date" tick={{ fontSize: 10, fill: palette.tick }} tickFormatter={(v) => v.slice(5)} />
                  <YAxis tick={{ fontSize: 10, fill: palette.tick }} tickFormatter={(v) => `$${v}`} width={55} />
                  <Tooltip content={<TooltipStyle />} />
                  <Line type="monotone" dataKey="cost" stroke={palette.lineStroke} strokeWidth={2} dot={false} name="cost_usd" />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Section>
        )}

        {tierPieData.length > 0 && (
          <Section title="Cost by Tier">
            <div className="bg-surface border border-line rounded-xl shadow-card p-4 h-56 flex items-center">
              <ResponsiveContainer width="50%" height="100%">
                <PieChart>
                  <Pie data={tierPieData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={70} innerRadius={35}>
                    {tierPieData.map((entry) => (
                      <Cell key={entry.name} fill={tierColors[entry.name] || palette.tick} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(v) => `$${v.toFixed(4)}`} contentStyle={{ background: palette.tooltipBg, border: `1px solid ${palette.tooltipBorder}`, borderRadius: 8, fontSize: 11, fontFamily: 'monospace' }} />
                </PieChart>
              </ResponsiveContainer>
              <div className="flex-1 space-y-1.5 pl-2">
                {tierPieData.map((d) => (
                  <div key={d.name} className="flex items-center gap-2 text-xs">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: tierColors[d.name] || palette.tick }} />
                    <span className="text-muted flex-1">{d.name}</span>
                    <span className="font-mono text-primary">${d.value.toFixed(4)}</span>
                  </div>
                ))}
              </div>
            </div>
          </Section>
        )}

        {modelBarData.length > 0 && (
          <Section title="Cost by Model">
            <div className="bg-surface border border-line rounded-xl shadow-card p-4 h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={modelBarData} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} />
                  <XAxis type="number" tick={{ fontSize: 10, fill: palette.tick }} tickFormatter={(v) => `$${v}`} />
                  <YAxis type="category" dataKey="name" tick={{ fontSize: 10, fill: palette.tick }} width={100} />
                  <Tooltip content={<TooltipStyle />} />
                  <Bar dataKey="cost" fill={palette.bar} radius={[0, 4, 4, 0]} name="cost_usd" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Section>
        )}

        {Object.keys(latency_by_tier).length > 0 && (
          <Section title="Avg Latency by Tier">
            <div className="bg-surface border border-line rounded-xl shadow-card p-4">
              <div className="space-y-3">
                {Object.entries(latency_by_tier).map(([tier, ms]) => (
                  <div key={tier} className="flex items-center gap-3">
                    <span className={`font-mono text-xs px-2 py-0.5 rounded border ${
                      tier === 'cheap' ? 'text-cool bg-cool/10 border-cool/30'
                      : tier === 'mid' ? 'text-signal bg-signal/10 border-signal/30'
                      : 'text-danger bg-danger/10 border-danger/30'
                    }`}>{tier}</span>
                    <div className="flex-1 bg-line rounded-full h-2">
                      <div
                        className="h-2 rounded-full transition-all"
                        style={{
                          width: `${Math.min(100, (ms / 5000) * 100)}%`,
                          background: tierColors[tier] || palette.bar,
                        }}
                      />
                    </div>
                    <span className="font-mono text-xs text-primary w-16 text-right">{ms.toFixed(0)}ms</span>
                  </div>
                ))}
              </div>
              <p className="font-mono text-[10px] text-muted mt-4 leading-relaxed">
                Provider wall-clock time, cache hits excluded. Routing adds
                ~{Math.round(SCORING.latencyMs)}ms before the model call; bars
                include queueing and 429 backoff, so a slower tier is not a
                worse-quality tier.
              </p>
            </div>
          </Section>
        )}
      </div>

      {top_expensive.length > 0 && (
        <Section title="Most Expensive Queries">
          <div className="bg-surface border border-line rounded-xl shadow-card overflow-x-auto">
            <table className="w-full text-xs min-w-[520px]">
              <thead>
                <tr className="border-b border-line">
                  <th className="text-left px-3 py-2 text-muted font-mono text-[10px] uppercase">Query</th>
                  <th className="text-left px-3 py-2 text-muted font-mono text-[10px] uppercase">Tier</th>
                  <th className="text-left px-3 py-2 text-muted font-mono text-[10px] uppercase">Team</th>
                  <th className="text-left px-3 py-2 text-muted font-mono text-[10px] uppercase">Model</th>
                  <th className="text-right px-3 py-2 text-muted font-mono text-[10px] uppercase">Tokens</th>
                  <th className="text-right px-3 py-2 text-muted font-mono text-[10px] uppercase">Cost</th>
                </tr>
              </thead>
              <tbody>
                {top_expensive.map((r) => (
                  <tr key={r.id} className="border-b border-line/50 hover:bg-panel transition-colors">
                    <td className="px-3 py-2 text-primary truncate max-w-[200px]">{r.query}</td>
                    <td className="px-3 py-2">
                      <span className={`font-mono px-1.5 py-0.5 rounded border text-[10px] ${
                        r.tier === 'cheap' ? 'text-cool bg-cool/10 border-cool/30'
                        : r.tier === 'mid' ? 'text-signal bg-signal/10 border-signal/30'
                        : 'text-danger bg-danger/10 border-danger/30'
                      }`}>{r.tier}</span>
                    </td>
                    <td className="px-3 py-2 font-mono text-[10px] text-muted">{r.team_id ?? '-'}</td>
                    <td className="px-3 py-2 text-muted font-mono">{r.model?.split('/').pop()}</td>
                    <td className="px-3 py-2 text-primary font-mono text-right">{r.tokens?.toLocaleString()}</td>
                    <td className="px-3 py-2 text-primary font-mono text-right">${r.cost?.toFixed(4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
    </div>
  )
}
