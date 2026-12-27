import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { Activity, Bell as BellIcon, Building2, ChevronRight, History, Inbox, LayoutDashboard, Menu,
  Monitor, Moon, PanelLeftClose, PanelLeftOpen, Settings, Sun, Users, X, RadioTower } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Session } from '@resolveai/shared'
import { Bell } from './operations'
import { channel, Failure, api, home, Form } from './ui'
import { Button, Hint } from './primitives'

function Theme() {
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') ?? 'system')
  useEffect(() => {
    const system = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      document.documentElement.dataset.theme = theme === 'system' ? (system.matches ? 'dark' : 'light') : theme
    }
    apply()
    system.addEventListener('change', apply)
    return () => system.removeEventListener('change', apply)
  }, [theme])
  return <div role="group" aria-label="Theme" className="theme-set">
    {([['system',Monitor],['light',Sun],['dark',Moon]] as const).map(([name,Icon]) =>
      <Hint key={name} label={name === 'system' ? 'Use system theme' : name + ' theme'}>
        <Button aria-label={name + ' theme'} aria-pressed={theme === name} onClick={() => {
          localStorage.setItem('theme',name)
          setTheme(name)
        }}><Icon size={16} /></Button>
      </Hint>)}
  </div>
}

function Brand() {
  return <Link className="wordmark" to="/" aria-label="ResolveAI home">
    <svg viewBox="0 0 32 32" width="30" height="30" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="var(--solid)" />
      <path stroke="var(--on-solid)" strokeWidth="3" d="M8 24V8H19a5 5 0 0 1 0 10h-6m4-1 7 7" />
    </svg><span>ResolveAI</span>
  </Link>
}

function Profile({ user }: { user: Session }) {
  return <details className="profile" onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
      }} onKeyDown={event => {
        if (event.key === 'Escape') {
          event.currentTarget.open = false
          event.currentTarget.querySelector('summary')?.focus()
        }
      }}>
        <summary aria-label={'Account menu, ' + user.organization.name + ', ' + user.displayName}>
          <b>{user.displayName.slice(0,1).toUpperCase()}</b>
        </summary>
        <div>
        <b>{user.displayName}</b><small>{user.organization.name} · {user.role.toLowerCase()}</small>
        <a href={home(user)}>{user.role === 'CUSTOMER' ? 'My account' : user.role === 'ADMIN' ? 'Organization settings' : 'Directory'}</a>
        <a href="/status">System status</a>
        <Form label="Sign out" submit={async () => {
          try { await api('auth/logout', 'POST', {}) }
          catch (err) { if (!(err instanceof Failure && err.status === 401)) throw err }
          channel.postMessage('changed')
          location.replace('/')
        }} />
        </div>
      </details>
}

export function Frame({ user, children }: { user?: Session, children: ReactNode }) {
  const { pathname } = useLocation()
  const [folded, fold] = useState(false)
  const drawer = useRef<HTMLDialogElement>(null)
  const staff = user && user.role !== 'CUSTOMER'
  const routes = [
    { name:'Dashboard', path:'/app/dashboard', Icon:LayoutDashboard },
    { name:'Incidents', path:'/app/incidents', Icon:Activity },
    { name:'Complaints', path:'/app/tickets', Icon:Inbox },
    { name:'Notifications', path:'/app/notifications', Icon:BellIcon },
    ...(user?.role !== 'AGENT' ? [{ name:'Audit history', path:'/app/audit', Icon:History }] : []),
    user?.role === 'ADMIN' ? { name:'Settings', path:'/app/settings', Icon:Settings }
      : { name:'Directory', path:'/app', Icon:Users }
  ]
  const current = routes.find(r => pathname === r.path || r.path !== '/app' && pathname.startsWith(r.path + '/'))
  const nav = staff && <nav aria-label="Workspace">
    <div className="org" title={user.organization.name}><Building2 size={17} /><span>{user.organization.name}</span></div>
    {routes.map(({ name,path,Icon },i) => <div key={path}>
      {(i === 0 || i === 4) && <div className="nav-group">{i ? 'Organization' : 'Operations'}</div>}
      <NavLink to={path} end={path === '/app'} className="navitem" aria-label={name} title={name}
        onClick={() => drawer.current?.close()}><Icon size={17} /><span>{name}</span></NavLink>
    </div>)}
    <NavLink to="/status" className="navitem system" title="System status" aria-label="System status"
      onClick={() => drawer.current?.close()}><RadioTower size={17} /><span>System status</span></NavLink>
  </nav>
  return <div className={staff ? 'frame' + (folded ? ' compact' : '') : 'public-frame'}>
    <a href="#main" className="skip">Skip to content</a>
    {staff && <>
      <aside className="rail"><Brand />{nav}</aside>
      <dialog className="drawer" ref={drawer} aria-label="Navigation">
        <Button className="icon-btn" aria-label="Close navigation" onClick={() => drawer.current?.close()}><X size={20} /></Button>
        {nav}
      </dialog>
    </>}
    <header className="bar">
      {staff ? <>
        <Button className="icon-btn fold" aria-label="Toggle navigation" aria-expanded={!folded} onClick={() => fold(!folded)}>
          {folded ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
        </Button>
        <Button className="icon-btn mobile-nav" aria-label="Open navigation" onClick={() => drawer.current?.showModal()}><Menu size={21} /></Button>
        <div className="crumb">
          {current ? <><Link to={current.path}>{current.name}</Link>
            {pathname !== current.path && <><ChevronRight size={14}/><span>{pathname.split('/').at(-1)?.slice(0,8).toUpperCase()}</span></>}</>
            : <Brand />}
        </div>
      </> : <Brand />}
      <div className="bar-end">
        {!user && <Link className="status-link" to="/status" aria-label="System status"><RadioTower size={17}/><span>System status</span></Link>}
        <Theme />
        {user && <><Bell /><Profile user={user}/></>}
      </div>
    </header>
    <main id="main" tabIndex={-1}>{children}</main>
  </div>
}
