import { useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import type { ApiResponse, Area, Membership, Page, Session, Staff, TicketRow } from '@resolveai/shared'
import { Field, Form, Pending, request, useResource } from '../ui'
import { Badge, Pager, Reference, StatusOptions, useOptions, When } from './parts'
import { Detail } from './detail'

export function NewComplaint() {
  const { items, error } = useOptions<Membership>('me/memberships')
  const attempt = useRef<{ fingerprint: string, key: string } | null>(null)
  const navigate = useNavigate()
  return <div className="portal tracking">
    <Link to="/customer">&larr; My complaints</Link>
    <h1>Report a problem</h1>
    {!items ? <Pending error={error} /> : !items.length ? <p>No active service is available for this account.</p> :
      <Form label="Submit complaint" submit={async values => {
        const fingerprint = JSON.stringify(values)
        if (attempt.current?.fingerprint !== fingerprint)
          attempt.current = { fingerprint, key: crypto.randomUUID() }
        const result = await request<ApiResponse<TicketRow>>('tickets', 'POST', values, attempt.current.key)
        navigate('/customer/tickets/' + result.data.id, { replace: true, state: { submitted: result.data.id } })
      }}>
        <label>Service and area
          <select required name="membershipId">
            {items.map(m => <option value={m.id} key={m.id}>{m.service.name} / {m.area.name}</option>)}
          </select>
        </label>
        <Field name="subject" title="Subject" minLength={5} maxLength={120} hint="5 to 120 characters" />
        <label>What happened?
          <textarea name="description" minLength={10} maxLength={2000} required rows={6}
            placeholder="Describe what stopped working and when you noticed it." />
          <small>10 to 2,000 characters. Use fictional details only. Leave out personal, payment and health information.</small>
        </label>
      </Form>}
  </div>
}

export function History() {
  const [status, filter] = useState('')
  const [page, change] = useState(1)
  const { data, error } = useResource<Page<TicketRow>>('me/tickets?page=' + page + (status && '&status=' + status))
  return <div className="history">
    <div className="spread"><h2>My complaints</h2>
      <Link className="primary" to="/customer/tickets/new">Report a problem</Link></div>
    <select aria-label="Filter complaints by status" value={status} onChange={e => { filter(e.target.value); change(1) }}>
      <StatusOptions />
    </select>
    {!data ? <Pending error={error} /> : <>
      {!data.data.length && <p className="empty">{status ? 'No complaints with this status.' : 'You have not submitted any complaints yet.'}</p>}
      {data.data.map(row => <Link key={row.id} className="history-row" to={'/customer/tickets/' + row.id}>
        <div><Reference row={row} /><b>{row.subject}</b>
          <small>{row.service.name} / {row.area.name} &middot; <When date={row.createdAt} /></small>
        </div><Badge status={row.status} />
      </Link>)}
      <Pager pagination={data.pagination} change={change} />
    </>}
  </div>
}

export function CustomerDetail() {
  const { id = '' } = useParams()
  const { state } = useLocation()
  const [revision, change] = useState(0)
  return <div className="portal tracking">
    <Link to="/customer">&larr; My complaints</Link>
    {state?.submitted === id && !revision && <div className="notice" role="status">
      <b>Complaint submitted</b><small>Reference {id}</small>
    </div>}
    <Detail key={id} id={id} revision={revision} refresh={() => change(n => n + 1)} />
  </div>
}

const categories = ['CONNECTIVITY','PERFORMANCE','BILLING','DELIVERY','SERVICE_UNAVAILABLE','FACILITY','OTHER']
const urgencies = ['LOW','MEDIUM','HIGH']
function Options({ values }: { values: string[] }) {
  return <>{values.map(v => <option key={v} value={v}>{v[0] + v.slice(1).replaceAll('_',' ').toLowerCase()}</option>)}</>
}

export function Inbox({ user }: { user: Session }) {
  const { id } = useParams()
  const navigate = useNavigate()
  const [revision, change] = useState(0)
  const refresh = () => change(n => n + 1)
  const staff = useOptions<Staff>(user.role === 'AGENT' ? '' : 'staff')
  const areas = useOptions<Area>('areas')
  const [page, setPage] = useState(1)
  const [query, setQuery] = useState('')
  const [filterOpen, expand] = useState(false)
  const [filters, setFilters] = useState<Record<string,string>>({})
  const params = new URLSearchParams({ ...filters, page: String(page) })
  const { data, error } = useResource<Page<TicketRow>>('tickets?' + params, revision)
  const selected = id ?? data?.data[0]?.id
  function apply(changes: Record<string, string>) {
    setFilters(Object.fromEntries(Object.entries(changes).filter(([,v]) => v)))
    go(1)
  }
  function go(next: number) {
    setPage(next)
    if (id) navigate('/app/tickets', { replace: true })
  }
  const select = (name: string, label: string) => ({
    'aria-label': label, value: filters[name] ?? '',
    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => apply({ ...filters, [name]: e.target.value })
  })
  const totalFilters = Object.keys(filters).length
  return <div className={'desk' + (id ? ' has-detail' : '')}>
    <div className="desk-heading">
      <div><div className="kicker">{user.organization.name}</div><h1>Complaint inbox</h1></div>
      <div className="actions"><a href={user.role === 'ADMIN' ? '/app/settings' : '/app'}>
        {user.role === 'ADMIN' ? 'Settings' : 'Directory'}</a>
        <button onClick={refresh}>Refresh inbox</button>
      </div>
    </div>
    <div className="split">
      <section className="queue" aria-label="Complaint list">
        <div className="tools">
          <form className="find" role="search" onSubmit={e => { e.preventDefault(); apply({ ...filters, search: query.trim() }) }}>
            <input aria-label="Search complaints" type="search" placeholder="Subject, customer or full ID" maxLength={120}
              value={query} onChange={e => setQuery(e.target.value)} />
            <button>Search</button>
          </form>
          <div className="filter-bar">
            <select {...select('status','Status')}><StatusOptions /></select>
            <button aria-expanded={filterOpen} onClick={() => expand(!filterOpen)}>
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor">
                <path d="M1 4h14M1 12h14M5 1v6m6 2v6" strokeWidth="1.7" />
              </svg>Filters
            </button>
          </div>
          {filterOpen && <div className="more-filters">
            <select {...select('assignee','Assignee')}>
              <option value="">All owners</option><option value="me">Assigned to me</option>
              <option value="unassigned">Unassigned</option>
              {staff.items?.filter(s => s.role !== 'ADMIN' && s.id !== user.id).map(person =>
                <option key={person.id} value={person.id}>{person.displayName}</option>)}
            </select>
            <select {...select('area','Service area')}><option value="">All areas</option>
              {areas.items?.map(area => <option key={area.id} value={area.id}>{area.name}</option>)}
            </select>
            <select {...select('category','Category')}><option value="">All categories</option><Options values={categories} /></select>
            <select {...select('urgency','Urgency')}><option value="">All urgencies</option><Options values={urgencies} /></select>
          </div>}
          {(staff.error || areas.error) && <Pending error={staff.error ?? areas.error} />}
          {!!totalFilters && <button className="reset" onClick={() => { setQuery(''); apply({}) }}>
            Clear filters ({totalFilters})</button>}
        </div>
        {!data ? <Pending error={error} /> : <>
          <Pager pagination={data.pagination} change={go} />
          <div className="queue-list">
            {data.data.length === 0 && <p className="empty">{totalFilters ? 'No matching complaints.' : 'No complaints yet.'}</p>}
            {data.data.map(row => <Link key={row.id} to={'/app/tickets/' + row.id}
              className="queue-row" aria-current={selected === row.id ? 'page' : undefined}>
              <div className="ticket-meta"><Reference row={row} /><Badge status={row.status} /></div>
              <b>{row.subject}</b>
              <small>{row.customer?.displayName} &middot; {row.area.name}</small>
              <small className="row-footer"><span>{row.assignedTo?.displayName ?? 'Unassigned'}</span><When date={row.createdAt} /></small>
            </Link>)}
          </div>
        </>}
      </section>
      <div className="reader">
        {id && <Link className="back" to="/app/tickets">&larr; Inbox</Link>}
        {selected ? <Detail key={selected} user={user} staff={staff.items} id={selected} revision={revision} refresh={refresh} />
          : <p className="empty">{error ? 'Inbox unavailable.' : data ? 'No complaint selected.' : 'Loading inbox...'}</p>}
      </div>
    </div>
  </div>
}
