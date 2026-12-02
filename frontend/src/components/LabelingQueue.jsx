import { useEffect, useState } from 'react'
import { fetchLabelingQueue, labelRequest, describeRequestError } from '../api'

// Thumbs up/down tells you an answer was good or bad. It does not tell the
// router what it should have done. This queue captures that second signal: the
// tier a human believes the request deserved, stored next to what the router
// chose. Agreement over time is the honest measure of routing quality.
const TIERS = ['cheap', 'mid', 'frontier']

function Stat({ label, value, sub, tone = 'text-primary' }) {
  return (
    <div className="rounded-xl border border-line bg-base/60 px-4 py-3.5">
      <p className="font-mono text-[10px] uppercase tracking-wide text-muted">{label}</p>
      <p className={`font-display text-xl font-semibold mt-1 ${tone}`}>{value}</p>
      {sub && <p className="font-mono text-[10px] text-muted mt-0.5 truncate">{sub}</p>}
    </div>
  )
}

function preview(text, max = 180) {
  if (!text) return '(no query stored)'
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max)}…` : clean
}

export default function LabelingQueue({ apiKey }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(null)
  const [onlyUnlabeled, setOnlyUnlabeled] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)

  useEffect(() => {
    let cancelled = false
    setError(null)
    fetchLabelingQueue(50, apiKey)
      .then((res) => { if (!cancelled) setData(res) })
      .catch((e) => { if (!cancelled) setError(describeRequestError(e)) })
    return () => { cancelled = true }
  }, [apiKey, reloadToken])

  async function applyLabel(id, tier) {
    setSaving(id)
    setError(null)
    try {
      await labelRequest(id, tier, apiKey)
      setReloadToken((n) => n + 1)
    } catch (e) {
      setError(describeRequestError(e))
    } finally {
      setSaving(null)
    }
  }

  const stats = data?.stats
  const items = (data?.items || []).filter((i) => (onlyUnlabeled ? !i.expected_tier : true))

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <p className="font-mono text-[10px] text-muted uppercase tracking-wide">Prompt feedback · labeling queue</p>
          <p className="font-mono text-[11px] text-muted">
            Mark the tier each request should have used. Down-voted requests float to the top.
          </p>
        </div>
        <label className="flex items-center gap-2 font-mono text-[10px] text-muted cursor-pointer">
          <input
            type="checkbox"
            checked={onlyUnlabeled}
            onChange={(e) => setOnlyUnlabeled(e.target.checked)}
            className="accent-[#6366f1]"
          />
          unlabeled only
        </label>
      </div>

      {error && <p className="font-mono text-xs text-danger">{error}</p>}
      {!data && !error && (
        <div className="space-y-2">{[1, 2, 3].map((i) => <div key={i} className="h-20 bg-line rounded-xl animate-pulse" />)}</div>
      )}

      {stats && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Stat label="Requests" value={(stats.requests_total || 0).toLocaleString()} />
          <Stat label="Labeled" value={(stats.labeled || 0).toLocaleString()} sub={`${stats.unlabeled || 0} unlabeled`} />
          <Stat
            label="Agreement"
            value={stats.agreement_pct == null ? '—' : `${stats.agreement_pct}%`}
            sub={stats.labeled ? `${stats.agrees} of ${stats.labeled} match` : 'label a few to measure'}
            tone={stats.agreement_pct == null ? 'text-muted' : stats.agreement_pct >= 70 ? 'text-cool' : 'text-signal'}
          />
          <Stat label="Queue shown" value={items.length} sub="down-voted first" />
        </div>
      )}

      {data && items.length === 0 && (
        <div className="rounded-xl border border-line bg-surface px-4 py-8 text-center">
          <p className="font-body text-sm text-primary">
            {onlyUnlabeled ? 'Nothing unlabeled in the current queue.' : 'No requests to review yet.'}
          </p>
          <p className="font-mono text-[10px] text-muted mt-1">
            Send a few requests, then come back to label them.
          </p>
        </div>
      )}

      <div className="space-y-2.5">
        {items.map((item) => {
          const agreed = item.expected_tier && item.expected_tier === item.tier
          return (
            <div key={item.id} className="rounded-xl border border-line bg-surface shadow-card px-4 py-3.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-line text-muted">
                  routed {item.tier || 'unknown'}
                </span>
                {item.intended_tier && item.intended_tier !== item.tier && (
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-signal/40 text-signal">
                    intended {item.intended_tier}
                  </span>
                )}
                {item.difficulty_score != null && (
                  <span className="font-mono text-[10px] text-muted">score {Number(item.difficulty_score).toFixed(2)}</span>
                )}
                {item.feature_tag && (
                  <span className="font-mono text-[10px] text-muted">{item.feature_tag}</span>
                )}
                {item.feedback && (
                  <span className={`font-mono text-[10px] px-1.5 py-0.5 rounded border ${
                    item.feedback === 'down'
                      ? 'border-danger/40 text-danger'
                      : 'border-cool/40 text-cool'
                  }`}>
                    thumbs {item.feedback}
                  </span>
                )}
                {item.expected_tier && (
                  <span className={`font-mono text-[10px] px-1.5 py-0.5 rounded border ${
                    agreed ? 'border-cool/40 text-cool' : 'border-danger/40 text-danger'
                  }`}>
                    labeled {item.expected_tier}{agreed ? ' · agrees' : ' · disagrees'}
                  </span>
                )}
                <span className="font-mono text-[10px] text-muted ml-auto">
                  {item.created_at ? new Date(item.created_at).toLocaleString() : ''}
                </span>
              </div>

              <p className="font-body text-xs text-primary mt-2">{preview(item.query)}</p>
              {item.feedback_reason && (
                <p className="font-mono text-[10px] text-muted mt-1">reason: {item.feedback_reason}</p>
              )}
              {item.route_reason && (
                <p className="font-mono text-[10px] text-muted mt-1 truncate" title={item.route_reason}>
                  router: {item.route_reason}
                </p>
              )}

              <div className="flex items-center gap-2 mt-2.5 flex-wrap">
                <span className="font-mono text-[10px] text-muted">should have been</span>
                {TIERS.map((tier) => (
                  <button
                    key={tier}
                    onClick={() => applyLabel(item.id, tier)}
                    disabled={saving === item.id}
                    className={`font-mono text-[10px] px-2.5 py-1 rounded border transition disabled:opacity-50 ${
                      item.expected_tier === tier
                        ? 'border-signal/60 text-signal bg-signal/10'
                        : 'border-line text-muted hover:text-signal hover:border-signal/40'
                    }`}
                  >
                    {tier}
                  </button>
                ))}
                {item.expected_tier && (
                  <button
                    onClick={() => applyLabel(item.id, null)}
                    disabled={saving === item.id}
                    className="font-mono text-[10px] px-2.5 py-1 rounded border border-line text-muted hover:text-danger hover:border-danger/40 transition disabled:opacity-50"
                  >
                    clear
                  </button>
                )}
                {saving === item.id && <span className="font-mono text-[10px] text-muted">saving…</span>}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
