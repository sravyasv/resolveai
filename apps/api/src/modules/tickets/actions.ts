import type { PrismaClient, Prisma, Ticket, Visibility } from '@prisma/client'
import { z } from 'zod'
import { HttpError, missing } from '../../middleware/http.js'
import { detail, scope, text, type Viewer } from './queries.js'

const empty = z.strictObject({}).default({})
const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('claim'), body: empty }),
  z.object({ action: z.literal('assign'), body: z.strictObject({ assigneeId: z.uuid().toLowerCase() }) }),
  z.object({ action: z.literal('start'), body: empty }),
  z.object({ action: z.literal('request-confirmation'), body: z.strictObject({ note: text(1) }) }),
  z.object({ action: z.literal('notes'), body: z.strictObject({
    visibility: z.enum(['INTERNAL', 'CUSTOMER_PUBLIC']), message: text(1)
  }) }),
  z.object({ action: z.literal('confirm'), body: z.strictObject({ note: text(1).optional() }).default({}) }),
  z.object({ action: z.literal('reopen'), body: z.strictObject({ reason: text(1) }) })
])
function conflict(): never {
  throw new HttpError(409, 'INVALID_TRANSITION', 'This action is no longer available. Refresh the complaint.')
}

export function act(db: PrismaClient, user: Viewer, id: string, action: string, body: unknown, requestId: string) {
  const input = command.parse({ action, body })
  const { organizationId, id: actorId } = user
  const where = { ...scope(user), id }
  return db.$transaction(async tx => {
    // All decisions see the state after the previous writer committed.
    const owner = user.role === 'CUSTOMER' ? actorId : null
    const [ticket] = await tx.$queryRaw<Pick<Ticket,
      'status' | 'firstResponseAt' | 'assignedToId'>[]>`
      SELECT status, "firstResponseAt", "assignedToId" FROM tickets
      WHERE id = ${id}::uuid AND "organizationId" = ${organizationId}::uuid
        AND (${owner}::uuid IS NULL OR "customerId" = ${owner}::uuid)
      FOR UPDATE`
    if (!ticket) throw missing()
    const { status, assignedToId } = ticket
    const now = new Date()
    const response = ticket.firstResponseAt ? {} : { firstResponseAt: now }
    const canStart = status === 'OPEN' || status === 'REOPENED'
    const update = (data: Prisma.TicketUncheckedUpdateInput) => tx.ticket.update({ where, data, select: { id: true } })
    const event = (eventType: string, message: string, visibility: Visibility = 'CUSTOMER_PUBLIC') =>
      tx.timelineEvent.create({ data: {
        organizationId, ticketId: id, actorId, eventType, visibility, message, metadata: {}, createdAt: now
      } })
    const audit = (name: string, metadata: Prisma.InputJsonObject = {}) => tx.auditEvent.create({
      data: { organizationId, actorId, requestId, action: name, targetType: 'ticket', targetId: id, metadata }
    })
    if (['start','notes','request-confirmation'].includes(input.action)) {
      if (!assignedToId) conflict()
      if (user.role === 'AGENT' && assignedToId !== actorId)
        throw new HttpError(403, 'FORBIDDEN', 'Only the assigned agent can update this complaint.')
    }

    switch (input.action) {
      case 'claim': {
        const claimed = await tx.ticket.updateMany({
          where: { ...where, assignedToId: null, status: { in: ['OPEN','REOPENED'] } },
          data: { assignedToId: actorId }
        })
        if (claimed.count !== 1) conflict()
        await event('CLAIMED', 'Claimed this complaint.', 'INTERNAL')
        await audit('TICKET_CLAIMED', { assigneeId: actorId })
        break
      }
      case 'assign': {
        const { assigneeId } = input.body
        if (status === 'RESOLVED' || assigneeId === assignedToId) conflict()
        const [target] = await tx.$queryRaw<{ displayName: string }[]>`
          SELECT "displayName" FROM users WHERE "organizationId" = ${organizationId}::uuid
            AND id = ${assigneeId}::uuid AND active AND role IN ('AGENT','MANAGER') FOR SHARE`
        if (!target) throw missing()
        await update({ assignedToId: assigneeId })
        await event('ASSIGNED', 'Assigned to ' + target.displayName + '.', 'INTERNAL')
        await audit('TICKET_ASSIGNED', { previousId: assignedToId, assigneeId })
        break
      }
      case 'start':
        if (!canStart) conflict()
        await update({ status: 'IN_PROGRESS', ...response })
        await event('STARTED', 'The support team started investigating.')
        break
      case 'notes': {
        if (status === 'RESOLVED') conflict()
        const { visibility, message } = input.body
        if (visibility === 'CUSTOMER_PUBLIC') await update({ updatedAt: now, ...response })
        await event(visibility === 'INTERNAL' ? 'INTERNAL_NOTE' : 'UPDATE', message, visibility)
        break
      }
      case 'request-confirmation':
        if (status !== 'IN_PROGRESS') conflict()
        await update({ status: 'WAITING_CUSTOMER' })
        await event('CONFIRMATION_REQUESTED', input.body.note)
        break
      case 'confirm':
        if (status !== 'WAITING_CUSTOMER') conflict()
        await update({ status: 'RESOLVED', resolvedAt: now, customerConfirmedAt: now })
        await event('RECOVERY_CONFIRMED', input.body.note ?? 'Service recovery confirmed.')
        await audit('RECOVERY_CONFIRMED')
        break
      case 'reopen':
        if (status !== 'WAITING_CUSTOMER' && status !== 'RESOLVED') conflict()
        await update({ status: 'REOPENED', resolvedAt: null, customerConfirmedAt: null })
        await event('REOPENED', input.body.reason)
        await event('REVIEW_REQUIRED', 'Customer requested follow-up. Manager review needed.', 'INTERNAL')
        await audit('TICKET_REOPENED')
        break
    }
    return detail(tx, user, id)
  })
}
