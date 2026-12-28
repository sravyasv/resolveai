import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Activity, ArrowUpRight, ClipboardCheck, Inbox, ListFilter, RefreshCw, CalendarDays } from 'lucide-react'
import type { ApiResponse, ManagerOverview, Overview, Session } from '@resolveai/shared'
import { Pending, useResource } from './ui'
import { Button, Empty, Hint, Metric, Panel } from './primitives'
import { statuses } from './tickets/parts'
import { Spotlight } from './spotlight'
import './dashboard.css'

const tones = ['var(--series)','var(--muted)','var(--secondary)','var(--danger)','var(--success)']
function Distribution({ status }: Overview) {
  const total = Object.values(status).reduce((a,b) => a+b,0)
  const rows = Object.entries(statuses).map(([key,label],i) => ({ label, count:status[key] ?? 0, color:tones[i] }))
  return <Panel className="distribution">
    <div className="op-line"><h2>Complaint status</h2><small>Current</small></div>
    {total === 0 ? <Empty>No complaints in this workload.</Empty> : <>
      <div className="dist-total"><b>{total}</b> total</div>
      <div className="stack" aria-hidden="true">{rows.map(r => <i key={r.label}
        style={{ width:r.count / total * 100 + '%', background:r.color }} />)}</div>
      {rows.map(r => <div className="dist" key={r.label}><i style={{ background:r.color }} />
        {r.label}<b>{r.count}</b><small>{(100 * r.count / total).toFixed(1)}%</small></div>)}
    </>}
  </Panel>
}

function Trend({ daily }: Pick<ManagerOverview,'daily'>) {
  const [index, pick] = useState(daily.length-1)
  const current = daily[index]!
  const maximum = Math.max(...daily.flatMap(d => [d.tickets,d.incidents]))
  const scale = Math.max(1,Math.ceil(maximum / 4)) * 4
  const date = (day:string) => new Date(day).toLocaleDateString('en-GB',{ day:'numeric',month:'short',timeZone:'UTC' })
  return <Panel className="trend">
    <div className="op-line"><h2>Report volume</h2><small>Daily totals · UTC</small></div>
    {maximum === 0 ? <Empty>No complaints or incidents were created in this period.</Empty> : <>
      <div className="trend-read" aria-live="polite">
        <span>Complaints <b>{current.tickets}</b></span><span>Incidents <b>{current.incidents}</b></span>
        <time dateTime={current.day}>{date(current.day)}</time>
      </div>
      <div className="plot" onMouseLeave={() => pick(daily.length-1)}>
        {[0,1,2,3,4].map(n => <div className="axis" key={n} style={{ bottom:n * 25 + '%' }}>
          <small>{n * scale / 4}</small></div>)}
        {daily.map((d,i) => <Button key={d.day} aria-pressed={i === index} onClick={() => pick(i)}
          onFocus={() => pick(i)} onMouseMove={() => pick(i)}
          aria-label={d.day + ', ' + d.tickets + ' complaints, ' + d.incidents + ' incidents'}>
          <i style={{ height:100 * d.tickets / scale + '%' }} /><i style={{ height:100 * d.incidents / scale + '%' }} />
          {(daily.length === 7 || i % 6 === 0 || i === daily.length-1) &&
            <small>{date(d.day)}</small>}
        </Button>)}
      </div>
      {daily.length > 7 && <label className="scrub">Explore by day
        <input type="range" min={0} max={daily.length-1} value={index}
          aria-valuetext={current.day + ', ' + current.tickets + ' complaints, ' + current.incidents + ' incidents'}
          onChange={e => pick(Number(e.target.value))}/>
      </label>}
      <small>Includes all new incident candidates.</small>
    </>}
  </Panel>
}

export function Dashboard({ user }: { user: Session }) {
  const [days, choose] = useState(7)
  const [revision, refresh] = useState(0)
  const { data, error } = useResource<ApiResponse<ManagerOverview | Overview>>('analytics/overview?days=' + days, revision)
  const m = data?.data
  const admin = m && 'daily' in m ? m : undefined
  const amount = admin?.responseSeconds
  const focus = admin && ['INVESTIGATING','CONFIRMED','CANDIDATE','RESOLVED'].find(state => admin.incidents[state])
  const summary = admin && [
    { label:'Awaiting review', value:admin.incidents.CANDIDATE ?? 0, Icon:ClipboardCheck, to:'/app/incidents?status=CANDIDATE' },
    { label:'Active incidents', value:(admin.incidents.CONFIRMED ?? 0) + (admin.incidents.INVESTIGATING ?? 0), Icon:Activity, to:'/app/incidents' },
    { label:'Open complaints', value:admin.status.OPEN ?? 0, Icon:Inbox, to:'/app/tickets' },
    { label:'Classification review', value:admin.classifications.REVIEW_REQUIRED ?? 0, Icon:ListFilter }
  ]
  return <div className="ops overview">
    <div className="op-title"><h1>{user.role === 'AGENT' ? 'My workload' : 'Operations overview'}</h1>
      <Hint label="Refresh dashboard"><Button aria-label="Refresh dashboard" onClick={() => refresh(n => n+1)}><RefreshCw size={16} /></Button></Hint>
    </div>
    {!m ? <Pending error={error} /> : !admin ? <>
      <p>Complaints currently assigned to you</p><Distribution status={m.status}/><Link to="/app/tickets">Open inbox →</Link>
    </> : <>
      <div className="op-line"><h2>Current workload</h2>
        <small>{admin.classifications.CLASSIFIED ?? 0} classified · {admin.classifications.PENDING ?? 0} pending</small>
      </div>
      <div className={focus ? 'workload-row focused' : 'workload-row'}>
        <div className="workload sheet">
          {summary?.map(({label,value,Icon,to}) => {
            const stat = <><Icon size={18} /><Metric label={label} value={value}/></>
            return to ? <Link key={label} to={to}>{stat}<ArrowUpRight size={15}/></Link> : <div key={label}>{stat}</div>
          })}
        </div>
        {focus && <Spotlight key={focus + revision} status={focus}/>}
      </div>
      <div className="op-title"><h2>Operational analytics</h2>
        <label className="period-picker"><CalendarDays size={16}/>
          <select aria-label="Reporting period" value={days} onChange={e => choose(Number(e.target.value))}>
            <option value={7}>Last 7 days · UTC</option><option value={30}>Last 30 days · UTC</option>
          </select>
        </label>
      </div>
      <div className="chart-row"><Trend key={days} daily={admin.daily}/><Distribution status={m.status}/></div>
      <div className="op-line"><h2>Recovery performance</h2><small>Last {days} days · UTC</small></div>
      <div className="recovery-metrics sheet">
        <Metric label="Potentially affected" value={admin.potential}><small>Unique customers</small></Metric>
        <Metric label="Incidents resolved" value={admin.resolved}/>
        <Metric label="Recovery confirmations" value={admin.recoveries}/>
        <Metric label="Reopenings" value={admin.reopens}/>
        <Metric label="Mean first response" value={amount == null ? 'N/A' : amount < 60 ?
          Math.round(amount) + 's' : Math.round(amount / 60) + ' min'}><small>{admin.responses} responses</small></Metric>
      </div>
    </>}
  </div>
}
