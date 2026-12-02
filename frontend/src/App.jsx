import { useState, useEffect, lazy, Suspense } from 'react'
import { Routes, Route, Navigate, useNavigate, useLocation, Link } from 'react-router-dom'
import { supabase } from './supabase'
import Header from './components/Header'
import RoutingDiagram from './components/RoutingDiagram'
import HowItWorks from './components/HowItWorks'
import Footer from './components/Footer'
import SettingsPanel from './components/SettingsPanel'
import CommandPalette from './components/CommandPalette'
import Reveal from './components/Reveal'
import LiveStatsStrip from './components/LiveStatsStrip'
import MetricsBand from './components/MetricsBand'
import { useTheme } from './useTheme'
import { API_BASE } from './config'
import { EASY_BAND_AB_FOOTNOTE } from './productMetrics'

const PricingPage = lazy(() => import('./components/PricingTable'))
const LandingPage = lazy(() => import('./components/LandingPage'))
const PitchPage = lazy(() => import('./components/PitchPage'))
const AboutPage = lazy(() => import('./components/AboutPage'))
const AuthPage = lazy(() => import('./components/AuthPage'))
const DashboardPage = lazy(() => import('./components/DashboardPage'))
const MetricsDashboard = lazy(() => import('./components/MetricsDashboard'))
const PolicyAnalytics = lazy(() => import('./components/PolicyAnalytics'))
const ReliabilityPage = lazy(() => import('./components/ReliabilityPage'))
const ApiPlayground = lazy(() => import('./components/ApiPlayground'))
const GuidePage = lazy(() => import('./components/GuidePage'))
const AdminPage = lazy(() => import('./components/AdminPage'))
const EvaluatePage = lazy(() => import('./components/EvaluatePage'))
const OnboardingWizard = lazy(() => import('./components/OnboardingWizard'))
const Features = lazy(() => import('./components/Features'))
const SavingsCalculator = lazy(() => import('./components/SavingsCalculator'))
const BillImporter = lazy(() => import('./components/BillImporter'))
const PrivacyPage = lazy(() => import('./components/PrivacyPage'))
const TermsPage = lazy(() => import('./components/TermsPage'))

const TITLES = {
  '/': 'Routewise — Cost-aware LLM routing',
  '/landing': 'Routewise — Cost-aware LLM routing',
  '/pitch': 'Routewise — Why RouteWise',
  '/models': 'Routewise — Models',
  '/pricing': 'Routewise — Models',
  '/metrics': 'Routewise — Live Metrics',
  '/policies': 'Routewise — Policy Analytics',
  '/playground': 'Routewise — API Playground',
  '/guide': 'Routewise — Developer Guide',
  '/admin': 'Routewise — Admin',
  '/reliability': 'Routewise - Calibration',
  '/calculator': 'Routewise - Savings Calculator',
  '/bill': 'Routewise - Estimate From Your Bill',
  '/evaluate': 'Routewise — Evaluate',
  '/get-started': 'Routewise — Get Started',
  '/about': 'Routewise — About',
  '/auth': 'Routewise — Sign in',
  '/dashboard': 'Routewise — Dashboard',
  '/privacy': 'Routewise — Privacy Policy',
  '/terms': 'Routewise — Terms & Conditions',
}

function PageSkeleton({ type }) {
  if (type === 'pricing') {
    return (
      <div className="max-w-6xl mx-auto px-6 py-20 border-t border-line">
        <div className="h-4 w-24 skeleton rounded mb-4" />
        <div className="h-8 w-72 skeleton rounded mb-2" />
        <div className="h-4 w-96 skeleton rounded mb-8" />
        <div className="flex gap-3 mb-8">
          <div className="h-8 w-48 skeleton rounded" />
          <div className="h-8 w-16 skeleton rounded-full" />
          <div className="h-8 w-20 skeleton rounded-full" />
          <div className="h-8 w-24 skeleton rounded-full" />
        </div>
        <div className="h-10 w-full skeleton rounded mb-4" />
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-12 w-full skeleton rounded mb-2" />
        ))}
      </div>
    )
  }
  if (type === 'auth') {
    return (
      <div className="min-h-screen flex bg-base">
        <div className="hidden lg:flex flex-col justify-between w-[46%] max-w-xl px-12 py-14"
          style={{ background: 'linear-gradient(160deg, #131820 0%, #1A202C 55%, #2A1708 100%)' }}>
          <div className="flex items-center gap-2">
            <div className="h-2.5 w-2.5 rounded-full bg-signal/50 animate-pulse" />
            <div className="h-5 w-32 bg-white/20 rounded animate-pulse" />
          </div>
          <div className="space-y-3">
            <div className="h-9 w-72 bg-white/15 rounded animate-pulse" />
            <div className="h-9 w-56 bg-white/15 rounded animate-pulse" />
            <div className="h-4 w-80 bg-white/10 rounded animate-pulse mt-4" />
            <div className="h-4 w-64 bg-white/10 rounded animate-pulse" />
          </div>
          <div className="grid grid-cols-3 gap-4 border-t border-white/10 pt-6">
            {[1, 2, 3].map((i) => (
              <div key={i}>
                <div className="h-7 w-16 bg-white/15 rounded animate-pulse mb-2" />
                <div className="h-3 w-20 bg-white/10 rounded animate-pulse" />
              </div>
            ))}
          </div>
        </div>
        <div className="flex-1 flex items-center justify-center px-6 py-16">
          <div className="w-full max-w-md flex flex-col gap-4">
            <div className="h-10 w-full skeleton rounded-lg" />
            <div className="h-5 w-40 skeleton rounded mt-2" />
            <div className="h-4 w-56 skeleton rounded" />
            <div className="h-12 w-full skeleton rounded" />
            <div className="h-12 w-full skeleton rounded" />
            <div className="h-10 w-full bg-signal/30 rounded-lg animate-pulse" />
          </div>
        </div>
      </div>
    )
  }
  if (type === 'dashboard') {
    return (
      <div className="max-w-3xl mx-auto px-6 py-20">
        <div className="h-4 w-24 skeleton rounded mb-4" />
        <div className="h-8 w-48 skeleton rounded mb-2" />
        <div className="h-4 w-80 skeleton rounded mb-12" />
        <div className="flex gap-3 mb-8">
          <div className="h-12 flex-1 skeleton rounded" />
          <div className="h-12 w-32 bg-signal/30 rounded-lg animate-pulse" />
        </div>
        <div className="h-px w-full bg-line mb-4" />
        {[1, 2].map((i) => (
          <div key={i} className="h-16 w-full skeleton rounded mb-2" />
        ))}
      </div>
    )
  }
  return (
    <div className="max-w-3xl mx-auto px-6 py-20">
      <div className="h-4 w-24 skeleton rounded mb-4" />
      <div className="h-10 w-80 skeleton rounded mb-8" />
      <div className="flex flex-col gap-4">
        <div className="h-4 w-full skeleton rounded" />
        <div className="h-4 w-5/6 skeleton rounded" />
        <div className="h-4 w-4/6 skeleton rounded" />
      </div>
    </div>
  )
}

const PAGE_SKELETONS = { '/models': 'pricing', '/pricing': 'pricing', '/about': 'about', '/auth': 'auth', '/dashboard': 'dashboard' }

function HomePage({ configVersion, backendOnline, isDark, onNavigate }) {
  return (
    <>
      <RoutingDiagram configVersion={configVersion} backendOnline={backendOnline} />
      <LiveStatsStrip />
      <Reveal>
        <HowItWorks />
      </Reveal>
      <Reveal delay={50}>
        <Suspense fallback={
          <div className="max-w-6xl mx-auto px-6 py-16">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-40 bg-line/50 rounded-lg animate-pulse" />
              ))}
            </div>
          </div>
        }>
          <Features />
        </Suspense>
      </Reveal>
      <Reveal delay={100}>
        <MetricsBand />
      </Reveal>
      <section className="relative overflow-hidden border-t border-line bg-panel">
        <div aria-hidden className="pointer-events-none absolute -top-32 left-1/2 -translate-x-1/2 w-[44rem] h-[28rem] rounded-full opacity-10 dark:opacity-15"
          style={{ background: 'radial-gradient(ellipse, var(--color-cool) 0%, transparent 70%)' }} />
        <div className="max-w-6xl mx-auto px-6 py-24 text-center relative">
          <p className="font-mono text-xs text-signal tracking-wide uppercase mb-4 flex items-center justify-center gap-2">
            <span className="w-1 h-4 rounded-full bg-signal" />
            Start routing cheaper today
          </p>
          <h2 className="font-display text-3xl md:text-4xl font-semibold mb-4 text-primary">
            Cut your LLM bill without cutting quality.
          </h2>
          <p className="text-muted text-sm max-w-lg mx-auto mb-8">
            Route every query to the cheapest model that can handle it — and watch the savings stack up in real time.
          </p>
          <p className="text-muted text-xs max-w-xl mx-auto mb-8 font-mono">
            {EASY_BAND_AB_FOOTNOTE}
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link
              to="/playground"
              className="inline-flex items-center gap-2 bg-signal text-white font-semibold text-sm px-6 py-3 rounded-full hover:brightness-110 hover:shadow-card-hover shadow-card transition-all"
            >
              Try the API
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="2" y1="7" x2="12" y2="7" />
                <polyline points="7,2 12,7 7,12" />
              </svg>
            </Link>
            <Link
              to="/pitch"
              className="inline-flex items-center gap-2 font-mono text-xs text-primary bg-base border border-line rounded-full px-6 py-3 hover:border-signal/50 hover:shadow-card transition-all"
            >
              Why RouteWise
            </Link>
            <Link
              to="/models"
              className="inline-flex items-center gap-2 font-mono text-xs text-primary bg-base border border-line rounded-full px-6 py-3 hover:border-signal/50 hover:shadow-card transition-all"
            >
              See the models
            </Link>
            <Link
              to="/metrics"
              className="inline-flex items-center gap-2 font-mono text-xs text-muted bg-base border border-line rounded-full px-6 py-3 hover:border-signal/50 hover:text-primary hover:shadow-card transition-all"
            >
              Live metrics
            </Link>
          </div>
        </div>
      </section>
    </>
  )
}

function RequireSession({ user, ready, children }) {
  const location = useLocation()
  if (!ready) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center px-6">
        <p className="font-mono text-xs text-muted">Checking your session…</p>
      </div>
    )
  }
  if (!user) return <Navigate to="/auth" replace state={{ from: location.pathname }} />
  return children
}

function PricingRoute({ onNavigate }) {
  return <PricingPage onBack={() => onNavigate('/')} />
}

export default function App() {
  const { isDark, toggle } = useTheme()
  const navigate = useNavigate()
  const location = useLocation()
  const [user, setUser] = useState(null)
  const [authReady, setAuthReady] = useState(false)
  const [toast, setToast] = useState(null)
  const [showSettings, setShowSettings] = useState(false)
  const [cmdOpen, setCmdOpen] = useState(false)
  const [configVersion, setConfigVersion] = useState(0)
  const [backendOnline, setBackendOnline] = useState(true)
  const [byomActive, setByomActive] = useState(() => {
    try { return Object.keys(JSON.parse(localStorage.getItem('byom_config') || '{}')).length > 0 }
    catch { return false }
  })

  useEffect(() => {
    document.title = TITLES[location.pathname] || 'Routewise'
  }, [location.pathname])

  function showToast(msg) {
    setToast(msg)
    setTimeout(() => setToast(null), 3000)
  }

  function handleNavigate(path) {
    navigate(path)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  useEffect(() => {
    function handleKey(e) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        setCmdOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [])

  useEffect(() => {
    supabase.auth.getSession()
      .then(({ data: { session } }) => setUser(session?.user ?? null))
      .catch(() => setUser(null))
      .finally(() => setAuthReady(true))
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      setUser(session?.user ?? null)
      setAuthReady(true)
      if (event === 'SIGNED_IN') {
        showToast('Signed in')
        let hasKeys = false
        if (session?.access_token) {
          try {
            const res = await fetch(`${API_BASE}/keys`, {
              headers: { 'Authorization': `Bearer ${session.access_token}` },
            })
            const keys = res.ok ? await res.json() : []
            hasKeys = Array.isArray(keys) && keys.length > 0
          } catch {}
        }
        handleNavigate(hasKeys ? '/dashboard' : '/get-started')
      }
      if (event === 'SIGNED_OUT') { showToast('Signed out'); handleNavigate('/') }
    })
    return () => subscription.unsubscribe()
  }, [])

  useEffect(() => {
    function checkHealth() {
      fetch(`${API_BASE}/health`)
        .then((r) => setBackendOnline(r.ok))
        .catch(() => setBackendOnline(false))
    }
    checkHealth()
    const id = setInterval(checkHealth, 15_000)
    return () => clearInterval(id)
  }, [])

  function handleConfigSaved() {
    setConfigVersion((v) => v + 1)
    setShowSettings(false)
    try { setByomActive(Object.keys(JSON.parse(localStorage.getItem('byom_config') || '{}')).length > 0) }
    catch { setByomActive(false) }
  }

  return (
    <div className="min-h-screen bg-base font-body">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-[60] focus:rounded-full focus:bg-signal focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      >
        Skip to content
      </a>
      {!backendOnline && (
        <div className="w-full bg-danger/10 border-b border-danger/30 px-6 py-2.5 flex items-center gap-3">
          <span className="w-2 h-2 rounded-full bg-danger shrink-0" />
          <p className="font-mono text-xs text-danger">
            Backend offline — routing and stats unavailable. Make sure the server is running.
          </p>
        </div>
      )}
      {toast && (
        <span className="fixed top-4 right-4 z-50 bg-surface border border-line text-primary text-xs font-mono px-4 py-2 rounded-full shadow-lg">{toast}</span>
      )}
      {location.pathname !== '/auth' && (
        <Header
          isDark={isDark}
          toggleTheme={toggle}
          onOpenSettings={() => setShowSettings(true)}
          byomActive={byomActive}
          user={user}
        />
      )}
      <div id="main-content" key={location.pathname} className="animate-[page-fade-in_0.25s_ease-out]">
        <Suspense fallback={<PageSkeleton type={PAGE_SKELETONS[location.pathname]} />}>
          <Routes location={location}>
            <Route path="/" element={<HomePage configVersion={configVersion} backendOnline={backendOnline} isDark={isDark} />} />
            <Route path="/landing" element={<LandingPage />} />
            <Route path="/pitch" element={<PitchPage />} />
            <Route path="/models" element={<PricingRoute onNavigate={handleNavigate} />} />
            <Route path="/pricing" element={<PricingRoute onNavigate={handleNavigate} />} />
            <Route path="/metrics" element={<MetricsDashboard isDark={isDark} backendOnline={backendOnline} />} />
            <Route path="/policies" element={<PolicyAnalytics isDark={isDark} />} />
          <Route path="/reliability" element={<ReliabilityPage isDark={isDark} />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/auth" element={<AuthPage />} />
            <Route path="/dashboard" element={<RequireSession user={user} ready={authReady}><DashboardPage /></RequireSession>} />
            <Route path="/playground" element={
              <div className="max-w-3xl mx-auto px-6 py-20">
                <p className="font-mono text-xs text-signal tracking-wide uppercase mb-4">API Playground</p>
                <h1 className="font-display text-3xl font-semibold mb-2">Playground</h1>
                <p className="text-muted text-sm mb-8">Test your router with live queries. Try different tiers, streaming, and see code snippets.</p>
                <ApiPlayground />
              </div>
            } />
            <Route path="/guide" element={<GuidePage />} />
            <Route path="/evaluate" element={<EvaluatePage />} />
            <Route path="/calculator" element={<SavingsCalculator />} />
            <Route path="/bill" element={
              <div className="max-w-4xl mx-auto px-6 py-16">
                <BillImporter />
              </div>
            } />
            <Route path="/get-started" element={<OnboardingWizard />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/admin" element={<RequireSession user={user} ready={authReady}><AdminPage user={user} /></RequireSession>} />
            <Route path="*" element={
              <div className="relative max-w-3xl mx-auto px-6 py-32 text-center">
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0 -z-10 dot-grid opacity-40 [mask-image:radial-gradient(ellipse_60%_60%_at_50%_50%,black,transparent)]"
                />
                <p className="font-mono text-xs text-cool tracking-wide uppercase mb-4">404 — not found</p>
                <h1 className="font-display text-4xl font-semibold mb-3">Nothing here to route</h1>
                <p className="text-muted text-sm mb-8">The page you're looking for rolled off the tier. Let's get you back on the wire.</p>
                <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                  <button
                    onClick={() => handleNavigate('/')}
                    className="bg-signal text-white font-semibold text-sm px-6 py-2.5 rounded-full hover:brightness-110 shadow-card transition"
                  >
                    Back home
                  </button>
                  <button
                    onClick={() => handleNavigate('/dashboard')}
                    className="font-mono text-sm text-muted border border-line px-6 py-2.5 rounded-full hover:text-primary hover:border-signal/50 hover:shadow-card transition"
                  >
                    Go to dashboard
                  </button>
                </div>
              </div>
            } />
          </Routes>
        </Suspense>
      </div>
      {location.pathname !== '/auth' && <Footer backendOnline={backendOnline} />}
      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        onAction={(action) => {
          if (action === 'theme') toggle()
          if (action === 'settings') setShowSettings(true)
        }}
      />
      {showSettings && (
        <SettingsPanel
          onClose={() => setShowSettings(false)}
          onSaved={handleConfigSaved}
        />
      )}
    </div>
  )
}
