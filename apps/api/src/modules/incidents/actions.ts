import type { PrismaClient, Incident, IncidentStatus, Visibility } from '@prisma/client'
import { z } from 'zod'
import { HttpError, missing } from '../../middleware/http.js'
import { text, type Viewer } from '../tickets/queries.js'
import { lockGroups } from './correlation.js'

const note = text(1)
const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('confirm'), body: z.strictObject({ reason: note, publicNote: note }) }),
  z.object({ action: z.literal('dismiss'), body: z.strictObject({ reason: note }) }),
  z.object({ action: z.literal('investigate'), body: z.strictObject({ publicNote: note }) }),
  z.object({ action: z.literal('notes'), body: z.strictObject({
    message: note, visibility: z.enum(['INTERNAL','CUSTOMER_PUBLIC'])
  }) }),
  z.object({ action: z.literal('resolve'), body: z.strictObject({ resolutionNote: note }) })
])

function conflict(): never {
  throw new HttpError(409, 'INVALID_TRANSITION', 'Incident changed or action already recorded. Refresh to check its history.')
}

export function changeIncident(db: PrismaClient, user: Viewer, incidentId: string, action: string,
  body: unknown, requestId: string, retryKey?: string) {
  const input = command.parse({ action, body })
  const key = z.uuid().optional().parse(retryKey)
  const { organizationId, id: actorId } = user
  const where = { organizationId, id: incidentId }
  const linked = { organizationId, incidentId }
  return db.$transaction(async tx => {
    // Use the same lock order as correlation, then reread after any competing transition.
    const group = await tx.incident.findFirst({ where, select: { serviceId: true, areaId: true, category: true } })
    if (!group) throw missing()
    await lockGroups(tx, { ...group, organizationId }, null)
    const [row] = await tx.$queryRaw<Pick<Incident,'status'>[]>`
      SELECT status FROM incidents WHERE "organizationId" = ${organizationId}::uuid AND id = ${incidentId}::uuid FOR UPDATE`
    if (!row) throw missing()
    if (input.action === 'confirm' || input.action === 'dismiss') {
      if (row.status !== 'CANDIDATE') conflict()
    } else if (row.status !== 'CONFIRMED' && (row.status !== 'INVESTIGATING' || input.action === 'investigate')) conflict()
    if (input.action === 'notes' && key && await tx.timelineEvent.findFirst({
      where: { ...linked, actorId, metadata: { path: ['key'], equals: key } }, select: { id: true }
    })) conflict()

    const [{ now }] = await tx.$queryRaw<[{ now: Date }]>`SELECT clock_timestamp() AS now`
    const event = (eventType: string, message: string, visibility: Visibility) => tx.timelineEvent.create({
      data: { ...linked, actorId, eventType, message, visibility, createdAt: now,
        metadata: input.action === 'notes' && key ? { key } : {} }, select: { id: true }
    })
    const audit = (name: string, recipients = 0, moved = 0) => tx.auditEvent.create({ data: {
      organizationId, actorId, requestId, action: name, targetType: 'incident', targetId: incidentId,
      metadata: { recipients, moved }, createdAt: now
    } })
    if (input.action === 'dismiss') {
      const dismissalReason = input.body.reason
      await tx.incident.update({ where, data: { status: 'DISMISSED', managerId: actorId, dismissalReason } })
      await tx.$executeRaw`UPDATE tickets SET "incidentId" = NULL,
        "groupingSuppressedUntil" = "createdAt" + interval '30 minutes', "updatedAt" = clock_timestamp()
        WHERE "organizationId" = ${organizationId}::uuid AND "incidentId" = ${incidentId}::uuid`
      await event('DISMISSED', dismissalReason, 'INTERNAL')
      await audit('INCIDENT_DISMISSED')
      return { id: incidentId, status: 'DISMISSED' }
    }
    if (input.action === 'notes' && input.body.visibility === 'INTERNAL') {
      await event('INTERNAL_NOTE', input.body.message, 'INTERNAL')
      await audit('INCIDENT_INTERNAL_NOTE')
      return { id: incidentId, status: row.status }
    }

    const confirming = input.action === 'confirm'
    const resolving = input.action === 'resolve'
    const status: IncidentStatus = confirming ? 'CONFIRMED' : resolving ? 'RESOLVED'
      : input.action === 'investigate' ? 'INVESTIGATING' : row.status
    const publicNote = input.action === 'notes' ? input.body.message
      : input.action === 'resolve' ? input.body.resolutionNote : input.body.publicNote
    await tx.incident.update({ where, data: { status, publicNote,
      ...(confirming && { confirmedAt: now, managerId: actorId }),
      ...(resolving && { resolvedAt: now, resolutionNote: publicNote })
    } })
    if (input.action === 'confirm') {
      await event('CONFIRMATION_REASON', input.body.reason, 'INTERNAL')
      const members = await tx.membership.findMany({ where: {
        organizationId, serviceId: group.serviceId, areaId: group.areaId, active: true,
        customer: { active: true, role: 'CUSTOMER' }
      }, select: { id: true, customerId: true } })
      await tx.incidentImpact.createMany({ data: members.map(m => ({
        ...linked, membershipId: m.id, customerId: m.customerId, createdAt: now
      })) })
    }
    const eventType = input.action === 'notes' ? 'UPDATE' : status
    const published = await event(eventType, publicNote, 'CUSTOMER_PUBLIC')
    const snapshot = await tx.incidentImpact.findMany({ where: linked, select: { customerId: true } })
    const recipients = new Set(snapshot.map(m => m.customerId))
    // Lock linked tickets before deciding which recovery requests are still eligible.
    const tickets = await tx.$queryRaw<{ id: string, customerId: string, status: string, active: boolean }[]>`
      SELECT t.id, t."customerId", t.status, u.active FROM tickets t
      JOIN users u ON u.id = t."customerId" AND u."organizationId" = t."organizationId"
      WHERE t."organizationId" = ${organizationId}::uuid AND t."incidentId" = ${incidentId}::uuid
      ORDER BY t.id FOR UPDATE OF t`
    if (!confirming) for (const t of tickets) if (t.active) recipients.add(t.customerId)
    await tx.ticket.updateMany({ where: { ...linked, firstResponseAt: null }, data: { firstResponseAt: now } })
    const affected = resolving ? tickets.filter(t => ['OPEN','IN_PROGRESS','REOPENED'].includes(t.status)) : tickets
    if (resolving) await tx.ticket.updateMany({
      where: { ...linked, id: { in: affected.map(t => t.id) } }, data: { status: 'WAITING_CUSTOMER' }
    })
    await tx.timelineEvent.createMany({ data: affected.map(t => ({
      organizationId, ticketId: t.id, actorId, visibility: 'CUSTOMER_PUBLIC' as const, createdAt: now,
      eventType: resolving ? 'CONFIRMATION_REQUESTED' : 'SERVICE_UPDATE', message: publicNote, metadata: {}
    })) })
    const message = (confirming ? 'Potential service disruption. ' : resolving ? 'Service restoration reported. ' : '') + publicNote
    const suffix = input.action === 'notes' ? 'update:' + published.id : status.toLowerCase()
    const sent = await tx.notification.createMany({ skipDuplicates: true, data: [...recipients].map(recipientId => ({
      ...linked, recipientId, message, kind: 'INCIDENT_' + eventType, createdAt: now,
      dedupeKey: 'incident:' + incidentId + ':' + suffix
    })) })
    await audit('INCIDENT_' + eventType, sent.count, resolving ? affected.length : 0)
    return { id: incidentId, status }
  })
}
