import { useEffect, useState } from 'react'
import { fetchLogs, fetchLogDetail, downloadLogsCsv, describeRequestError } from '../api'
import Markdown from './Markdown'

const TIER_STYLES = {
  cheap: 'text-cool bg-cool/10 border-cool/30',
  mid: 'text-signal bg-signal/10 border-signal/30',
  frontier: 'text-danger bg-danger/10 border-danger/30',
  web: 'text-cool bg-cool/10 border-cool/30',
}

const SCOPE_LABELS = {
  key_daily: "this key's daily budget",
  key_monthly: "this key's monthly budget",
  team_monthly: "the team's monthly budget",
}

function formatTime(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  return d.toLocaleString('en-US', {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  })
}

function LogRow({ log, isExpanded, onToggle, apiKey }) {
  const [detail, setDetail] = useState(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (isExpanded && !detail) {
      setLoading(true)
      fetchLogDetail(log.id, apiKey).then(setDetail).catch(() => {}).finally(() => setLoading(false))
    }
  }, [isExpanded])

  const tierClass = TIER_STYLES[log.tier] || 'text-muted bg-panel border-line'

  return (
    <div className="border border-line rounded-xl overflow-hidden mb-2 shadow-card transition-all duration-200 hover:border-signal/30 hover:shadow-card-hover">
      {/* Summary row */}
      <button
        onClick={onToggle}
        className="w-full text-left px-4 py-3 bg-surface hover:bg-panel transition-colors flex items-center gap-3 text-xs"
      >
        <span className={`font-mono px-1.5 py-0.5 rounded-md border shrink-0 ${tierClass}`}>
          {log.tier}
        </span>
        {log.team_id && (
          <span className="font-mono text-[10px] text-signal bg-signal/10 border border-signal/30 px-1.5 py-0.5 rounded-md shrink-0 hidden sm:inline">
            {log.team_id}
          </span>
        )}
        {log.budget_capped && (
          <span
            title={SCOPE_LABELS[log.budget_scope] || 'a spend cap'}
            className="font-mono text-[10px] text-danger bg-danger/10 border border-danger/30 px-1.5 py-0.5 rounded-md shrink-0"
          >
            budget capped
          </span>
        )}
        <span className="text-primary truncate flex-1 font-mono">
          {log.query}
        </span>
        <span className="text-muted shrink-0 font-mono">
          ${log.cost_usd?.toFixed(4)}
        </span>
        <span className="text-muted shrink-0 font-mono hidden sm:inline">
          {log.latency_ms?.toFixed(0)}ms
        </span>
        {log.cache_hit && (
          <span className="text-cool shrink-0 font-mono hidden sm:inline">cache</span>
        )}
        <span className="text-muted shrink-0 hidden md:inline">
          {formatTime(log.created_at)}
        </span>
        <span className="text-muted shrink-0 ml-1">
          {isExpanded ? '▾' : '▸'}
        </span>
      </button>

      {/* Expanded detail */}
      {isExpanded && (
        <div className="border-t border-line bg-panel px-4 py-3 space-y-3 text-xs animate-[slide-in_0.15s_ease-out]">
          {log.budget_capped && (
            <p className="font-mono text-[11px] text-danger bg-danger/5 border border-danger/30 rounded-lg px-3 py-2 leading-relaxed">
              Downgraded to the cheap tier because {SCOPE_LABELS[log.budget_scope] || 'a spend cap'} was exhausted.
              The request was still answered — the cap changes the model, it does not reject traffic.
            </p>
          )}
          {/* Metadata grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <MetaCell label="Model" value={log.model_id} />
            <MetaCell label="Difficulty" value={log.difficulty_score?.toFixed(2) ?? '—'} />
            <MetaCell label="Input tokens" value={log.input_tokens?.toLocaleString() ?? '—'} />
            <MetaCell label="Output tokens" value={log.output_tokens?.toLocaleString() ?? '—'} />
            <MetaCell label="Cost" value={`$${log.cost_usd?.toFixed(4)}`} />
            <MetaCell label="Latency" value={`${log.latency_ms?.toFixed(0)}ms`} />
            <MetaCell
              label="Cache similarity"
              value={log.cache_similarity != null ? log.cache_similarity.toFixed(3) : '—'}
            />
            <MetaCell
              label="Tokens saved"
              value={log.tokens_saved_usd != null ? `$${log.tokens_saved_usd.toFixed(4)}` : '—'}
            />
            <MetaCell label="Fallback" value={log.fallback_used ? 'Yes' : 'No'} />
            <MetaCell
              label="Budget capped"
              value={log.budget_capped ? (SCOPE_LABELS[log.budget_scope] || 'yes') : 'No'}
            />
            <MetaCell label="Team" value={log.team_id ?? '-'} />
            <MetaCell label="Feature" value={log.feature_tag ?? '-'} />
            <MetaCell label="Intended tier" value={log.intended_tier ?? '—'} />
          </div>

          {/* Query + Response */}
          {loading ? (
            <div className="text-muted py-4 text-center">Loading detail…</div>
          ) : detail ? (
            <div className="space-y-2">
              {log.route_reason && (
                <DetailSection title="Routing decision">
                  <p className="font-mono text-[11px] text-primary leading-relaxed">{log.route_reason}</p>
                </DetailSection>
              )}
              <DetailSection title="Query">
                <p className="text-primary leading-relaxed">{detail.query}</p>
              </DetailSection>
              <DetailSection title="Response">
                {detail.response ? (
                  <div className="prose prose-sm dark:prose-invert max-w-none text-xs leading-relaxed
                    prose-p:my-1 prose-ul:my-1 prose-li:my-0.5
                    prose-code:font-mono prose-code:text-[10px] prose-code:bg-base prose-code:px-1 prose-code:py-0.5 prose-code:rounded
                    prose-pre:bg-base prose-pre:rounded-lg prose-pre:p-3 prose-pre:overflow-x-auto
                  ">
                    <Markdown>{detail.response}</Markdown>
                  </div>
                ) : (
                  <p className="text-muted italic">No response recorded</p>
                )}
              </DetailSection>
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}

function MetaCell({ label, value }) {
  return (
    <div className="bg-surface rounded-md px-2 py-1.5 border border-line">
      <div className="text-muted text-[10px] uppercase tracking-wide mb-0.5">{label}</div>
      <div className="text-primary font-mono truncate">{value}</div>
    </div>
  )
}

function DetailSection({ title, children }) {
  return (
    <div>
      <div className="text-muted text-[10px] uppercase tracking-wide mb-1.5 font-mono">{title}</div>
      <div className="bg-surface rounded-lg border border-line px-3 py-2">{children}</div>
    </div>
  )
}

export default function RequestLogs({ apiKey, showTitle = true }) {
  const [logs, setLogs] = useState([])
  const [error, setError] = useState(null)
  const [expandedId, setExpandedId] = useState(null)
  const [limit, setLimit] = useState(30)
  const [teamFilter, setTeamFilter] = useState('')
  const [tagFilter, setTagFilter] = useState('')
  const [tierFilter, setTierFilter] = useState('')
  const [cacheFilter, setCacheFilter] = useState('')
  const [budgetFilter, setBudgetFilter] = useState('')
  const [queryFilter, setQueryFilter] = useState('')
  const [exporting, setExporting] = useState(false)

  function load() {
    setError(null)
    const filters = {}
    if (teamFilter.trim()) filters.team_id = teamFilter.trim()
    if (tagFilter.trim()) filters.feature_tag = tagFilter.trim()
    if (tierFilter) filters.tier = tierFilter
    if (cacheFilter !== '') filters.cache_hit = cacheFilter
    if (budgetFilter !== '') filters.budget_capped = budgetFilter
    if (queryFilter.trim()) filters.q = queryFilter.trim()
    fetchLogs(limit, apiKey, filters).then(setLogs).catch((e) => setError(describeRequestError(e)))
  }

  useEffect(load, [limit, apiKey, teamFilter, tagFilter, tierFilter, cacheFilter, budgetFilter, queryFilter])

  const teamOptions = Array.from(new Set(logs.map((l) => l.team_id).filter(Boolean))).slice(0, 20)
  const tagOptions = Array.from(new Set(logs.map((l) => l.feature_tag).filter(Boolean))).slice(0, 20)

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        {showTitle && <h3 className="font-display text-lg font-semibold">Request Logs</h3>}
        <div className="flex items-center gap-2 ml-auto">
          <select
            value={limit}
            onChange={(e) => setLimit(Number(e.target.value))}
            className="bg-surface border border-line rounded px-2 py-1 text-xs text-primary font-mono shadow-card"
          >
            <option value={10}>10</option>
            <option value={30}>30</option>
            <option value={50}>50</option>
            <option value={100}>100</option>
          </select>
          <button
            onClick={async () => {
              setExporting(true)
              try {
                const filters = {}
                if (teamFilter.trim()) filters.team_id = teamFilter.trim()
                if (tagFilter.trim()) filters.feature_tag = tagFilter.trim()
                if (tierFilter) filters.tier = tierFilter
                if (cacheFilter !== '') filters.cache_hit = cacheFilter
                if (budgetFilter !== '') filters.budget_capped = budgetFilter
                if (queryFilter.trim()) filters.q = queryFilter.trim()
                await downloadLogsCsv(Math.max(limit, 1000), apiKey, filters)
              } catch (e) { setError(describeRequestError(e)) } finally { setExporting(false) }
            }}
            disabled={exporting}
            className="text-muted hover:text-primary transition-colors text-xs font-mono disabled:opacity-50"
          >
            {exporting ? 'exporting…' : 'export csv'}
          </button>
          <button
            onClick={load}
            className="text-muted hover:text-primary transition-colors text-xs font-mono"
          >
            ↻ refresh
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
        <input value={queryFilter} onChange={(e) => setQueryFilter(e.target.value)} placeholder="Search query" className="bg-surface border border-line rounded px-2 py-1.5 text-xs font-mono text-primary placeholder:text-muted" />
        <input list="rw-team-options" value={teamFilter} onChange={(e) => setTeamFilter(e.target.value)} placeholder="Team" className="bg-surface border border-line rounded px-2 py-1.5 text-xs font-mono text-primary placeholder:text-muted" />
        <input list="rw-tag-options" value={tagFilter} onChange={(e) => setTagFilter(e.target.value)} placeholder="Feature tag" className="bg-surface border border-line rounded px-2 py-1.5 text-xs font-mono text-primary placeholder:text-muted" />
        <select value={tierFilter} onChange={(e) => setTierFilter(e.target.value)} className="bg-surface border border-line rounded px-2 py-1.5 text-xs font-mono text-primary"><option value="">All tiers</option><option value="cheap">cheap</option><option value="mid">mid</option><option value="frontier">frontier</option><option value="web">web</option></select>
        <select value={cacheFilter} onChange={(e) => setCacheFilter(e.target.value)} className="bg-surface border border-line rounded px-2 py-1.5 text-xs font-mono text-primary"><option value="">Cache: any</option><option value="true">cache hit</option><option value="false">cache miss</option></select>
        <select value={budgetFilter} onChange={(e) => setBudgetFilter(e.target.value)} className="bg-surface border border-line rounded px-2 py-1.5 text-xs font-mono text-primary"><option value="">Budget: any</option><option value="true">capped</option><option value="false">not capped</option></select>
        <datalist id="rw-team-options">{teamOptions.map((t) => <option key={t} value={t} />)}</datalist>
        <datalist id="rw-tag-options">{tagOptions.map((t) => <option key={t} value={t} />)}</datalist>
      </div>

      {error && (
        <p className="font-mono text-xs text-danger">Failed to load logs: {error}</p>
      )}

      {logs.length === 0 && !error ? (
        <p className="text-muted text-xs py-8 text-center">No logs yet. Send a query to get started.</p>
      ) : (
        <div className="space-y-0">
          {logs.map((log) => (
            <LogRow
              key={log.id}
              log={log}
              isExpanded={expandedId === log.id}
              onToggle={() => setExpandedId(expandedId === log.id ? null : log.id)}
              apiKey={apiKey}
            />
          ))}
        </div>
      )}
    </div>
  )
}
