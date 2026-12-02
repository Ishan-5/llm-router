import { useEffect, useState } from 'react'
import { fetchProviderHealth, fetchProviderTimeline, describeRequestError } from '../api'

// Provider health is a live operational view, not a historical report. The
// circuit breakers and key pools are in memory on the backend, so this page
// polls them and also replays the real failovers recorded in request logs.

const STATE_STYLE = {
  closed: { label: 'healthy', cls: 'border-cool/40 text-cool bg-cool/10' },
  half: { label: 'retrying', cls: 'border-signal/40 text-signal bg-signal/10' },
  open: { label: 'down', cls: 'border-danger/40 text-danger bg-danger/10' },
}

const EVENT_STYLE = {
  opened: { label: 'Circuit opened', tone: 'text-danger', dot: 'bg-danger' },
  closed: { label: 'Circuit recovered', tone: 'text-cool', dot: 'bg-cool' },
  half_open: { label: 'Half-open probe', tone: 'text-signal', dot: 'bg-signal' },
  chaos_on: { label: 'Outage simulated', tone: 'text-signal', dot: 'bg-signal' },
  chaos_off: { label: 'Simulation cleared', tone: 'text-muted', dot: 'bg-muted' },
  reset: { label: 'Breaker reset', tone: 'text-muted', dot: 'bg-muted' },
  failover: { label: 'Failover', tone: 'text-signal', dot: 'bg-signal' },
  failed: { label: 'Request failed', tone: 'text-danger', dot: 'bg-danger' },
}

const STATUS_STYLE = {
  healthy: 'border-cool/40 text-cool bg-cool/10',
  degraded: 'border-signal/40 text-signal bg-signal/10',
  outage: 'border-danger/40 text-danger bg-danger/10',
}

function Stat({ label, value, sub, tone = 'text-primary' }) {
  return (
    <div className="rounded-xl border border-line bg-base/60 px-4 py-3.5">
      <p className="font-mono text-[10px] uppercase tracking-wide text-muted">{label}</p>
      <p className={`font-display text-xl font-semibold mt-1 ${tone}`}>{value}</p>
      {sub && <p className="font-mono text-[10px] text-muted mt-0.5 truncate">{sub}</p>}
    </div>
  )
}

function TierCard({ circuit }) {
  const style = STATE_STYLE[circuit.state] || STATE_STYLE.closed
  const pool = circuit.pool
  const retry = circuit.retry_in_seconds
  return (
    <div className="rounded-xl border border-line bg-surface shadow-card px-4 py-3.5">
      <div className="flex items-center justify-between gap-2">
        <p className="font-display text-sm font-semibold text-primary capitalize">{circuit.tier}</p>
        <span className={`font-mono text-[10px] px-2 py-0.5 rounded-full border ${style.cls}`}>
          {style.label}
          {circuit.simulated ? ' · simulated' : ''}
        </span>
      </div>
      <div className="mt-3 space-y-1.5 font-mono text-[10px] text-muted">
        <p>
          breaker <span className="text-primary">{circuit.breaker_state}</span>
          {circuit.failures > 0 && <span> · {circuit.failures} failures</span>}
        </p>
        {circuit.state === 'open' && (
          <p>
            {retry > 0
              ? `retrying in ${Math.ceil(retry)}s`
              : 'retry window elapsed · next call probes'}
          </p>
        )}
        {circuit.opened_at && <p>opened {new Date(`${circuit.opened_at}Z`).toLocaleString()}</p>}
        {pool ? (
          <p>
            keys <span className="text-primary">{pool.available_keys}</span>/{pool.total_keys} available
            {pool.cooldown_keys > 0 && <span> · {pool.cooldown_keys} cooling down</span>}
          </p>
        ) : (
          <p>no managed key pool</p>
        )}
      </div>
    </div>
  )
}

function EventRow({ event }) {
  const meta = EVENT_STYLE[event.event] || {
    label: event.event,
    tone: 'text-muted',
    dot: 'bg-muted',
  }
  const detail = event.detail || {}
  const from = detail.from
  const to = detail.to
  return (
    <div className="flex items-start gap-3 py-2.5 border-b border-line/60 last:border-0">
      <span className={`mt-1.5 w-1.5 h-1.5 rounded-full shrink-0 ${meta.dot}`} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span className={`font-mono text-[11px] ${meta.tone}`}>{meta.label}</span>
          <span className="font-mono text-[10px] text-muted capitalize">{event.tier}</span>
          {event.kind === 'request' && from && to && (
            <span className="font-mono text-[10px] text-muted">
              {from} → {to}
            </span>
          )}
          <span className="font-mono text-[10px] text-muted ml-auto">
            {event.at ? new Date(`${event.at}Z`).toLocaleString() : ''}
          </span>
        </div>
        {detail.reason && (
          <p className="font-mono text-[10px] text-muted mt-0.5 truncate" title={detail.reason}>
            {detail.reason}
          </p>
        )}
        {detail.failures != null && (
          <p className="font-mono text-[10px] text-muted mt-0.5">
            {detail.failures} consecutive failures
            {detail.cooldown_seconds != null ? ` · ${detail.cooldown_seconds}s cooldown` : ''}
          </p>
        )}
      </div>
    </div>
  )
}

export default function HealthPage({ apiKey }) {
  const [health, setHealth] = useState(null)
  const [timeline, setTimeline] = useState(null)
  const [hours, setHours] = useState(24)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [reloadToken, setReloadToken] = useState(0)

  useEffect(() => {
    let cancelled = false
    fetchProviderHealth(apiKey)
      .then((res) => { if (!cancelled) setHealth(res) })
      .catch((e) => { if (!cancelled) setError(describeRequestError(e)) })
    return () => { cancelled = true }
  }, [apiKey, reloadToken])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    fetchProviderTimeline(100, hours, apiKey)
      .then((res) => { if (!cancelled) setTimeline(res) })
      .catch((e) => { if (!cancelled) setError(describeRequestError(e)) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [apiKey, hours, reloadToken])

  // Circuits are volatile; refresh while the tab is open.
  useEffect(() => {
    const id = setInterval(() => setReloadToken((n) => n + 1), 20000)
    return () => clearInterval(id)
  }, [])

  const summary = health?.summary
  const status = health?.status || 'healthy'
  const chaos = health?.chaos
  const events = timeline?.events || []

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <p className="font-mono text-[10px] text-muted uppercase tracking-wide">Provider health · failover timeline</p>
          <p className="font-mono text-[11px] text-muted">
            Circuit breaker state, managed key pools, and every failover the router served.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className={`font-mono text-[10px] px-2.5 py-1 rounded-full border ${STATUS_STYLE[status] || STATUS_STYLE.healthy}`}>
            {status}
          </span>
          <button
            onClick={() => setReloadToken((n) => n + 1)}
            className="font-mono text-[10px] px-2.5 py-1 rounded border border-line text-muted hover:text-primary hover:border-signal/40 transition"
          >
            refresh
          </button>
        </div>
      </div>

      {error && <p className="font-mono text-xs text-danger">{error}</p>}

      {chaos?.active && (
        <p className="font-mono text-[10px] text-signal border border-signal/40 bg-signal/10 rounded-lg px-3 py-2">
          Outage simulation is on for {chaos.tiers.join(', ') || 'no tiers'}. Breakers look open on purpose; clear it from the demo controls.
        </p>
      )}

      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Stat
            label="Routing tiers"
            value={`${summary.healthy}/${summary.tiers}`}
            sub="closed circuits"
            tone={summary.healthy === summary.tiers ? 'text-cool' : 'text-signal'}
          />
          <Stat label="Open" value={summary.open} sub="skipping calls" tone={summary.open ? 'text-danger' : 'text-primary'} />
          <Stat label="Half-open" value={summary.half_open} sub="probing recovery" tone={summary.half_open ? 'text-signal' : 'text-primary'} />
          <Stat
            label="Keys available"
            value={summary.keys_total ? `${summary.keys_available}/${summary.keys_total}` : '—'}
            sub="managed pools"
            tone={summary.keys_available === 0 && summary.keys_total > 0 ? 'text-danger' : 'text-primary'}
          />
        </div>
      )}

      {!health && !error && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => <div key={i} className="h-32 bg-line rounded-xl animate-pulse" />)}
        </div>
      )}

      {health?.circuits?.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {health.circuits.map((circuit) => <TierCard key={circuit.tier} circuit={circuit} />)}
        </div>
      )}

      <div className="rounded-xl border border-line bg-surface shadow-card">
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-line/70 flex-wrap">
          <div>
            <p className="font-display text-sm font-semibold text-primary">Failover timeline</p>
            <p className="font-mono text-[10px] text-muted">Circuit transitions plus this account&apos;s real failovers and failed calls.</p>
          </div>
          <div className="flex items-center gap-1">
            {[24, 168].map((h) => (
              <button
                key={h}
                onClick={() => setHours(h)}
                className={`font-mono text-[10px] px-2.5 py-1 rounded border transition ${
                  hours === h
                    ? 'border-signal/60 text-signal bg-signal/10'
                    : 'border-line text-muted hover:text-primary'
                }`}
              >
                {h === 24 ? '24h' : '7d'}
              </button>
            ))}
          </div>
        </div>
        <div className="px-4 py-1">
          {loading && !timeline && (
            <div className="space-y-2 py-3">{[1, 2, 3].map((i) => <div key={i} className="h-10 bg-line rounded animate-pulse" />)}</div>
          )}
          {!loading && events.length === 0 && (
            <p className="font-mono text-[11px] text-muted py-6 text-center">
              Nothing to report — no circuit changes, failovers, or failed calls in this window.
            </p>
          )}
          {events.map((event, index) => (
            <EventRow key={`${event.kind}:${event.id ?? event.at}:${event.event}:${index}`} event={event} />
          ))}
        </div>
      </div>
    </div>
  )
}
