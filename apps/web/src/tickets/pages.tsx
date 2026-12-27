import { Search, SlidersHorizontal, RefreshCw, ChevronRight, CircleAlert } from 'lucide-react'
import { Empty } from '../primitives'
import { useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import type { ApiResponse, Area, Membership, Page, Session, Staff, TicketRow } from '@resolveai/shared'
import { Field, Form, Pending, request, useResource } from '../ui'
import { Badge, Pager, Reference, StatusOptions, useOptions, When } from './parts'
import { Detail } from './detail'
import { categories, urgencies, Options, Progress, hasPending } from './triage'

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
          <small>10 to 2,000 characters. Use fictional details only. Leave out names, contact details, government IDs, payment and health information.</small>
        </label>
        <small>When hosted AI is enabled, ResolveAI may send redacted complaint text to Google Gemini or Groq for classification. Redaction can miss personal details.</small>
      </Form>}
  </div>
}

export function History() {
  const [status, filter] = useState('')
  const [page, change] = useState(1)
  const { data, error } = useResource<Page<TicketRow>>('me/tickets?page=' + page + (status && '&status=' + status), 0, hasPending)
  return <section className="history surface">
    <div className="spread"><h2>My complaints</h2>
    <select aria-label="Filter complaints by status" value={status} onChange={e => { filter(e.target.value); change(1) }}>
      <StatusOptions />
    </select></div>
    {!data ? <Pending error={error} /> : <>
      {!data.data.length && <Empty>{status ? 'No complaints with this status.' : 'You have not submitted any complaints yet.'}</Empty>}
      {data.data.map(row => <Link key={row.id} className="history-row" to={'/customer/tickets/' + row.id}>
        <div><Reference row={row} /><b>{row.subject}</b>
          {row.status === 'WAITING_CUSTOMER' && <strong className="needs-action">Check your service and confirm recovery →</strong>}
          <small>{row.service.name} / {row.area.name} &middot; <When date={row.createdAt} /></small>
          <Progress row={row} />
        </div><Badge status={row.status} /><ChevronRight size={16}/>
      </Link>)}
      <Pager pagination={data.pagination} change={change} />
    </>}
  </section>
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
  const { data, error } = useResource<Page<TicketRow>>('tickets?' + params, revision, hasPending)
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
      <div><div className="kicker">Support</div><h1>Complaint inbox</h1></div>
      <div className="actions"><a href={user.role === 'ADMIN' ? '/app/settings' : '/app'}>
        {user.role === 'ADMIN' ? 'Settings' : 'Directory'}</a>
        <button onClick={refresh}><RefreshCw size={15}/>Refresh inbox</button>
      </div>
    </div>
    <div className="split">
      <section className="queue" aria-label="Complaint list">
        <div className="tools">
          <form className="find" role="search" onSubmit={e => { e.preventDefault(); apply({ ...filters, search: query.trim() }) }}>
            <input aria-label="Search complaints" type="search" placeholder="Subject, customer or full ID" maxLength={120}
              value={query} onChange={e => setQuery(e.target.value)} />
            <button aria-label="Search"><Search size={17}/></button>
          </form>
          <div className="filter-bar">
            <select {...select('status','Status')}><StatusOptions /></select>
            <button aria-expanded={filterOpen} onClick={() => expand(!filterOpen)}>
              <SlidersHorizontal size={15}/>Filters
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
            {data.data.length === 0 && <Empty>{totalFilters ? 'No matching complaints.' : 'No complaints yet.'}</Empty>}
            {data.data.map(row => <Link key={row.id} to={'/app/tickets/' + row.id}
              className="queue-row" aria-current={selected === row.id ? 'page' : undefined}>
              <div className="ticket-meta"><Reference row={row} /><Badge status={row.status} /></div>
              <b>{row.subject}</b>
              <small>{row.customer?.displayName} · {row.service.name} / {row.area.name}</small>
              <div className="row-flags">{row.urgency && <span className={'severity ' + row.urgency}>
                <CircleAlert size={13}/>{row.urgency.toLowerCase()}</span>}
              <Progress row={row} /></div>
              <small className="row-footer"><span>{row.assignedTo?.displayName ?? 'Unassigned'}</span><When date={row.createdAt} /></small>
            </Link>)}
          </div>
        </>}
      </section>
      <div className="reader">
        {id && <Link className="back" to="/app/tickets">&larr; Inbox</Link>}
        {selected ? <Detail key={selected} user={user} staff={staff.items} id={selected} revision={revision} refresh={refresh} />
          : <Empty>{error ? 'Inbox unavailable.' : data ? 'No complaint selected.' : 'Loading inbox...'}</Empty>}
      </div>
    </div>
  </div>
}
