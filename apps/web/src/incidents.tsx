import { Activity, ArrowUpRight, CheckCheck, CircleSlash, Earth, LockKeyhole, Network, RefreshCw, Users } from 'lucide-react'
import { Dialog, Empty, Metric, Tabs } from './primitives'
import { useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import type { ApiResponse, Area, IncidentRow, Investigation, Page, Service, Session } from '@resolveai/shared'
import { Form, Pending, request, useResource } from './ui'
import { Badge, Pager, When, useOptions } from './tickets/parts'
import { refCode, words } from './operations'

const states = ['CANDIDATE','CONFIRMED','INVESTIGATING','RESOLVED','DISMISSED']
function State({ status }: { status: string }) {
  return <span className={'flag ' + status}>{words(status)}</span>
}
function Index() {
  const [params, set] = useSearchParams()
  const [version, refresh] = useState(0)
  const services = useOptions<Service>('services')
  const areas = useOptions<Area>('areas')
  const { data, error } = useResource<Page<IncidentRow>>('incidents?' + params, version)
  function update(key: string, value: string) {
    if (key !== 'page') params.delete('page')
    if (value) params.set(key,value)
    else params.delete(key)
    set(params)
  }
  const filter = (key: string) => ({ value: params.get(key) ?? '',
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => update(key,e.target.value) })
  return <div className="ops">
    <div className="op-title"><h1>Incidents</h1><button onClick={() => refresh(n => n + 1)}>Refresh</button></div>
    <div className="sheet">
      <div className="op-filters">
        <label>Status<select {...filter('status')}><option value="">All statuses</option>
          {states.map(s => <option key={s} value={s}>{words(s)}</option>)}</select></label>
        <label>Service<select {...filter('service')}><option value="">All services</option>
          {services.items?.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label>Area<select {...filter('area')}><option value="">All areas</option>
          {areas.items?.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <label>Created (UTC)<input type="date" {...filter('date')} /></label>
        {!!params.size && <button onClick={() => set({})}>Clear</button>}
      </div>
      {(services.error || areas.error) && <Pending error={services.error ?? areas.error} />}
      {!data ? <Pending error={error} /> : <>
        <Pager pagination={data.pagination} change={page => update('page',String(page))} />
        {!data.data.length ? <p className="empty">{params.size ? 'No incidents match these filters.' : 'No related reports have reached the review threshold.'}</p> :
          <table className="ledger"><thead><tr><th>Incident</th><th>Status</th><th>Service / area</th><th>Reports</th><th>Owner</th><th>Created</th></tr></thead>
          <tbody>{data.data.map(row => <tr key={row.id}>
            <td><Link to={'/app/incidents/' + row.id}>{words(row.category)}<small>INC-{refCode(row.id)}</small></Link></td>
            <td><State status={row.status} /></td>
            <td data-label="Service">{row.service.name} / {row.area.name}</td>
            <td data-label="Linked reports">{row._count.Ticket_incident}</td>
            <td data-label="Owner">{row.manager?.displayName ?? 'Unassigned'}</td>
            <td data-label="Created"><When date={row.createdAt} /></td>
          </tr>)}</tbody></table>}
      </>}
    </div>
  </div>
}

function Switcher({ id, version }: { id: string, version: number }) {
  const [page, change] = useState(1)
  const { data, error } = useResource<Page<IncidentRow>>('incidents?page=' + page, version)
  return <aside className="incident-nav" aria-label="Select incident">
    <Link to="/app/incidents">All incidents <ArrowUpRight size={14}/></Link>
    {!data ? <Pending error={error}/> : <>
      <Pager pagination={data.pagination} change={change}/>
      {data.data.map(row => <Link to={'/app/incidents/' + row.id} key={row.id}
        aria-current={row.id === id ? 'page' : undefined}>
        <small>INC-{refCode(row.id)}</small>
        <b>{row.service.name} / {row.area.name}</b>
        <small>{words(row.category)}</small><State status={row.status}/>
      </Link>)}
    </>}
  </aside>
}
const commands = { confirm:CheckCheck, investigate:Activity, internal:LockKeyhole, update:Earth, resolve:CheckCheck, dismiss:CircleSlash }
function CommandIcon({ mode }: { mode: Mode }) {
  const Icon = commands[mode]
  return <Icon size={15}/>
}
const labels = { confirm: 'Confirm incident', dismiss: 'Dismiss candidate', investigate: 'Start investigation',
  internal: 'Add internal note', update: 'Publish update', resolve: 'Resolve incident' }
type Mode = keyof typeof labels
function Controls({ item, saved }: { item: Investigation, saved: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [mode, choose] = useState<Mode>('confirm')
  const [key, changeKey] = useState('')
  const [busy, saving] = useState(false)
  const options: Mode[] = item.status === 'CANDIDATE' ? ['confirm','dismiss'] :
    item.status === 'CONFIRMED' ? ['investigate','internal','update','resolve'] :
    item.status === 'INVESTIGATING' ? ['update','internal','resolve'] : []
  if (!options.length) return null
  const note = mode === 'internal' || mode === 'update'
  const publish = mode !== 'internal' && mode !== 'dismiss'
  return <div className="op-buttons">{options.map((v,i) => <button key={v} className={i ? '' : 'primary'}
    onClick={() => { choose(v); changeKey(crypto.randomUUID()); dialog.current?.showModal() }}><CommandIcon mode={v}/>{labels[v]}</button>)}
    <Dialog ref={dialog} title={labels[mode]} busy={busy} className="op-dialog">
      <p>{item.service.name} / {item.area.name}</p>
      <Form key={key} label={labels[mode]} submit={async values => {
        saving(true)
        try {
          const body = note ? { message: values.message, visibility: publish ? 'CUSTOMER_PUBLIC' : 'INTERNAL' } : values
          await request('incidents/' + item.id + '/' + (note ? 'notes' : mode), 'POST', body, key)
          dialog.current?.close()
          saved()
        } finally { saving(false) }
      }}>
        {(mode === 'confirm' || mode === 'dismiss') && <label>Reason for decision · Staff only
          <textarea required name="reason" rows={3} maxLength={2000} /></label>}
        {mode !== 'dismiss' && <label>{publish ? 'Customer-facing update' : 'Internal note'}
          <textarea required name={note ? 'message' : mode === 'resolve' ? 'resolutionNote' : 'publicNote'} rows={4} maxLength={2000} />
          {publish && <small>Published to customers. Omit names, private details and unverified causes.</small>}</label>}
        {mode === 'confirm' && <p>Active memberships will be recorded and each potential customer will receive one notice.</p>}
        {mode === 'resolve' && <p>Customers will be notified. Eligible complaints will await individual confirmation.</p>}
        {mode === 'dismiss' && <p>Reports will be unlinked and excluded for the rest of their original grouping window.</p>}
      </Form>
    </Dialog>
  </div>
}

function Audience({ item }: { item: Investigation }) {
  const { potential, reportedInSnapshot, reporters } = item
  const portion = potential ? reportedInSnapshot / potential * 100 : 0
  return <section className="impact">
    <h2><Users size={17}/> Potential impact</h2>
    {!item.confirmedAt ? <p>{item.status === 'DISMISSED' ? 'Dismissed without notifying customers.' :
      'Confirmation records active memberships in this service area and sends a notice.'}</p> : <>
      <div className="audience">
        <div className="impact-ring"><svg viewBox="0 0 110 110" aria-hidden="true">
          <circle cx="55" cy="55" r="47" />
          <circle cx="55" cy="55" r="47" pathLength="100" strokeDasharray={portion + ' 100'} /></svg>
          <div><b>{potential}</b><small>customers</small></div></div>
        <div><div className="legend"><i />Reported <b>{reportedInSnapshot}</b></div>
          <div className="legend"><i />No report <b>{potential - reportedInSnapshot}</b></div></div>
      </div>
      <small>{item._count.IncidentImpact_incident} active memberships at confirmation. Actual impact remains unverified.</small>
      {reporters > reportedInSnapshot && <p>{reporters - reportedInSnapshot} additional reporters outside this snapshot.</p>}
    </>}
  </section>
}

function Case({ id, user }: { id: string, user: Session }) {
  const [pages, change] = useState({ reports: 1, events: 1, people: 1 })
  const [version, set] = useState(0)
  const [notice, say] = useState('')
  const [tab, select] = useState<'reports'|'events'|'people'>('reports')
  const query = 'reports=' + pages.reports + '&people=' + pages.people + '&events=' + pages.events
  const { data, error } = useResource<ApiResponse<Investigation>>('incidents/' + encodeURIComponent(id) + '?' + query, version)
  if (!data) return <Pending error={error} />
  const item = data.data
  const { evidence, events, reports, people } = item
  const counts = { reports: item._count.Ticket_incident, events: item.eventCount, people: item._count.IncidentImpact_incident }
  const refresh = () => { change({ reports: 1, events: 1, people: 1 }); set(n => n + 1) }
  const sections = ['Reports (' + counts.reports + ')','Timeline (' + counts.events + ')']
  if (people && item.confirmedAt) sections.push('Audience (' + counts.people + ')')
  const keys = ['reports','events','people'] as const
  return <div className="ops investigation">
    <Switcher id={id} version={version}/>
    <div className="case-body">
    <div className="op-line case-back"><Link to="/app/incidents">← Incidents</Link>
      <button onClick={() => { say(''); refresh() }}><RefreshCw size={14}/> Refresh</button></div>
    <div className="case-heading">
      <div className="op-line"><span className="ref">INC-{refCode(id)}</span><State status={item.status} />
        {item.confirmedAt && <small>Confirmed <When date={item.confirmedAt} /></small>}
        {item.resolvedAt && <small>Resolved <When date={item.resolvedAt} /></small>}</div>
      <h1>{item.service.name} <span>/</span> {item.area.name}</h1>
      <p>{words(item.category)} · Opened <When date={item.createdAt} /> · Owner {item.manager?.displayName ?? 'unassigned'}</p>
      {user.role !== 'AGENT' && <Controls item={item} saved={() => { say('Incident history updated.'); refresh(); select('events') }} />}
      {notice && <small role="status">{notice}</small>}
    </div>
    <div className="case-grid">
      <div className="case-main">
        <section className="evidence">
          <div className="op-line"><h2><Network size={17}/> Correlation evidence</h2><small>Rule {item.correlationRuleVersion}</small></div>
          <div className="proof">
            <Metric label="Original reporters" value={evidence.distinctCustomers}/>
            <Metric label="Required" value={evidence.threshold}/>
            <Metric label="Time window" value={Math.round((Date.parse(evidence.windowEnd)-Date.parse(evidence.windowStart))/60000) + ' min'}/>
          </div>
          <p>{evidence.reportIds.length} reports matched the same service, area and {words(item.category).toLowerCase()} category. The cause is unverified.</p>
          <small><When date={evidence.windowStart} /> – <When date={evidence.windowEnd} /></small>
        </section>
        <div id="case-tabs"><Tabs label="Investigation sections" items={sections} selected={keys.indexOf(tab)} choose={n => select(keys[n]!)} /></div>
        <div className="records">
          {tab === 'reports' && <>
            <small>{item.reporters} distinct reporters · First <When date={item.firstReportAt} /> · Latest <When date={item.lastReportAt} /></small>
            {item.status === 'RESOLVED' && reports.length > 0 && <div className="recovery-count">
              <CheckCheck size={18}/><strong>{reports.filter(r => r.status === 'RESOLVED').length} of {reports.length} confirmed recovery</strong>
              <span>{reports.filter(r => r.status === 'WAITING_CUSTOMER').length} awaiting confirmation · {reports.filter(r => r.status === 'REOPENED').length} reopened</span>
              {counts.reports > reports.length && <small>Current page only</small>}
            </div>}
            {!reports.length && <Empty>No linked reports.</Empty>}
            {reports.map(r => <article className="report-line" key={r.id}>
              <small className="ref">#{refCode(r.id)}</small>
              <div className="op-line"><Link to={'/app/tickets/' + r.id}>{r.subject} <ArrowUpRight size={15}/></Link><Badge status={r.status} /></div>
              <p>{r.summary}</p><small>{r.classificationSource === 'RULES' ? 'Local rules' : r.classificationSource === 'MANUAL' ? 'Staff review' : words(r.classificationSource) + ' AI'} · {words(r.urgency)} urgency · {r.assignedTo?.displayName ?? 'Unassigned'} · <When date={r.createdAt} /></small>
            </article>)}
          </>}
          {tab === 'events' && <ol className="stream">
            {events.map(e => <li key={e.id} data-event={e.eventType}><details open>
              <summary>{words(e.eventType)} <span className={e.visibility === 'INTERNAL' ? 'internal' : 'public-tag'}>
                {e.visibility === 'INTERNAL' ? 'Staff only' : 'Public'}</span></summary>
              <p>{e.message}</p><small>{e.actor?.displayName ?? 'System'} · <When date={e.createdAt} /></small>
            </details></li>)}
            {pages.events * 20 >= counts.events && !events.some(e => e.eventType === 'CANDIDATE_CREATED') &&
              <li>Candidate created <small><When date={item.createdAt} /></small></li>}
          </ol>}
          {tab === 'people' && people?.map(p => <div className="op-line person" key={p.id}><b>{p.displayName}</b>
            <small>{p.reported ? 'Filed a report' : 'No report'}</small></div>)}
          <Pager pagination={{ page: pages[tab], limit: 20, total: counts[tab] }} change={n => change({ ...pages, [tab]: n })} />
        </div>
      </div>
      <div className="case-side">
        <Audience item={item} />
        {item.publicNote && <section className="published"><h2>{item.resolvedAt ? 'Recovery update' : 'Latest public update'}</h2>
          <p>{item.publicNote}</p></section>}
        {tab !== 'events' && <section className="preview"><h2><Activity size={17}/>Incident history</h2>
          <ol className="stream compact-stream">{events.slice(0,4).map(e =>
            <li key={e.id} data-event={e.eventType}><b>{words(e.eventType)}</b><small><When date={e.createdAt} /></small></li>)}</ol>
          <button onClick={() => { select('events'); document.getElementById('case-tabs')?.scrollIntoView() }}>Explore timeline →</button>
        </section>}
      </div>
    </div>
    </div>
  </div>
}
export function Incidents({ user }: { user: Session }) {
  const { id } = useParams()
  return id ? <Case id={id} key={id} user={user} /> : <Index />
}
