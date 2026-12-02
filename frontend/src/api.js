import { API_BASE, API_KEY } from './config'

// fetch() rejecting is NOT an HTTP error: the request never got a reply at all
// (dropped connection, the service restarting, or CORS). The browser only
// reports "Failed to fetch", which reads to a visitor as if the site were
// broken rather than as a blip, so translate it -- and the raw rate-limit text
// -- into something they can act on.
const NETWORK_ERROR =
  "Couldn't reach the router — it may be restarting or your connection dropped. Try again in a few seconds."
const RATE_LIMIT_ERROR = "Too many requests — wait a moment and try again."

export function describeRequestError(err) {
  // Callers hand us either an Error (a rejected fetch) or a bare detail string
  // from a stream's error event, so normalise both before matching.
  const raw = typeof err === 'string' ? err : String(err?.message ?? '')
  if (err?.name === 'AbortError') return raw
  // Chrome, Firefox and Safari word the same failure differently:
  // "Failed to fetch" / "NetworkError when attempting to fetch resource." /
  // "Load failed".
  if (/failed to fetch|networkerror|load failed/i.test(raw)) return NETWORK_ERROR
  if (/rate limit|too many requests/i.test(raw)) return RATE_LIMIT_ERROR
  return raw || 'Request failed'
}

function _getUserKeys() {
  try {
    const saved = localStorage.getItem('byom_config')
    if (!saved) return {}
    const parsed = JSON.parse(saved)
    const keys = {}
    Object.entries(parsed).forEach(([tier, cfg]) => {
      if (cfg.api_key) keys[tier] = cfg.api_key
    })
    return keys
  } catch {
    return {}
  }
}

function _getByomConfig() {
  try {
    const saved = localStorage.getItem('byom_config')
    if (!saved) return {}
    const parsed = JSON.parse(saved)
    const config = {}
    Object.entries(parsed).forEach(([tier, cfg]) => {
      if (cfg.provider && cfg.model_id) config[tier] = { provider: cfg.provider, model_id: cfg.model_id }
    })
    return config
  } catch {
    return {}
  }
}

const THRESHOLD_KEY = 'router_threshold'
let _sharedThreshold = (() => {
  try { return parseFloat(localStorage.getItem(THRESHOLD_KEY)) || 1.0 } catch { return 1.0 }
})()
export function getSharedThreshold() { return _sharedThreshold }
export function setSharedThreshold(v) { _sharedThreshold = v; localStorage.setItem(THRESHOLD_KEY, String(v)) }

const MODEL_ID_KEY = 'model_id'
let _sharedModelId = (() => {
  try { return localStorage.getItem(MODEL_ID_KEY) || null } catch { return null }
})()

export function getSharedModelId() { return _sharedModelId }
export function setSharedModelId(v) {
  _sharedModelId = v
  try { v ? localStorage.setItem(MODEL_ID_KEY, String(v)) : localStorage.removeItem(MODEL_ID_KEY) } catch {}
}

// Which difficulty policies the backend can actually load right now, so the
// selector never offers a policy whose artifact failed to validate.
export async function fetchRoutePolicies() {
  try {
    const res = await fetch(`${API_BASE}/route/policies`, {
      headers: { 'Authorization': `Bearer ${API_KEY}` },
    })
    if (!res.ok) return { default: 'generic', available_modes: ['generic'], policies: [] }
    return await res.json()
  } catch {
    return { default: 'generic', available_modes: ['generic'], policies: [] }
  }
}

export async function routeQueryStream(query, overrideTier = null, bypassCache = false, onChunk, onMeta, onDone, onError, signal, threshold = null, messages = null, supportMode = null, apiKey = null) {
  const userKeys = _getUserKeys()
  const byomConfig = _getByomConfig()
  const bearerKey = apiKey || API_KEY

  const body = { query }
  if (overrideTier) body.override_tier = overrideTier
  if (bypassCache) body.bypass_cache = true
  if (Object.keys(userKeys).length > 0) body.user_api_keys = userKeys
  if (Object.keys(byomConfig).length > 0) body.byom_config = byomConfig
  // Lisa and Kate have fixed cuts, so threshold is meaningless for them. Send it
  // only for Emma, otherwise the router gets two conflicting band instructions.
  if (supportMode && supportMode !== 'generic') body.support_mode = supportMode
  else {
    const t = threshold ?? _sharedThreshold
    if (t != null) body.threshold = t
  }
  if (messages && messages.length > 0) body.messages = messages

  const res = await fetch(`${API_BASE}/route/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${bearerKey}` },
    body: JSON.stringify(body),
    signal,
  })

  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Request failed' }))
    throw new Error(err.detail || 'Request failed')
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue
      try {
        const event = JSON.parse(line.slice(6))
        if (event.type === 'chunk') onChunk?.(event.text)
        else if (event.type === 'meta') onMeta?.(event)
        else if (event.type === 'done') onDone?.(event)
        else if (event.type === 'error') onError?.(event.detail)
      } catch {}
    }
  }
}

export async function routeQuery(query, overrideTier = null, bypassCache = false, signal, threshold = null, messages = null, supportMode = null, apiKey = null) {
  const userKeys = _getUserKeys()
  const byomConfig = _getByomConfig()
  const bearerKey = apiKey || API_KEY

  const body = { query }
  if (overrideTier) body.override_tier = overrideTier
  if (bypassCache) body.bypass_cache = true
  if (Object.keys(userKeys).length > 0) body.user_api_keys = userKeys
  if (Object.keys(byomConfig).length > 0) body.byom_config = byomConfig
  // Same rule as the streaming path: fixed-cut models ignore threshold.
  if (supportMode && supportMode !== 'generic') body.support_mode = supportMode
  else {
    const t = threshold ?? _sharedThreshold
    if (t != null) body.threshold = t
  }
  if (messages && messages.length > 0) body.messages = messages

  const res = await fetch(`${API_BASE}/route`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${bearerKey}` },
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Request failed' }))
    throw new Error(err.detail || 'Request failed')
  }
  return res.json()
}

// Ask the router to explain a decision it would make. Same scoring inputs as
// /route, but the backend stops at the decision and calls no model, so this is
// free to hit. Pass the values the original request used so the explanation
// matches what actually happened.
export async function explainRoute(query, { overrideTier = null, threshold = null, messages = null, supportMode = null } = {}) {
  const body = { query }
  if (overrideTier) body.override_tier = overrideTier
  // Same rule as /route: fixed-cut policies ignore the sensitivity threshold.
  if (supportMode && supportMode !== 'generic') body.support_mode = supportMode
  else if (threshold != null) body.threshold = threshold
  if (messages && messages.length > 0) body.messages = messages

  const res = await fetch(`${API_BASE}/route/explain`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${API_KEY}` },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Explain failed' }))
    throw new Error(err.detail || 'Explain failed')
  }
  return res.json()
}

export async function sendFeedback(requestLogId, feedback, reason = '', expectedTier = null) {
  const body = { request_log_id: requestLogId, feedback, reason }
  if (expectedTier) body.expected_tier = expectedTier
  const res = await fetch(`${API_BASE}/route/feedback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${API_KEY}` },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Feedback failed' }))
    throw new Error(err.detail || 'Feedback failed')
  }
  return res.json()
}

export async function labelRequest(requestLogId, expectedTier, key) {
  const authKey = key || API_KEY
  const res = await fetch(`${API_BASE}/route/label`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${authKey}` },
    body: JSON.stringify({ request_log_id: requestLogId, expected_tier: expectedTier || null }),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Label failed' }))
    throw new Error(err.detail || 'Label failed')
  }
  return res.json()
}

export async function fetchLabelingQueue(limit = 25, key) {
  const authKey = key || API_KEY
  const res = await fetch(`${API_BASE}/labeling/queue?limit=${encodeURIComponent(limit)}`, {
    headers: { 'Authorization': `Bearer ${authKey}` },
  })
  if (!res.ok) throw new Error('Could not load the labeling queue')
  return res.json()
}

export async function fetchStats(key) {
  const headers = key
    ? { 'Authorization': `Bearer ${key}` }
    : { 'Authorization': `Bearer ${API_KEY}` }
  const res = await fetch(`${API_BASE}/stats`, { headers })
  if (!res.ok) throw new Error('Could not load stats')
  return res.json()
}

export async function fetchProviders() {
  const res = await fetch(`${API_BASE}/providers`)
  if (!res.ok) throw new Error('Could not load providers')
  return res.json()
}

export async function fetchConfig() {
  let token = null
  try {
    const { supabase } = await import('./supabase')
    const { data: { session } } = await supabase.auth.getSession()
    token = session?.access_token || null
  } catch {}
  const res = await fetch(`${API_BASE}/config`, {
    headers: token ? { 'Authorization': `Bearer ${token}` } : {}
  })
  if (!res.ok) throw new Error('Could not load config')
  const data = await res.json()
  if (!token) {
    try {
      const saved = JSON.parse(localStorage.getItem('byom_config') || '{}')
      Object.entries(saved).forEach(([tier, cfg]) => {
        if (cfg.enabled) data[tier] = { model_id: cfg.model_id, provider: cfg.provider }
      })
    } catch {}
  }
  return data
}

export async function saveConfig(tierConfigs) {
  const res = await fetch(`${API_BASE}/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${API_KEY}` },
    body: JSON.stringify(tierConfigs),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Save failed' }))
    throw new Error(err.detail || 'Save failed')
  }
  return res.json()
}

export async function resetConfig() {
  const res = await fetch(`${API_BASE}/config`, {
    method: 'DELETE',
    headers: { 'Authorization': `Bearer ${API_KEY}` },
  })
  if (!res.ok) throw new Error('Reset failed')
  return res.json()
}

export async function fetchPricing() {
  const res = await fetch(`${API_BASE}/pricing`)
  if (!res.ok) throw new Error('Could not load pricing')
  return res.json()
}

export async function fetchLogs(limit = 50, key, filters = {}) {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 50)))
  const authKey = key || API_KEY
  const params = new URLSearchParams({ limit: String(safeLimit) })
  for (const [k, v] of Object.entries(filters || {})) {
    if (v === null || v === undefined || v === '') continue
    params.set(k, String(v))
  }
  const res = await fetch(`${API_BASE}/logs?${params.toString()}`, {
    headers: { 'Authorization': `Bearer ${authKey}` },
  })
  if (!res.ok) throw new Error('Could not load logs')
  return res.json()
}

export async function downloadLogsCsv(limit = 1000, key, filters = {}) {
  const authKey = key || API_KEY
  const params = new URLSearchParams({ limit: String(Math.max(1, Math.min(5000, Math.floor(Number(limit) || 1000)))) })
  for (const [k, v] of Object.entries(filters || {})) {
    if (v === null || v === undefined || v === '') continue
    params.set(k, String(v))
  }
  const headers = authKey ? { 'Authorization': `Bearer ${authKey}` } : {}
  if (!headers['Authorization']) throw new Error('Configure an API key to export logs')
  const res = await fetch(`${API_BASE}/export/logs.csv?${params.toString()}`, { headers })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || 'Export failed')
  }
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'routewise-logs.csv'
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export async function fetchLogDetail(logId, key) {
  const safeId = Math.floor(Number(logId))
  if (!Number.isFinite(safeId) || safeId <= 0) throw new Error('Invalid log ID')
  const authKey = key || API_KEY
  const res = await fetch(`${API_BASE}/logs/${safeId}`, {
    headers: { 'Authorization': `Bearer ${authKey}` },
  })
  if (!res.ok) throw new Error('Log entry not found')
  return res.json()
}

export async function fetchAnalytics(key) {
  const authKey = key || API_KEY
  const res = await fetch(`${API_BASE}/analytics`, {
    headers: { 'Authorization': `Bearer ${authKey}` },
  })
  if (!res.ok) throw new Error('Could not load analytics')
  return res.json()
}

export async function fetchSpendInsights(windowHours = 24, key) {
  const authKey = key || API_KEY
  const headers = {}
  if (authKey) {
    headers['Authorization'] = `Bearer ${authKey}`
  } else {
    try {
      const { supabase } = await import('./supabase')
      const { data: { session } } = await supabase.auth.getSession()
      if (session?.access_token) headers['Authorization'] = `Bearer ${session.access_token}`
    } catch {}
  }
  if (!headers['Authorization']) throw new Error('Sign in or configure an API key to view spend insights')
  const res = await fetch(`${API_BASE}/spend-insights?window_hours=${encodeURIComponent(windowHours)}`, { headers })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || 'Failed to load spend insights')
  }
  return res.json()
}

export async function downloadChargebackCsv(days = 30, key) {
  const authKey = key || API_KEY
  const headers = {}
  if (authKey) {
    headers['Authorization'] = `Bearer ${authKey}`
  } else {
    try {
      const { supabase } = await import('./supabase')
      const { data: { session } } = await supabase.auth.getSession()
      if (session?.access_token) headers['Authorization'] = `Bearer ${session.access_token}`
    } catch {}
  }
  if (!headers['Authorization']) throw new Error('Sign in or configure an API key to export')
  const res = await fetch(`${API_BASE}/export/chargeback.csv?days=${encodeURIComponent(days)}`, { headers })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || 'Export failed')
  }
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `routewise-chargeback-${days}d.csv`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

async function _anyAuthHeaders(key) {
  const authKey = key || API_KEY
  const headers = {}
  if (authKey) {
    headers['Authorization'] = `Bearer ${authKey}`
  } else {
    try {
      const { supabase } = await import('./supabase')
      const { data: { session } } = await supabase.auth.getSession()
      if (session?.access_token) headers['Authorization'] = `Bearer ${session.access_token}`
    } catch {}
  }
  return headers
}

export async function fetchTagAnalytics(days = 30, key) {
  const headers = await _anyAuthHeaders(key)
  if (!headers['Authorization']) throw new Error('Sign in or configure an API key to view tag analytics')
  const res = await fetch(`${API_BASE}/analytics/tags?days=${encodeURIComponent(days)}`, { headers })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || 'Failed to load tag analytics')
  }
  return res.json()
}

export async function fetchSavingsReport(days = 30, key) {
  const headers = await _anyAuthHeaders(key)
  if (!headers['Authorization']) throw new Error('Sign in or configure an API key to view the savings report')
  const res = await fetch(`${API_BASE}/report/savings?days=${encodeURIComponent(days)}`, { headers })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || 'Failed to load the savings report')
  }
  return res.json()
}

export async function fetchProviderHealth(key) {
  const headers = await _anyAuthHeaders(key)
  if (!headers['Authorization']) throw new Error('Sign in or configure an API key to view provider health')
  const res = await fetch(`${API_BASE}/providers/health`, { headers })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || 'Failed to load provider health')
  }
  return res.json()
}

export async function fetchProviderTimeline(limit = 50, hours = 24, key) {
  const headers = await _anyAuthHeaders(key)
  if (!headers['Authorization']) throw new Error('Sign in or configure an API key to load the failover timeline')
  const params = new URLSearchParams({ limit: String(limit), hours: String(hours) })
  const res = await fetch(`${API_BASE}/providers/timeline?${params}`, { headers })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || 'Failed to load the failover timeline')
  }
  return res.json()
}

// ------------------------------------------------------------------
// Teams: the budget bucket keys belong to
//
// These endpoints are owner-only, so they need the Supabase session rather
// than the shared demo key. Every mutation invalidates the backend's team
// cache on the server side; the dashboard just reloads the list.
// ------------------------------------------------------------------

async function _userHeaders() {
  try {
    const { supabase } = await import('./supabase')
    const { data: { session } } = await supabase.auth.getSession()
    if (session?.access_token) return { 'Authorization': `Bearer ${session.access_token}` }
  } catch {}
  return {}
}

async function _userFetch(url, opts = {}) {
  const headers = await _userHeaders()
  const res = await fetch(url, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...headers, ...(opts.headers || {}) },
  })
  if (!res.ok) {
    let detail = `HTTP ${res.status}`
    try {
      const body = await res.json()
      if (body?.detail) detail = body.detail
    } catch {}
    throw new Error(typeof detail === 'string' ? detail : JSON.stringify(detail))
  }
  return res.json()
}

export function fetchTeams() {
  return _userFetch(`${API_BASE}/teams`)
}

export function createTeam(name, monthlyBudgetUsd = null) {
  return _userFetch(`${API_BASE}/teams`, {
    method: 'POST',
    body: JSON.stringify({ name, monthly_budget_usd: monthlyBudgetUsd }),
  })
}

export function updateTeam(id, patch) {
  return _userFetch(`${API_BASE}/teams/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  })
}

export function deleteTeam(id) {
  return _userFetch(`${API_BASE}/teams/${id}`, { method: 'DELETE' })
}

export async function fetchSettings() {
  let token = null
  try {
    const { supabase } = await import('./supabase')
    const { data: { session } } = await supabase.auth.getSession()
    token = session?.access_token || null
  } catch {}
  if (!token) {
    const local = _sharedThreshold ?? 1.0
    return { router_threshold: local }
  }
  const res = await fetch(`${API_BASE}/settings`, {
    headers: { 'Authorization': `Bearer ${token}` }
  })
  if (!res.ok) return { router_threshold: _sharedThreshold ?? 1.0 }
  const data = await res.json()
  _sharedThreshold = data.router_threshold ?? _sharedThreshold ?? 1.0
  localStorage.setItem(THRESHOLD_KEY, String(_sharedThreshold))
  return data
}

export async function saveSettings(router_threshold) {
  let token = null
  try {
    const { supabase } = await import('./supabase')
    const { data: { session } } = await supabase.auth.getSession()
    token = session?.access_token || null
  } catch {}
  if (!token) {
    _sharedThreshold = router_threshold
    localStorage.setItem(THRESHOLD_KEY, String(router_threshold))
    return { router_threshold }
  }
  const res = await fetch(`${API_BASE}/settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
    body: JSON.stringify({ router_threshold }),
  })
  if (!res.ok) throw new Error('Failed to save settings')
  return res.json()
}

export async function fetchCalibrate() {
  const headers = {}
  try {
    const { supabase } = await import('./supabase')
    const { data: { session } } = await supabase.auth.getSession()
    if (session?.access_token) headers['Authorization'] = `Bearer ${session.access_token}`
  } catch {}
  if (!headers['Authorization'] && API_KEY) headers['Authorization'] = `Bearer ${API_KEY}`
  if (!headers['Authorization']) throw new Error('Sign in or configure an API key to calibrate')
  const res = await fetch(`${API_BASE}/calibrate`, { headers })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || 'Failed to calibrate')
  }
  return res.json()
}

export async function fetchCompare() {
  const headers = {}
  try {
    const { supabase } = await import('./supabase')
    const { data: { session } } = await supabase.auth.getSession()
    if (session?.access_token) headers['Authorization'] = `Bearer ${session.access_token}`
  } catch {}
  if (!headers['Authorization'] && API_KEY) headers['Authorization'] = `Bearer ${API_KEY}`
  if (!headers['Authorization']) throw new Error('Sign in or configure an API key to compare')
  const res = await fetch(`${API_BASE}/compare`, { headers })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || 'Failed to compare')
  }
  return res.json()
}

export async function fetchReliability() {
  const headers = {}
  try {
    const { supabase } = await import('./supabase')
    const { data: { session } } = await supabase.auth.getSession()
    if (session?.access_token) headers['Authorization'] = `Bearer ${session.access_token}`
  } catch {}
  if (!headers['Authorization'] && API_KEY) headers['Authorization'] = `Bearer ${API_KEY}`
  if (!headers['Authorization']) throw new Error('Sign in or configure an API key to load calibration data')
  const res = await fetch(`${API_BASE}/stats/reliability`, { headers })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || 'Failed to load calibration data')
  }
  return res.json()
}

export async function fetchPolicyAnalytics() {
  const headers = {}
  try {
    const { supabase } = await import('./supabase')
    const { data: { session } } = await supabase.auth.getSession()
    if (session?.access_token) headers['Authorization'] = `Bearer ${session.access_token}`
  } catch {}
  if (!headers['Authorization'] && API_KEY) headers['Authorization'] = `Bearer ${API_KEY}`
  if (!headers['Authorization']) throw new Error('Sign in or configure an API key to see policy analytics')
  const res = await fetch(`${API_BASE}/policy-analytics`, { headers })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || 'Failed to load policy analytics')
  }
  return res.json()
}

export async function simulateRouting(payload, key) {
  const headers = { 'Content-Type': 'application/json' }
  if (key) {
    headers['Authorization'] = `Bearer ${key}`
  } else {
    try {
      const { supabase } = await import('./supabase')
      const { data: { session } } = await supabase.auth.getSession()
      if (session?.access_token) headers['Authorization'] = `Bearer ${session.access_token}`
    } catch {}
    if (!headers['Authorization'] && API_KEY) headers['Authorization'] = `Bearer ${API_KEY}`
  }
  if (!headers['Authorization']) throw new Error('Sign in or configure an API key to run a simulation')
  const res = await fetch(`${API_BASE}/simulate`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || 'Simulation failed')
  }
  return res.json()
}

export async function evaluateQueries(queries) {
  const res = await fetch(`${API_BASE}/evaluate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ queries }),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || 'Evaluation failed - is the backend running?')
  }
  return res.json()
}

export async function fetchCatalog() {
  const res = await fetch(`${API_BASE}/catalog`)
  if (!res.ok) throw new Error('Could not load the price list')
  return res.json()
}

// The tier ladder the running router will actually use. The landing page quotes
// these instead of hardcoding them, so a re-tier can never leave the marketing
// copy asserting prices the router no longer charges.
export async function fetchTiers() {
  const res = await fetch(`${API_BASE}/tiers`)
  if (!res.ok) throw new Error('Could not load tier pricing')
  return res.json()
}

export async function projectSavings(payload) {
  const res = await fetch(`${API_BASE}/project`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || 'Projection failed - is the backend running?')
  }
  return res.json()
}

// Bill-first projection: the visitor supplies what they already pay, so the
// result is anchored to a number they recognise instead of a synthetic volume.
export async function projectBill(payload) {
  const res = await fetch(`${API_BASE}/project/bill`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.detail || 'Bill projection failed - is the backend running?')
  }
  return res.json()
}

// ------------------------------------------------------------------
// Admin API (requires Supabase JWT from admin user)
// ------------------------------------------------------------------

async function _adminHeaders() {
  try {
    const { supabase } = await import('./supabase')
    const { data: { session } } = await supabase.auth.getSession()
    if (session?.access_token) return { 'Authorization': `Bearer ${session.access_token}` }
  } catch {}
  return { 'Authorization': `Bearer ${API_KEY}` }
}

async function _adminFetch(url, opts = {}) {
  const headers = await _adminHeaders()
  const res = await fetch(url, { headers, ...opts })
  if (!res.ok) {
    let detail = `HTTP ${res.status}`
    try { const body = await res.json(); detail = body.detail || detail } catch {}
    throw new Error(detail)
  }
  return res.json()
}

export async function fetchAdminStats() {
  return _adminFetch(`${API_BASE}/admin/stats`)
}

export async function fetchAdminKeys() {
  return _adminFetch(`${API_BASE}/admin/keys`)
}

export async function fetchAdminLogs(limit = 50) {
  return _adminFetch(`${API_BASE}/admin/logs?limit=${limit}`)
}

export async function fetchAdminUsers() {
  return _adminFetch(`${API_BASE}/admin/users`)
}

// ------------------------------------------------------------------
// Demo controls — "simulate outage" mode
// ------------------------------------------------------------------

export async function fetchChaosStatus() {
  const res = await fetch(`${API_BASE}/demo/chaos`)
  if (!res.ok) throw new Error('Could not load chaos status')
  return res.json()
}

export async function setChaos(active, tiers = null) {
  const headers = await _adminHeaders()
  const res = await fetch(`${API_BASE}/demo/chaos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ active, ...(tiers && tiers.length ? { tiers } : {}) }),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Chaos toggle failed' }))
    throw new Error(err.detail || 'Chaos toggle failed')
  }
  return res.json()
}
