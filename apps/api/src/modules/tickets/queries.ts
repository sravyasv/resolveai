import { Category, TicketStatus, Urgency, type Prisma, type PrismaClient } from '@prisma/client'
import { z } from 'zod'
import type { Session } from '@resolveai/shared'
import { missing } from '../../middleware/http.js'

export type Viewer = Pick<Session, 'id' | 'role'> & { organizationId: string }
export function scope(user: Viewer) {
  return { organizationId: user.organizationId, ...(user.role === 'CUSTOMER' ? { customerId: user.id } : {}) }
}
export const text = (min: number, max = 2000) => z.string().trim().refine(value =>
  !/[\0\uD800-\uDFFF]/u.test(value) && [...value].length >= min && [...value].length <= max)
export const paging = z.strictObject({
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(TicketStatus).optional()
})
const filters = paging.extend({
  category: z.enum(Category).optional(), urgency: z.enum(Urgency).optional(),
  assignee: z.union([z.uuid(), z.literal('unassigned'), z.literal('me')]).optional(),
  area: z.uuid().optional(), search: text(1, 120).optional()
})

const name = { select: { name: true } }
export const summary = {
  id: true, status: true, subject: true, createdAt: true, updatedAt: true,
  classificationState: true, classificationSource: true, service: name, area: name
} as const
const staffFields = {
  customer: { select: { displayName: true } }, assignedTo: { select: { id: true, displayName: true } },
  category: true, urgency: true, classificationSource: true
} as const
function fields(user: Viewer) {
  return user.role === 'CUSTOMER' ? summary : { ...summary, ...staffFields }
}

export async function list(db: PrismaClient, user: Viewer, input: unknown) {
  const query: z.infer<typeof filters> = (user.role === 'CUSTOMER' ? paging : filters).parse(input)
  const { page, limit, status, category, urgency, assignee, area, search } = query
  const where: Prisma.TicketWhereInput = {
    ...scope(user), status, category, urgency, areaId: area,
    assignedToId: assignee === 'unassigned' ? null : assignee === 'me' ? user.id : assignee
  }
  if (search) {
    const match = { contains: search.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const }
    where.OR = [{ subject: match }, { description: match }, { customer: { displayName: match } }]
    if (z.uuid().safeParse(search).success) where.OR.push({ id: search })
  }
  const [data, total] = await db.$transaction([
    db.ticket.findMany({ where, select: fields(user), orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit, take: limit }),
    db.ticket.count({ where })
  ], { isolationLevel: 'RepeatableRead' })
  return { data, pagination: { page, limit, total } }
}

export async function detail(db: PrismaClient | Prisma.TransactionClient, user: Viewer, id: string) {
  const customer = user.role === 'CUSTOMER'
  const ticket = await db.ticket.findFirst({
    where: { ...scope(user), id },
    select: {
      ...fields(user), description: true, resolvedAt: true, customerConfirmedAt: true, firstResponseAt: true,
      ...(customer ? {} : {
        summary: true, evidence: true, classifiedAt: true, needsReview: true, classificationRevision: true,
        incident: { select: { id: true, status: true, correlationRuleVersion: true } }
      }),
      TimelineEvent_ticket: {
        where: { organizationId: user.organizationId, ...(customer ? { visibility: 'CUSTOMER_PUBLIC' as const } : {}) },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true, createdAt: true, eventType: true, message: true,
          ...(!customer && { visibility: true, actor: { select: { displayName: true } } })
        }
      }
    }
  })
  if (!ticket) throw missing()
  const { TimelineEvent_ticket: timeline, ...data } = ticket
  if (customer) {
    const incident = await db.incident.findFirst({
      where: { organizationId: user.organizationId, status: { in: ['CONFIRMED','INVESTIGATING','RESOLVED'] },
        Ticket_incident: { some: { ...scope(user), id } } },
      select: { status: true, publicNote: true }
    })
    if (incident) return { ...data, timeline, serviceUpdate: incident }
  }
  return { ...data, timeline }
}
