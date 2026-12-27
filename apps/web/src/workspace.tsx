import { Link } from 'react-router-dom'
import { Plus, RadioTower } from 'lucide-react'
import { useRef, useState } from 'react'
import type { Area, Membership, Organization, Service, Session, Staff } from '@resolveai/shared'
import { History } from './tickets/pages'
import { CurrentService } from './operations'
import { api, Copy, Field, Form, List } from './ui'

function Branding({ org }: { org: Organization }) {
  const [color, change] = useState(org.brandColor)
  return <>
    <h2>Organization</h2>
    <p>Your customers see this name and color on their portal.</p>
    <Form label="Save changes" submit={async values => {
      await api('organization', 'PATCH', values)
      location.reload()
    }}>
      <Field title="Organization name" name="name" value={org.name} />
      <label>Brand color
        <span className="color"><input type="color" name="brandColor" value={color} onChange={e => change(e.target.value)} />
          {color.toUpperCase()}</span>
      </label>
    </Form>
    <h3>Customer portal</h3>
    <p>The address stays the same when you rename your organization.</p>
    <Copy value={location.origin + '/support/' + org.slug} />
    <a href={'/support/' + org.slug}>View portal &rarr;</a>
  </>
}

function StaffList({ revision }: { revision: number }) {
  return <List<Staff> path="staff" revision={revision} empty="No active staff."
    render={user => <><b>{user.displayName}</b><span className="role">{user.role.toLowerCase()}</span></>} />
}

function Team() {
  const [link, setLink] = useState('')
  const [revision, refresh] = useState(0)
  return <>
    <h2>Team</h2>
    <p>Agents handle support work. Managers also review incidents and can view the staff directory.</p>
    <Form label="Create invitation" reset submit={async values => {
      setLink('')
      setLink((await api<{ inviteUrl: string }>('staff/invites', 'POST', values)).inviteUrl)
    }}>
      <div className="pair">
        <Field title="Staff email" name="email" type="email" maxLength={254} />
        <label>Role<select name="role"><option value="AGENT">Agent</option><option value="MANAGER">Manager</option></select></label>
      </div>
    </Form>
    {link && <div className="notice" role="status">
      <b>Invitation created</b><p>Share privately with the intended recipient. This single-use link expires in 24 hours and is only shown here.</p>
      <Copy key={link} value={link} /><button onClick={() => setLink('')}>Dismiss</button>
    </div>}
    <div className="spread"><h3>Active staff</h3><button onClick={() => refresh(revision + 1)}>Refresh</button></div>
    <StaffList revision={revision} />
  </>
}

function Entry({ item, path, changed }: { item: Service | Area, path: string, changed: () => void }) {
  const [edit, editing] = useState(false)
  async function update(data: object) {
    await api(path + '/' + item.id, 'PATCH', data)
    editing(false)
    changed()
  }
  if (edit) return <div>
    <Form style="inline" label="Save" submit={update}>
      <Field title="Name" name="name" value={item.name} autoFocus />
      <button type="button" onClick={() => editing(false)}>Cancel</button>
    </Form>
  </div>
  return <>
    <div><b>{item.name}</b>{'code' in item && <small> / {item.code}</small>}
      <span className={item.active ? 'active' : 'inactive'}>{item.active ? 'Active' : 'Inactive'}</span></div>
    <div className="actions">
      <button onClick={() => editing(true)} aria-label={'Rename ' + item.name}>Rename</button>
      <Form label={item.active ? 'Deactivate' : 'Activate'} submit={() => update({ active: !item.active })} />
    </div>
  </>
}

function Catalog({ path, editable }: { path: 'areas' | 'services', editable: boolean }) {
  const [revision, set] = useState(0)
  const area = path === 'areas'
  const noun = area ? 'area' : 'service'
  return <>
    <h2>{area ? 'Service areas' : 'Services'}</h2>
    {editable && <>
      <p>Only active {path} are available during registration. Deactivation preserves existing records.</p>
      <Form label={'Add ' + noun} reset submit={async values => {
        await api(path, 'POST', values)
        set(n => n + 1)
      }}>
        <div className={area ? 'pair' : ''}>
          <Field title={area ? 'Area name' : 'Service name'} name="name" placeholder={area ? 'North Zone' : 'Broadband'} />
          {area && <Field title="Area code" name="code" pattern="[a-zA-Z0-9_\-]+" maxLength={24} placeholder="NORTH" />}
        </div>
      </Form>
    </>}
    <List<Service | Area> path={path} revision={revision} empty={'No ' + path + ' configured.'}
      render={item => editable ? <Entry item={item} path={path} changed={() => set(n => n + 1)} />
        : <><b>{item.name}</b><span>{item.active ? 'Active' : 'Inactive'}</span></>} />
  </>
}

export function Workspace({ user }: { user: Session }) {
  const admin = user.role === 'ADMIN'
  const [tab, select] = useState(admin ? 'Organization' : 'Services')
  const [collapsed, collapse] = useState(true)
  const toggle = useRef<HTMLButtonElement>(null)
  const content = useRef<HTMLElement>(null)
  const tabs = [...(admin ? ['Organization'] : []), 'Services', 'Service areas', ...(user.role !== 'AGENT' ? ['Team'] : [])]
  return <div className={'workspace' + (collapsed ? ' folded' : '')}>
    <nav aria-label="Workspace sections" onKeyDown={event => {
      if (event.key === 'Escape') { collapse(true); toggle.current?.focus() }
    }}>
      <button ref={toggle} className="toggle" aria-expanded={!collapsed} aria-controls="sections"
        aria-label="Toggle sections" onClick={() => collapse(!collapsed)}>
        <span aria-hidden="true">&#9776;</span><span className="menu-label"> {tab}</span>
      </button>
      <div className="sections" id="sections">
        <div className="kicker">{admin ? 'Settings' : 'Directory'}</div>
        {tabs.map(name => <button key={name} aria-current={tab === name ? 'page' : undefined}
          onClick={() => {
            select(name)
            if (matchMedia('(max-width:800px)').matches) {
              collapse(true)
              content.current?.focus()
            }
          }}>{name}</button>)}
      </div>
    </nav>
    <section className="content" ref={content} tabIndex={-1} aria-label={tab}>
      <div className="kicker">{user.organization.name} / {admin ? 'Settings' : 'Directory'}</div>
      {tab === 'Organization' ? <Branding org={user.organization} />
        : tab === 'Team' ? admin ? <Team /> : <><h2>Active staff</h2><StaffList revision={0} /></>
        : <Catalog key={tab} path={tab === 'Services' ? 'services' : 'areas'} editable={admin} />}
    </section>
  </div>
}

export function Customer({ user }: { user: Session }) {
  const org = user.organization
  return <div className="customer-home">
    <div className="welcome">
      <div><div className="kicker"><span className="dot" style={{ backgroundColor: org.brandColor }}/>{org.name}</div>
        <h1>Welcome, {user.displayName}</h1></div>
      <Link className="primary" to="/customer/tickets/new"><Plus size={16}/>Report a problem</Link>
    </div>
    <CurrentService />
    <div className="customer-grid">
      <History />
      <section className="surface subscriptions">
        <h2><RadioTower size={17}/>Your services</h2>
        <List<Membership> path="me/memberships" empty="You have no active services."
          render={item => <div><b>{item.service.name}</b><small>{item.area.name}</small></div>} />
        <a href={'/support/' + org.slug}>View service updates →</a>
      </section>
    </div>
  </div>
}
