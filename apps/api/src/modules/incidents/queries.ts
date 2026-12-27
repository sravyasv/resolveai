import { IncidentStatus, type PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { missing } from '../../middleware/http.js'
import { paging, type Viewer } from '../tickets/queries.js'

const name = { select: { name: true } }
const person = { select: { displayName: true } }
const fields = {
  id: true, status: true, title: true, category: true, service: name, area: name, manager: person,
  createdAt: true, confirmedAt: true, resolvedAt: true, firstReportAt: true, lastReportAt: true,
  _count: { select: { Ticket_incident: true, IncidentImpact_incident: true } }
} as const
export function range({ page, limit }: { page: number, limit: number }) {
  return { skip: (page - 1) * limit, take: limit, orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }] }
}
const filters = paging.extend({
  status: z.enum(IncidentStatus).optional(), service: z.uuid().optional(), area: z.uuid().optional(),
  date: z.iso.date().optional()
})
export async function incidents(db: PrismaClient, organizationId: string, query: unknown) {
  const { page, limit, status, service, area, date } = filters.parse(query)
  const where = { organizationId, status, serviceId: service, areaId: area,
    ...(date && { createdAt: { gte: new Date(date), lt: new Date(Date.parse(date) + 86400000) } }) }
  const [data, total] = await db.$transaction([
    db.incident.findMany({ where, select: fields, ...range({ page, limit }) }), db.incident.count({ where })
  ], { isolationLevel: 'RepeatableRead' })
  return { data, pagination: { page, limit, total } }
}

const pageNumber = paging.shape.page
const sections = z.strictObject({ reports: pageNumber, people: pageNumber, events: pageNumber })
export function investigation(db: PrismaClient, user: Viewer, id: string, query: unknown) {
  const pages = sections.parse(query)
  const { organizationId } = user
  const where = { organizationId, incidentId: id }
  const slice = (page: number) => range({ page, limit: 20 })
  return db.$transaction(async tx => {
    const incident = await tx.incident.findFirst({ where: { organizationId, id },
      select: { ...fields, evidence: true, publicNote: true, correlationRuleVersion: true } })
    if (!incident) throw missing()
    const reporters = await tx.ticket.findMany({ where, distinct: ['customerId'], select: { customerId: true } })
    const ids = new Set(reporters.map(t => t.customerId))
    const members = await tx.incidentImpact.findMany({ where, distinct: ['customerId'], select: { customerId: true } })
    const reports = await tx.ticket.findMany({ where, ...slice(pages.reports), select: {
      id: true, subject: true, summary: true, status: true, classificationSource: true, createdAt: true,
      assignedTo: person, urgency: true
    } })
    const people = user.role === 'AGENT' ? undefined : (await tx.incidentImpact.findMany({
      where, ...slice(pages.people), select: { id: true, customerId: true, customer: person }
    })).map(m => ({ id: m.id, displayName: m.customer.displayName, reported: ids.has(m.customerId) }))
    const events = await tx.timelineEvent.findMany({ where, ...slice(pages.events), select: {
      id: true, actor: person, eventType: true, message: true, visibility: true, createdAt: true
    } })
    return { ...incident, reports, people, events, eventCount: await tx.timelineEvent.count({ where }),
      reporters: ids.size, potential: members.length, reportedInSnapshot: members.filter(m => ids.has(m.customerId)).length }
  }, { isolationLevel: 'RepeatableRead' })
}

export async function serviceStatus(db: PrismaClient, { organizationId, id: customerId }: Viewer) {
  const memberships = await db.membership.findMany({ where: { organizationId, customerId, active: true },
    select: { serviceId: true, areaId: true } })
  return db.incident.findMany({ where: { organizationId, OR: memberships, status: { in: ['CONFIRMED','INVESTIGATING'] } },
    select: { publicNote: true, status: true, service: name, area: name }, orderBy: { createdAt: 'desc' } })
}

export async function notices(db: PrismaClient, user: Viewer, query: unknown) {
  const { page, limit, unread } = paging.extend({ unread: z.enum(['true','false']).optional() }).parse(query)
  const own = { organizationId: user.organizationId, recipientId: user.id }
  const where = { ...own, ...(unread === 'true' && { readAt: null }) }
  const [rows, total, unreadCount] = await db.$transaction([
    db.notification.findMany({ where, ...range({ page, limit }), select: {
      id: true, message: true, kind: true, createdAt: true, readAt: true,
      incident: { select: { service: name, area: name, Ticket_incident: {
        where: { organizationId: user.organizationId, customerId: user.id },
        select: { id: true }, orderBy: { createdAt: 'desc' }, take: 1
      } } }
    } }),
    db.notification.count({ where }), db.notification.count({ where: { ...own, readAt: null } })
  ], { isolationLevel: 'RepeatableRead' })
  const data = rows.map(({ incident, ...row }) => ({ ...row, service: incident?.service.name,
    area: incident?.area.name, ticketId: incident?.Ticket_incident[0]?.id }))
  return { data, unreadCount, pagination: { page, limit, total } }
}
export async function markRead(db: PrismaClient, user: Viewer, id?: string) {
  const where = { organizationId: user.organizationId, recipientId: user.id, id }
  const { count } = await db.notification.updateMany({ where: { ...where, readAt: null }, data: { readAt: new Date() } })
  if (id && !count && !await db.notification.findFirst({ where, select: { id: true } })) throw missing()
  return { count }
}

export async function auditHistory(db: PrismaClient, organizationId: string, query: unknown) {
  const { page, limit } = paging.parse(query)
  const where = { organizationId }
  const [data, total] = await db.$transaction([
    db.auditEvent.findMany({ where, ...range({ page, limit }), select: {
      id: true, createdAt: true, action: true, actor: person, targetType: true, targetId: true, requestId: true, metadata: true
    } }), db.auditEvent.count({ where })
  ], { isolationLevel: 'RepeatableRead' })
  return { data, pagination: { page, limit, total } }
}
