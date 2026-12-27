import { useParams, useSearchParams } from 'react-router-dom'
import type { ApiResponse, Portal, Session } from '@resolveai/shared'
import { channel, api, Field, Form, home, Password, Pending, useResource } from './ui'

export function Access({ mode, portal }: {
  mode: 'login' | 'register' | 'invite' | 'customer', portal?: Portal
}) {
  const { token } = useParams()
  const [query] = useSearchParams()
  const login = mode === 'login'
  const register = mode === 'register'
  const invite = mode === 'invite'
  const title = login ? 'Sign in' : register ? 'Create workspace' : invite ? 'Accept invitation' : 'Create customer account'
  const path = login ? 'login' : register ? 'register-organization' : invite ? 'invites/accept' : 'register-customer/' + portal?.slug
  return <div className="access">
    <aside className="story">
      <div className="kicker">{portal && <span className="dot" style={{ backgroundColor: portal.brandColor }} />}
        {portal?.name ?? (invite ? 'Staff access' : 'ResolveAI')}</div>
      <h1>{portal ? 'Your service, in one place.' : login ? 'Welcome back.' : invite ? 'Join your team.' : 'Set up your support portal.'}</h1>
      <p>{portal ? 'Choose the service you use and the area where you receive it.' :
        login ? 'Use the workspace address and email linked to your account.' :
        invite ? 'Your invitation determines your workspace and role.' :
        'Choose a permanent address for your team and customers. You can add services and invite staff after registration.'}</p>
      <Signal />
    </aside>
    <section className="panel">
      <h2>{title}</h2>
      <Form label={title} submit={async values => {
        const user = await api<Session>('auth/' + path, 'POST', invite ? { ...values, token } : values)
        channel.postMessage('changed')
        location.replace(home(user))
      }}>
        {register && <Field title="Organization name" name="name" autoComplete="organization" />}
        {(login || register) && <Field title="Workspace slug" name="slug" value={query.get('workspace') ?? ''}
          pattern="[a-zA-Z0-9]+(-[a-zA-Z0-9]+)*" maxLength={63} placeholder="e.g. connectnet" autoCapitalize="none"
          hint={register ? 'Used in /support/your-slug. Letters, numbers and single hyphens.' : undefined} />}
        {!login && <Field title="Your name" name="displayName" autoComplete="name" />}
        {!invite && <Field title="Email address" name="email" type="email" maxLength={254} autoComplete="username" />}
        {portal && <div className="pair">{(['services','areas'] as const).map(key =>
          <label key={key}>{key === 'services' ? 'Service' : 'Service area'}
            <select required defaultValue="" name={key === 'services' ? 'serviceId' : 'areaId'}>
              <option value="" disabled>Choose one</option>
              {portal[key].map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
            </select>
          </label>)}</div>}
        <Password login={login} />
      </Form>
      {login ? <p>Setting up a business? <a href="/register">Create workspace</a></p> :
        <p>Already registered? <a href={portal ? '/login?workspace=' + portal.slug : '/login'}>Sign in</a></p>}
    </section>
  </div>
}

function Signal() {
  return <svg className="signal" viewBox="0 0 500 180" fill="none" aria-hidden="true">
    {[0,1,2,3,4,5,6,7,8].map(i => <path key={i}
      d={'M-5 ' + (24 + i*19) + ' H75 C170 ' + (24 + i*19) + ' 170 88 250 88 S350 ' + (i*16) + ' 505 ' + (i*16)}
      stroke="currentColor" strokeWidth="1.6" />)}
    <circle cx="250" cy="88" r="18" fill="#123d40" stroke="currentColor" />
    <path d="M242 88l6 6 10-12" stroke="white" strokeWidth="3" />
  </svg>
}

export function Landing({ user }: { user?: Session }) {
  return <div className="landing">
    <div className="story">
      <p className="kicker">ResolveAI / Service recovery</p>
      <h1>One place for service updates.</h1>
      <p>Report a service problem, follow the investigation and confirm when service returns. Support teams share one complaint inbox.</p>
      <div className="actions">
        {user ? <a className="primary" href={home(user)}>Open {user.organization.name}</a> :
          <><a className="primary" href="/register">Create workspace</a><a href="/login">Sign in &rarr;</a></>}
      </div>
      <Signal />
    </div>
    <div className="demo"><h2>Explore the demo</h2>
      <p>Open the fictional ConnectNet portal and register with a fictional email and service area. Use a unique demo password.</p>
      <a href="/support/connectnet">Visit ConnectNet &rarr;</a>
    </div>
  </div>
}

export function Support({ register = false }: { register?: boolean }) {
  const { slug } = useParams()
  const { data, error } = useResource<ApiResponse<Portal>>('public/organizations/' + encodeURIComponent(slug ?? ''))
  if (error?.status === 404) return <p>Portal not found. Check the address with your service provider.</p>
  if (!data) return <Pending error={error} />
  const org = data.data
  const available = !!(org.services.length && org.areas.length)
  if (register && available) return <Access mode="customer" portal={org} />
  return <div className="portal" style={{ borderTopColor: org.brandColor }}>
    <div className="kicker"><span className="dot" style={{ backgroundColor: org.brandColor }} />Customer portal</div>
    <h1>{org.name}</h1>
    <div className="actions">
      <a className="primary" href={'/login?workspace=' + org.slug}>Sign in</a>
      {available ? <a href={'/support/' + org.slug + '/register'}>Create customer account &rarr;</a>
        : <p>Registration opens when services and areas are available.</p>}
    </div>
    <h2>Service updates</h2>
    <ul className="rows">{org.incidents.map((incident, i) => <li key={i}>
      <div><b>{incident.service.name} / {incident.area.name}</b><p>{incident.publicNote}</p></div>
      <span>{incident.status === 'CONFIRMED' ? 'Confirmed' : 'Investigating'}</span>
    </li>)}</ul>
    {!org.incidents.length && <p>No active service notices published.</p>}
    <div className="pair"><div><h3>Services</h3><p>{org.services.map(s => s.name).join(', ') || 'None listed'}</p></div>
      <div><h3>Service areas</h3><p>{org.areas.map(s => s.name).join(', ') || 'None listed'}</p></div></div>
  </div>
}
