import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import type { HealthResponse, Session, ApiResponse } from '@resolveai/shared'
import { Access, Landing, Support } from './access'
import { Customer, Workspace } from './workspace'
import { channel, home, useResource, Pending } from './ui'
import './styles.css'
import './design.css'
import { Inbox, CustomerDetail, NewComplaint } from './tickets/pages'
import './tickets/tickets.css'
import { Notifications, Audit } from './operations'
import { Dashboard } from './dashboard'
import { Incidents } from './incidents'
import './operations.css'
import { Frame } from './frame'
import './frame.css'

async function check(status: HealthResponse['data']['status']) {
  try {
    const response = await fetch('/health/' + status, {
      credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(5000)
    })
    return response.ok && (await response.json()).data?.status === status ? 'Available' : 'Unavailable'
  } catch {
    return 'Unavailable'
  }
}

function Status() {
  const [results, setResults] = useState<string[]>([])
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    void Promise.all([check('live'), check('ready')]).then(setResults)
  }, [attempt])
  return <>
    <h1 className="health-title">System status</h1>
    <p className="mt-3">Check the services that power ResolveAI.</p>
    <section aria-label="Service checks" className="mt-8 rounded-lg border px-5 sm:px-7">
      <ul aria-live="polite">
        {['API', 'Database readiness'].map((name, index) => {
          const state = results[index] ?? 'Checking'
          return <li key={name} className="flex flex-wrap justify-between items-center gap-2 border-b py-6">
            {name}<strong data-state={state} className="text-sm">&bull; {state}</strong>
          </li>
        })}
      </ul>
      <div className="flex justify-end py-4">
        <button className="text-sm font-semibold" disabled={!results.length}
          onClick={() => { setResults([]); setAttempt(attempt + 1) }}>Check again</button>
      </div>
    </section>
  </>
}

function Shell() {
  const { data, error } = useResource<ApiResponse<Session>>('auth/me')
  const user = data?.data
  const checking = !user && error?.status !== 401
  function privatePage(path: string) {
    if (checking) return <Pending error={error} />
    if (!user) return <Navigate to="/login" replace />
    if (path === '/app/notifications') return <Notifications user={user} />
    if (user.role !== 'CUSTOMER') {
      if (path === '/app/dashboard') return <Dashboard user={user} />
      if (path.startsWith('/app/incidents')) return <Incidents user={user} />
      if (path === '/app/audit' && user.role !== 'AGENT') return <Audit />
    }
    if (path.startsWith('/app/tickets') && user.role !== 'CUSTOMER') return <Inbox user={user} />
    if (user.role === 'CUSTOMER') {
      if (path === '/customer/tickets/new') return <NewComplaint />
      if (path === '/customer/tickets/:id') return <CustomerDetail />
    }
    if (home(user) !== path) return <Navigate to={home(user)} replace />
    return user.role === 'CUSTOMER' ? <Customer user={user} /> : <Workspace user={user} />
  }
  useEffect(() => {
    const sync = (event: PageTransitionEvent) => { if (event.persisted) location.reload() }
    channel.onmessage = () => location.reload()
    addEventListener('pageshow', sync)
    return () => { channel.onmessage = null; removeEventListener('pageshow', sync) }
  }, [])
  return <>
    <Frame user={user}>
      <Routes>
        <Route path="/" element={<Landing user={user} />} />
        <Route path="/status" element={<div className="health"><Status /></div>} />
        <Route path="/login" element={<Access mode="login" />} />
        <Route path="/register" element={<Access mode="register" />} />
        <Route path="/invite/:token" element={<Access mode="invite" />} />
        <Route path="/support/:slug" element={<Support />} />
        <Route path="/support/:slug/register" element={<Support register />} />
        {['/app/dashboard','/app/incidents/:id?','/app/notifications','/app/audit',
          '/app', '/app/settings', '/app/tickets/:id?', '/customer', '/customer/tickets/new', '/customer/tickets/:id'].map(path =>
          <Route key={path} path={path} element={privatePage(path)} />)}
        <Route path="*" element={<a href="/">Page not found. Return home</a>} />
      </Routes>
    </Frame>
  </>
}

createRoot(document.getElementById('root')!).render(<BrowserRouter><Shell /></BrowserRouter>)
