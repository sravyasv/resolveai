import { LockKeyhole, Send, CircleCheck, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import type { ApiResponse, Session, Staff, Ticket } from '@resolveai/shared'
import { api, Form, Pending, useResource } from '../ui'
import { Badge, Reference, When } from './parts'
import { Triage } from './triage'

const pending = (response: ApiResponse<Ticket>) => response.data.classificationState === 'PENDING'

const titles: Record<string, string> = {
  CLASSIFICATION_REVIEWED: 'Classification reviewed',
  SERVICE_UPDATE: 'Service update',
  SUBMITTED: 'Complaint received', CLAIMED: 'Claimed', ASSIGNED: 'Assignment',
  STARTED: 'Investigation started', UPDATE: 'Support update', INTERNAL_NOTE: 'Team note',
  CONFIRMATION_REQUESTED: 'Recovery check', RECOVERY_CONFIRMED: 'Recovery confirmed',
  REOPENED: 'Complaint reopened', REVIEW_REQUIRED: 'Follow-up'
}

function Timeline({ ticket }: { ticket: Ticket }) {
  return <section className="activity" id="activity" tabIndex={-1}>
    <h3>Activity</h3>
    <ol>{ticket.timeline.slice().reverse().map(item =>
      <li key={item.id} className={item.visibility === 'INTERNAL' ? 'private' : ''}>
        <div className="event-head">
          <b>{titles[item.eventType] ?? item.eventType}</b>
          {item.visibility === 'INTERNAL' && <span className="internal">Staff only</span>}
          <When date={item.createdAt} />
        </div>
        {item.actor && <small>{item.actor.displayName}</small>}
        <p>{item.message}</p>
      </li>)}</ol>
  </section>
}

type Action = (name: string, data?: object) => Promise<void>
function Recovery({ ticket, act }: { ticket: Ticket, act: Action }) {
  const [reopen, setReopen] = useState(ticket.status === 'RESOLVED')
  if (ticket.status !== 'WAITING_CUSTOMER' && ticket.status !== 'RESOLVED') return null
  const waiting = ticket.status === 'WAITING_CUSTOMER'
  return <section className="recovery">
    <h3>{waiting ? 'Is your service working again?' : 'Has the problem returned?'}</h3>
    {waiting && <div className="switch">
      <button aria-pressed={!reopen} onClick={() => setReopen(false)}>Working again</button>
      <button aria-pressed={reopen} onClick={() => setReopen(true)}>Still having trouble</button>
    </div>}
    {reopen ? <Form key="reopen" label="Reopen complaint" submit={values => act('reopen', values)}>
      <label>What is happening now?<textarea name="reason" required maxLength={2000} rows={3} /></label>
    </Form> : <Form key="confirm" label="Confirm recovery" submit={({ note }) => act('confirm', note?.trim() ? { note } : {})}>
      <label>Note for support (optional)<textarea rows={2} maxLength={2000} name="note" /></label>
    </Form>}
  </section>
}

type StaffProps = { user: Session, staff?: Staff[] }
function Operations({ ticket, user, staff, act }: StaffProps & { ticket: Ticket, act: Action }) {
  const [mode, select] = useState<'internal' | 'public' | 'ready'>('internal')
  if (ticket.status === 'RESOLVED') return null
  const manager = user.role === 'ADMIN' || user.role === 'MANAGER'
  const assigned = ticket.assignedTo
  const canWork = assigned && (manager || assigned.id === user.id)
  const canStart = ['OPEN','REOPENED'].includes(ticket.status)
  const candidates = staff?.filter(s => s.role !== 'ADMIN' && s.id !== assigned?.id)
  return <section className="operations">
    <div className="owner-line">
      <div><small>Assigned to</small><b>{assigned?.displayName ?? 'Unassigned'}</b></div>
      {!manager && !assigned && canStart && <Form label="Claim complaint" submit={() => act('claim')} />}
      {manager && (candidates?.length ?
        <Form style="assign" label={assigned ? 'Reassign' : 'Assign'} submit={v => act('assign', v)}>
          <select name="assigneeId" aria-label="Assign to" required defaultValue="">
            <option disabled value="">Choose staff</option>
            {candidates.map(s => <option key={s.id} value={s.id}>{s.displayName} / {s.role.toLowerCase()}</option>)}
          </select>
        </Form> : !assigned && <small>{staff ? 'An active agent or manager is needed.' : 'Loading staff...'}</small>)}
      {canWork && canStart && <Form label="Start investigation" submit={() => act('start')} />}
    </div>
    {canWork && <div className={'compose ' + (mode === 'internal' ? 'private-note' : mode)}>
      <div className="switch">
        <button aria-pressed={mode === 'internal'} onClick={() => select('internal')}><LockKeyhole size={14}/>Internal note</button>
        <button aria-pressed={mode === 'public'} onClick={() => select('public')}><Send size={14}/>Customer update</button>
        {ticket.status === 'IN_PROGRESS' && <button aria-pressed={mode === 'ready'} onClick={() => select('ready')}><CircleCheck size={14}/>Request confirmation</button>}
      </div>
      <Form key={mode} reset label={mode === 'ready' ? 'Request confirmation' : mode === 'internal' ? 'Save internal note' : 'Send update'}
        submit={async ({ message }) => {
          if (mode === 'ready') await act('request-confirmation', { note: message })
          else await act('notes', { message, visibility: mode === 'internal' ? 'INTERNAL' : 'CUSTOMER_PUBLIC' })
        }}>
        <label>{mode === 'internal' ? 'Visible to staff only' : 'Visible to the customer'}
          <textarea name="message" maxLength={2000} rows={3} required
            placeholder={mode === 'ready' ? 'Explain the fix and what to check.' : 'Write a message...'} />
        </label>
      </Form>
    </div>}
  </section>
}

type DetailProps = { id: string, revision: number, refresh: () => void } & Partial<StaffProps>
export function Detail({ id, revision, refresh, user, staff }: DetailProps) {
  const path = (user ? 'tickets/' : 'me/tickets/') + encodeURIComponent(id)
  const { data, error } = useResource<ApiResponse<Ticket>>(path, revision, pending)
  const [notice, setNotice] = useState('')
  if (!data) return <Pending error={error} />
  const ticket = data.data
  const act: Action = async (name, values = {}) => {
    setNotice('')
    await api(path + '/' + name, 'POST', values)
    setNotice(name === 'notes' ? 'Message saved.' : 'Complaint updated.')
    refresh()
  }
  return <article className="ticket-detail">
    <div className="ticket-meta"><Reference row={ticket} /><Badge status={ticket.status} />
      {user && <a className="jump" href="#activity">Activity ({ticket.timeline.length})</a>}
      <button className="refresh" onClick={() => { setNotice(''); refresh() }}><RefreshCw size={14}/>Refresh</button>
    </div>
    <h2>{ticket.subject}</h2>
    <p className="byline">{ticket.customer && <b>{ticket.customer.displayName} &middot; </b>}
      {ticket.service.name} / {ticket.area.name} &middot; <When date={ticket.createdAt} /></p>
    <p className="description">{ticket.description}</p>
    <Triage key={ticket.classificationRevision} ticket={ticket} user={user} act={act} />
    {notice && <div className="saved" role="status">{notice}</div>}
    {user ? <Operations key={ticket.status + ticket.assignedTo?.id} ticket={ticket} user={user} staff={staff} act={act} />
      : <Recovery key={ticket.status} ticket={ticket} act={act} />}
    <Timeline ticket={ticket} />
  </article>
}
