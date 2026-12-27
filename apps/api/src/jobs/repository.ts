import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient, type Job } from '@prisma/client'
import type { Classification } from '../ai/report.js'
import { applyClassification } from '../modules/tickets/classification.js'

export type Claim = Pick<Job, 'id'|'organizationId'|'dedupeKey'|'attempts'|'maxAttempts'|'ticketId'> &
  { leaseToken: string }
type Tx = Prisma.TransactionClient
const released = { leaseUntil: null, leaseToken: null }
function revision(job: Pick<Job, 'dedupeKey'|'ticketId'>) {
  const n = Number(job.dedupeKey.split(':')[2])
  if (!job.ticketId || !Number.isSafeInteger(n) || n < 0 || job.dedupeKey !== 'classify:' + job.ticketId + ':' + n)
    return null
  return n
}

async function exhausted(tx: Tx, job: Job, requireLiveLease = false) {
  const { organizationId, id, ticketId } = job
  const expected = revision(job)
  let obsolete = false
  if (ticketId && expected !== null) {
    const result = await tx.ticket.updateMany({
      where: { organizationId, id: ticketId, classificationRevision: expected, classificationState: 'PENDING', incidentId: null },
      data: { classificationState: 'REVIEW_REQUIRED', needsReview: true }
    })
    obsolete = !result.count
  }
  if (requireLiveLease) {
    // A competing manual review may have blocked the ticket update past expiry.
    const [owned] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM jobs WHERE id = ${id}::uuid AND "organizationId" = ${organizationId}::uuid
        AND status = 'RUNNING' AND "leaseToken" = ${job.leaseToken}::uuid AND "leaseUntil" > clock_timestamp()`
    if (!owned) throw new LostLease()
  }
  await tx.job.update({ where: { id, organizationId }, data: {
    ...released, status: obsolete ? 'DONE' : 'FAILED', lastError: obsolete ? null : 'PROCESSING_EXHAUSTED'
  } })
}

// A short transaction owns the row between SKIP LOCKED and the lease update.
// The optional tenant filter isolates concurrent integration fixtures.
export function claim(db: PrismaClient, leaseMs: number, organizationId?: string) {
  return db.$transaction(async tx => {
    const [job] = await tx.$queryRaw<Job[]>`
      SELECT * FROM jobs WHERE kind = 'CLASSIFY_TICKET'
      ${organizationId ? Prisma.sql`AND "organizationId" = ${organizationId}::uuid` : Prisma.empty}
      AND ((status = 'PENDING' AND "availableAt" <= statement_timestamp())
        OR (status = 'RUNNING' AND "leaseUntil" <= statement_timestamp()))
      ORDER BY "availableAt", "createdAt", id LIMIT 1 FOR UPDATE SKIP LOCKED`
    if (!job) return null
    if (job.attempts >= job.maxAttempts || revision(job) === null) {
      await exhausted(tx, job)
      return null
    }
    const leaseToken = randomUUID()
    const [claimed] = await tx.$queryRaw<Claim[]>`
      UPDATE jobs SET status = 'RUNNING', attempts = attempts + 1,
        "leaseToken" = ${leaseToken}::uuid, "leaseUntil" = clock_timestamp() + ${leaseMs} * interval '1 millisecond',
        "updatedAt" = clock_timestamp()
      WHERE id = ${job.id}::uuid AND "organizationId" = ${job.organizationId}::uuid
      RETURNING id, "organizationId", "ticketId", "dedupeKey", attempts, "maxAttempts", "leaseToken"`
    return claimed!
  })
}

async function locked(tx: Tx, job: Claim) {
  const [current] = await tx.$queryRaw<Job[]>`
    SELECT * FROM jobs WHERE id = ${job.id}::uuid AND "organizationId" = ${job.organizationId}::uuid
    AND "leaseToken" = ${job.leaseToken}::uuid AND status = 'RUNNING'
    AND "leaseUntil" > clock_timestamp() FOR UPDATE`
  return current
}
class LostLease extends Error {}

export async function finish(db: PrismaClient, job: Claim, result: Classification | null) {
  try {
    return await db.$transaction(async tx => {
      const current = await locked(tx, job)
      if (!current) return false
      const expected = revision(current)
      if (result && current.ticketId && expected !== null)
        await applyClassification(tx, current.organizationId, current.ticketId, result, expected)
      // Waiting for a grouping lock can consume the remaining lease. Roll back all effects if so.
      const changed = await tx.$executeRaw`
        UPDATE jobs SET status = 'DONE', "leaseToken" = NULL, "leaseUntil" = NULL,
          "lastError" = NULL, "updatedAt" = clock_timestamp()
        WHERE id = ${current.id}::uuid AND "organizationId" = ${current.organizationId}::uuid
          AND status = 'RUNNING' AND "leaseToken" = ${job.leaseToken}::uuid AND "leaseUntil" > clock_timestamp()`
      if (!changed) throw new LostLease()
      return true
    })
  } catch (error) {
    if (error instanceof LostLease) return false
    throw error
  }
}

export async function fail(db: PrismaClient, job: Claim) {
  await db.$transaction(async tx => {
    const current = await locked(tx, job)
    if (!current) return
    if (current.attempts >= current.maxAttempts) return exhausted(tx, current, true)
    const seconds = current.attempts === 1 ? 5 : 15
    await tx.$executeRaw`
      UPDATE jobs SET status = 'PENDING', "leaseToken" = NULL, "leaseUntil" = NULL,
        "lastError" = 'PROCESSING_ERROR', "updatedAt" = clock_timestamp(),
        "availableAt" = clock_timestamp() + ${seconds} * interval '1 second'
      WHERE id = ${current.id}::uuid AND "organizationId" = ${current.organizationId}::uuid
        AND "leaseToken" = ${job.leaseToken}::uuid AND "leaseUntil" > clock_timestamp()`
  })
}

export async function pendingInput(db: PrismaClient, job: Claim) {
  const expected = revision(job)
  if (expected === null || !job.ticketId) return null
  return db.ticket.findFirst({
    where: { organizationId: job.organizationId, id: job.ticketId, classificationRevision: expected,
      classificationState: 'PENDING', incidentId: null },
    select: { subject: true, description: true, customer: { select: { displayName: true } } }
  })
}
