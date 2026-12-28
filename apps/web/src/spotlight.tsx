import { ArrowUpRight, Network, Users } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { ApiResponse, IncidentRow, Investigation, Page } from '@resolveai/shared'
import { Pending, useResource } from './ui'
import { refCode, words } from './operations'

export function Spotlight({ status }: { status: string }) {
  const { data, error } = useResource<Page<IncidentRow>>('incidents?status=' + status + '&limit=1')
  const incident = data?.data[0]
  if (!data) return <Pending error={error}/>
  return incident ? <IncidentFlow id={incident.id}/> : <Link to="/app/incidents">View current incidents</Link>
}

function IncidentFlow({ id }: { id: string }) {
  const { data, error } = useResource<ApiResponse<Investigation>>('incidents/' + id)
  if (!data) return <Pending error={error}/>
  const item = data.data
  const reports = item.reports.slice(0,3)
  const confirmed = item.reports.filter(r => r.status === 'RESOLVED').length
  const count = item._count.Ticket_incident
  const candidate = item.status === 'CANDIDATE'
  const resolved = item.status === 'RESOLVED'
  if (item.status === 'DISMISSED') return <Link to="/app/incidents">View current incidents</Link>
  return <section className="spotlight" aria-label="Incident focus">
    <div className="focus-title">
      <span>{words(item.status)}</span> INC-{refCode(id)}
      <Link to={'/app/incidents/' + id}>{candidate ? 'Review' : 'Open incident'} <ArrowUpRight size={16}/></Link>
    </div>
    <h2>{item.service.name} · {item.area.name}</h2>
    <div className="convergence">
      <div>{reports.map(r => <Link key={r.id} to={'/app/tickets/' + r.id}
        aria-label={'Complaint ' + refCode(r.id) + ', ' + r.subject}>#{refCode(r.id)}</Link>)}</div>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {reports.map((r,i) => <path key={r.id}
          d={'M0 ' + (i + .5) * 100 / reports.length + ' C50 ' + (i + .5) * 100 / reports.length + ' 50 50 100 50'}/>)}
      </svg>
      <div className="hub"><Network size={24} aria-hidden="true"/></div>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M0 50 H100"/></svg>
      <div className="reach"><Users size={18}/><b>{candidate ? 'Pending' : item.potential}</b><small>{candidate ? 'Impact snapshot' : 'Potentially affected customers'}</small></div>
    </div>
    <div className="focus-foot">
      <span>{count} reports · {item.reporters} distinct reporters{count > reports.length && ' · ' + reports.length + ' shown'}</span>
      <span>{candidate ? 'Manager review required' : resolved ?
        confirmed + ' of ' + item.reports.length + ' recoveries confirmed' + (count > item.reports.length ? ' on page 1' : '') :
        words(item.category)}</span>
    </div>
  </section>
}
