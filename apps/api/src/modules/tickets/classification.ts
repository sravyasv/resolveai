import { Category, Urgency, type Prisma, type PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { HttpError, missing } from '../../middleware/http.js'
import { promptVersion, schemaVersion, type Classification } from '../../ai/report.js'
import { lockGroups, correlate } from '../incidents/correlation.js'
import { detail, text, type Viewer } from './queries.js'

const review = z.strictObject({ category: z.enum(Category), urgency: z.enum(Urgency), summary: text(1, 240), reason: text(1) })
type Manual = z.infer<typeof review> & { source: 'MANUAL', actorId: string, requestId: string }

export async function applyClassification(tx: Prisma.TransactionClient, organizationId: string, id: string,
  result: Classification | Manual, revision?: number) {
  const ticket = await tx.ticket.findFirst({
    where: { organizationId, id },
    select: { serviceId: true, areaId: true, category: true, classificationRevision: true, incidentId: true }
  })
  if (!ticket) throw missing()
  const manual = result.source === 'MANUAL' ? result : null
  const { category, urgency, summary } = result
  const key = { organizationId, serviceId: ticket.serviceId, areaId: ticket.areaId, category }
  await lockGroups(tx, key, ticket.category)
  const [{ now }] = await tx.$queryRaw<[{now: Date}]>`SELECT clock_timestamp() AS now`
  const needsReview = result.source !== 'MANUAL' && result.needsReview
  const changed = await tx.ticket.updateMany({
    where: {
      id, organizationId, incidentId: null, classificationRevision: revision ?? ticket.classificationRevision,
      ...(!manual && { classificationState: 'PENDING' as const })
    },
    data: {
      category, urgency, summary, needsReview, classifiedAt: now, classificationSource: result.source,
      classificationState: needsReview ? 'REVIEW_REQUIRED' : 'CLASSIFIED',
      evidence: result.source === 'MANUAL' ? [] : result.evidence,
      ...(manual && { classificationRevision: { increment: 1 } })
    }
  })
  if (!changed.count) {
    if (manual) throw new HttpError(409, 'CLASSIFICATION_LOCKED', 'Classification changed or is linked to an incident.')
    return false
  }
  const actorId = manual?.actorId ?? null
  const requestId = manual?.requestId ?? null
  if (manual) await tx.timelineEvent.create({ data: {
    organizationId, actorId, ticketId: id, visibility: 'INTERNAL', eventType: 'CLASSIFICATION_REVIEWED',
    message: manual.reason, metadata: {}, createdAt: now
  } })
  await tx.auditEvent.create({ data: {
    organizationId, actorId, requestId, targetId: id, targetType: 'ticket',
    action: manual ? 'CLASSIFICATION_REVIEWED' : 'TICKET_CLASSIFIED',
    metadata: { source: result.source, category, urgency, needsReview,
      revision: ticket.classificationRevision + (manual ? 1 : 0), ...(!manual && { promptVersion, schemaVersion }) }
  } })
  if (!needsReview) await correlate(tx, key, id, now, actorId, requestId)
  return true
}

export function reviewTicket(db: PrismaClient, user: Viewer, id: string, body: unknown, requestId: string) {
  const input = review.parse(body)
  return db.$transaction(async tx => {
    await applyClassification(tx, user.organizationId, id, { ...input, source: 'MANUAL', actorId: user.id, requestId })
    return detail(tx, user, id)
  })
}
