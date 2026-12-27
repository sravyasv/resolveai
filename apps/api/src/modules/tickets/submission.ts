import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { HttpError, missing } from '../../middleware/http.js'
import { summary, text, type Viewer } from './queries.js'

const report = z.strictObject({
  membershipId: z.uuid().toLowerCase(), subject: text(5, 120), description: text(10)
})

export function prepare(user: Viewer, header: unknown, body: unknown) {
  const key = z.string().regex(/^[\x21-\x2b\x2d-\x7e]{1,100}$/).parse(header)
  const input = report.parse(body)
  // Fixed field order makes equivalent JSON requests share a fingerprint.
  const payloadHash = createHash('sha256').update(JSON.stringify([
    input.membershipId, input.subject, input.description
  ])).digest('hex')
  const identity = { organizationId: user.organizationId, actorId: user.id, endpoint: 'POST /tickets', key }
  return { input, identity, payloadHash }
}
type Submission = ReturnType<typeof prepare>

export async function replay(db: PrismaClient, { identity, payloadHash }: Submission) {
  const existing = await db.idempotencyRequest.findUnique({
    where: { organizationId_actorId_endpoint_key: identity },
    select: { payloadHash: true, resultTicket: { select: summary } }
  })
  if (existing && existing.payloadHash !== payloadHash)
    throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', 'This submission key was already used for another report.')
  return existing?.resultTicket
}

export async function submit(db: PrismaClient, submission: Submission) {
  const { input, identity, payloadHash } = submission
  const { organizationId, actorId: customerId } = identity
  try {
    const ticket = await db.$transaction(async tx => {
      const [membership] = await tx.$queryRaw<{ serviceId: string, areaId: string }[]>`
        SELECT m."serviceId", m."areaId" FROM memberships m
        JOIN services s ON s.id = m."serviceId" AND s."organizationId" = m."organizationId"
        JOIN areas a ON a.id = m."areaId" AND a."organizationId" = m."organizationId"
        WHERE m.id = ${input.membershipId}::uuid AND m."customerId" = ${customerId}::uuid
          AND m."organizationId" = ${organizationId}::uuid AND m.active AND s.active AND a.active
        FOR SHARE OF m, s, a`
      if (!membership) throw missing()
      const created = await tx.ticket.create({
        data: { ...input, ...membership, organizationId, customerId, status: 'OPEN', classificationState: 'PENDING' },
        select: summary
      })
      await tx.idempotencyRequest.create({ data: { ...identity, payloadHash, resultTicketId: created.id } })
      await tx.job.create({ data: {
        organizationId, ticketId: created.id, kind: 'CLASSIFY_TICKET', dedupeKey: 'classify:' + created.id + ':0'
      } })
      await tx.timelineEvent.create({ data: {
        organizationId, ticketId: created.id, actorId: customerId, visibility: 'CUSTOMER_PUBLIC',
        eventType: 'SUBMITTED', message: 'Your complaint was received.', metadata: {}
      } })
      return created
    })
    return { status: 201, ticket }
  } catch (error) {
    // A simultaneous winner may have committed after the preflight read.
    // Reload outside the rolled-back transaction, only for the same actor and key.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const ticket = await replay(db, submission)
      if (ticket) return { status: 200, ticket }
    }
    throw error
  }
}
