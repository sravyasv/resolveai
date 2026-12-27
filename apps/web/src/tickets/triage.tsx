import { Bot, ListChecks, UserRoundCheck, Clock3 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { Page, Session, Ticket, TicketRow } from '@resolveai/shared'
import { Form } from '../ui'

export const categories = ['CONNECTIVITY','PERFORMANCE','BILLING','DELIVERY','SERVICE_UNAVAILABLE','FACILITY','OTHER']
export const urgencies = ['LOW','MEDIUM','HIGH']
const sources: Record<string,string> = { MANUAL: 'Staff review', RULES: 'Local rules', GEMINI: 'Gemini AI', GROQ: 'Groq AI' }
const label = (v: string) => v[0] + v.slice(1).replaceAll('_',' ').toLowerCase()
export function Options({ values }: { values: string[] }) {
  return <>{values.map(v => <option key={v} value={v}>{label(v)}</option>)}</>
}
export function hasPending(page: Page<TicketRow>) {
  return page.data.some(row => row.classificationState === 'PENDING')
}

export function Progress({ row }: { row: TicketRow }) {
  const reviewing = row.classificationState === 'REVIEW_REQUIRED'
  const Icon = row.classificationSource === 'RULES' ? ListChecks : row.classificationSource === 'MANUAL' ? UserRoundCheck
    : row.classificationSource ? Bot : Clock3
  return <small className={'progress ' + row.classificationState}>
    <Icon size={14}/>{reviewing ? 'Needs staff review' : row.classificationState === 'PENDING' ? 'Classification pending' : 'Classified'}
    {row.classificationSource && ' · ' + sources[row.classificationSource]}
  </small>
}

type Props = { ticket: Ticket, user?: Session, act: (name: string, values: object) => Promise<void> }
export function Triage({ ticket, user, act }: Props) {
  const [editing, edit] = useState(false)
  const allowed = !ticket.incident && (user?.role === 'ADMIN' || user?.role === 'MANAGER')
  return <section className="triage" aria-label="Classification">
    <div className="ticket-meta">
      <div role="status"><Progress row={ticket} /></div>
      {allowed && <button aria-expanded={editing} onClick={() => edit(!editing)}>
        {editing ? 'Cancel review' : 'Review classification'}
      </button>}
    </div>
    {ticket.serviceUpdate && <div className="group-note">Service {label(ticket.serviceUpdate.status).toLowerCase()} · {ticket.serviceUpdate.publicNote}</div>}
    {user && <>
      {ticket.needsReview && !ticket.classificationSource && <p>Automatic processing failed. A manager or administrator can classify this complaint.</p>}
      {ticket.category && ticket.urgency && <div className="signals">
        <b>{label(ticket.category)}</b>
        <span className={ticket.urgency}>{label(ticket.urgency)} urgency</span>
      </div>}
      {ticket.summary && <p>{ticket.summary}</p>}
      {!!ticket.evidence?.length && <div className="quotes">
        <small>Reported phrases</small>
        {ticket.evidence.map((quote, index) => <q key={index}>{quote}</q>)}
      </div>}
      {ticket.incident && <small className="group-note">{ticket.incident.status === 'CANDIDATE'
        ? 'Possible shared incident · Awaiting human confirmation' : 'Linked incident · ' + label(ticket.incident.status)}
        {' · Rule ' + ticket.incident.correlationRuleVersion} <Link to={'/app/incidents/' + ticket.incident.id}>Open incident →</Link></small>}
      {allowed && editing && <Form label="Save classification" submit={values => act('review-classification', values)}>
        <div className="review-fields">
          <label>Category<select name="category" required defaultValue={ticket.category ?? ''}>
            <option disabled value="">Select category</option><Options values={categories} />
          </select></label>
          <label>Urgency<select name="urgency" required defaultValue={ticket.urgency ?? ''}>
            <option disabled value="">Select urgency</option><Options values={urgencies} />
          </select></label>
        </div>
        <label>Summary<textarea name="summary" rows={2} maxLength={240} required defaultValue={ticket.summary ?? ''} /></label>
        <label>Reason for review (staff only)<textarea name="reason" rows={2} maxLength={2000} required /></label>
        <small>Saving checks for related reports. Once linked to an incident, this classification is locked.</small>
      </Form>}
    </>}
  </section>
}
