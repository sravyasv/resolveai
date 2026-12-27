import type { PrismaClient } from '@prisma/client'
import type { Viewer } from '../tickets/queries.js'

export function overview(db: PrismaClient, user: Viewer, days: number) {
  const { organizationId } = user
  return db.$transaction(async tx => {
    const where = { organizationId, ...(user.role === 'AGENT' && { assignedToId: user.id }) }
    const groups = await tx.ticket.groupBy({ by: ['status'], where, _count: true })
    const status = Object.fromEntries(groups.map(g => [g.status, g._count]))
    if (user.role === 'AGENT') return { status }
    const classes = await tx.ticket.groupBy({ by: ['classificationState'], where, _count: true })
    const states = await tx.incident.groupBy({ by: ['status'], where: { organizationId }, _count: true })
    const now = new Date()
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - days + 1))
    const period = { gte: start, lte: now }
    const events = (eventType: string) => tx.timelineEvent.count({
      where: { organizationId, eventType, ticketId: { not: null }, createdAt: period }
    })
    const [metrics] = await tx.$queryRaw<{ potential: number, responseSeconds: number | null, responses: number }[]>`
      SELECT (SELECT count(DISTINCT "customerId")::int FROM incident_impacts
        WHERE "organizationId" = ${organizationId}::uuid AND "createdAt" BETWEEN ${start} AND ${now}) AS potential,
        avg(extract(epoch FROM ("firstResponseAt" - "createdAt")))::float8 AS "responseSeconds",
        count("firstResponseAt")::int AS responses
      FROM tickets WHERE "organizationId" = ${organizationId}::uuid AND "firstResponseAt" BETWEEN ${start} AND ${now}`
    const daily = await tx.$queryRaw<{ day: string, tickets: number, incidents: number }[]>`
      WITH counts AS (
        SELECT ("createdAt" AT TIME ZONE 'UTC')::date AS day, count(*) AS tickets, 0 AS incidents
        FROM tickets WHERE "organizationId" = ${organizationId}::uuid AND "createdAt" BETWEEN ${start} AND ${now} GROUP BY 1
        UNION ALL
        SELECT ("createdAt" AT TIME ZONE 'UTC')::date, 0, count(*)
        FROM incidents WHERE "organizationId" = ${organizationId}::uuid AND "createdAt" BETWEEN ${start} AND ${now} GROUP BY 1
      )
      SELECT to_char(d, 'YYYY-MM-DD') AS day, coalesce(sum(tickets),0)::int AS tickets,
        coalesce(sum(incidents),0)::int AS incidents
      FROM generate_series(${start}::timestamptz AT TIME ZONE 'UTC', ${now}::timestamptz AT TIME ZONE 'UTC', interval '1 day') d
      LEFT JOIN counts ON day = d GROUP BY d ORDER BY d`
    return { status, classifications: Object.fromEntries(classes.map(g => [g.classificationState, g._count])),
      incidents: Object.fromEntries(states.map(g => [g.status, g._count])), daily, ...metrics,
      resolved: await tx.incident.count({ where: { organizationId, resolvedAt: period } }),
      recoveries: await events('RECOVERY_CONFIRMED'), reopens: await events('REOPENED') }
  }, { isolationLevel: 'RepeatableRead' })
}
