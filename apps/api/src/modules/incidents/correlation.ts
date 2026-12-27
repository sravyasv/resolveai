import type { Category, Prisma } from '@prisma/client'

type Key = { organizationId: string, serviceId: string, areaId: string, category: Category }
const eligible = new Set<Category>(['CONNECTIVITY','PERFORMANCE','DELIVERY','SERVICE_UNAVAILABLE','FACILITY'])
const threshold = 3
const version = 'v1'

// Acquire before writing a classification. A category change locks both keys in a stable order.
export async function lockGroups(tx: Prisma.TransactionClient, key: Key, previous: Category | null) {
  const { organizationId, serviceId, areaId, category } = key
  for (const value of [...new Set([category, previous])].sort()) {
    if (!value || !eligible.has(value)) continue
    const resource = [organizationId, serviceId, areaId, value].join(':')
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${resource}, 0))::text`
  }
}

export async function correlate(tx: Prisma.TransactionClient, key: Key, triggerId: string, now: Date,
  actorId: string | null, requestId: string | null) {
  const { organizationId, category } = key
  if (!eligible.has(category)) return
  const start = new Date(now.getTime() - 30 * 60_000)
  const where: Prisma.TicketWhereInput = {
    ...key, incidentId: null, classificationState: 'CLASSIFIED', needsReview: false,
    createdAt: { gte: start, lte: now },
    OR: [{ groupingSuppressedUntil: null }, { groupingSuppressedUntil: { lt: now } }]
  }
  const reports = await tx.ticket.findMany({
    where, select: { id: true, customerId: true, createdAt: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
  })
  if (!reports.some(r => r.id === triggerId)) return
  const distinct = new Set(reports.map(r => r.customerId)).size
  const active = await tx.incident.findFirst({
    where: { ...key, status: { in: ['CANDIDATE','CONFIRMED','INVESTIGATING'] } },
    select: { id: true, status: true, firstReportAt: true, lastReportAt: true, publicNote: true }
  })
  if (!active && distinct < threshold) return

  const reportIds = reports.map(r => r.id)
  const firstReportAt = reports[0]!.createdAt
  const lastReportAt = reports[reports.length - 1]!.createdAt
  const evidence = {
    ruleVersion: version, category, threshold, reportIds, distinctCustomers: distinct,
    windowStart: start.toISOString(), windowEnd: now.toISOString()
  }
  const incident = active ?? await tx.incident.create({
    data: { ...key, title: 'Related ' + category.toLowerCase().replaceAll('_',' ') + ' reports',
      firstReportAt, lastReportAt, correlationRuleVersion: version, evidence, status: 'CANDIDATE' }
  })
  const incidentId = incident.id
  await tx.timelineEvent.create({ data: {
    organizationId, incidentId, actorId, visibility: 'INTERNAL', createdAt: now, metadata: {},
    eventType: active ? 'REPORTS_LINKED' : 'CANDIDATE_CREATED',
    message: active ? reports.length + ' additional report(s) linked.' :
      distinct + ' distinct customers reported matching symptoms in 30 minutes.'
  } })
  if (active) {
    // Keep the original threshold evidence. Subsequent matches get their own audit evidence.
    await tx.incident.update({
      where: { id: incidentId, organizationId, status: active.status },
      data: {
        firstReportAt: firstReportAt < active.firstReportAt ? firstReportAt : active.firstReportAt,
        lastReportAt: lastReportAt > active.lastReportAt ? lastReportAt : active.lastReportAt
      }
    })
  }
  const linked = await tx.ticket.updateMany({ where: { ...where, id: { in: reportIds } }, data: { incidentId } })
  if (linked.count !== reports.length) throw new Error('Concurrent grouping change')
  await tx.auditEvent.create({ data: {
    organizationId, actorId, requestId, targetType: 'incident', targetId: incidentId,
    action: active ? 'REPORTS_LINKED' : 'CANDIDATE_CREATED', metadata: evidence
  } })
  if (incident.status === 'CONFIRMED' || incident.status === 'INVESTIGATING') {
    // Only late reporters on an already public incident receive this update.
    const message = incident.publicNote ?? 'A potential service disruption is being investigated.'
    await tx.timelineEvent.createMany({ data: reports.map(r => ({
      organizationId, ticketId: r.id, visibility: 'CUSTOMER_PUBLIC' as const,
      eventType: 'SERVICE_UPDATE', message, metadata: {}
    })) })
    await tx.notification.createMany({
      data: [...new Set(reports.map(r => r.customerId))].map(recipientId => ({
        organizationId, recipientId, incidentId, message, kind: 'INCIDENT_CONFIRMED',
        dedupeKey: 'incident:' + incidentId + ':confirmed'
      })), skipDuplicates: true
    })
  }
}
