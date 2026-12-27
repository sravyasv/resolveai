import { createHash, randomBytes } from 'node:crypto'
import { compare, hash } from 'bcryptjs'
import type { PrismaClient, Prisma } from '@prisma/client'
import { z } from 'zod'
import { HttpError, missing } from '../../middleware/http.js'
import { identity } from './session.js'

export const label = z.string().trim().min(1).max(100)
export const slug = z.string().trim().toLowerCase().max(63).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
const email = z.string().trim().toLowerCase().max(254).pipe(z.email())
const password = z.string().max(72).refine(v => [...v].length >= 12 && Buffer.byteLength(v) <= 72)
const credentials = { email, password }
const displayName = label
const digest = (token: string) => createHash('sha256').update(token).digest('hex')
const invalidInvite = () => new HttpError(409, 'INVALID_INVITE', 'Invitation expired or already used.')
const inviteSchema = z.strictObject({ email, role: z.enum(['AGENT','MANAGER']) })
const invitation = z.strictObject({ token: z.string().regex(/^[a-f0-9]{64}$/), displayName, password })
const signup = z.strictObject({ ...credentials, displayName, slug, name: label })
const customer = z.strictObject({ ...credentials, displayName, serviceId: z.uuid(), areaId: z.uuid() })
const login = z.strictObject({ email, slug, password: z.string().min(1).max(72).refine(v => Buffer.byteLength(v) <= 72) })
const cost = 12

export function audit(tx: Prisma.TransactionClient, organizationId: string, actorId: string,
  requestId: string, action: string, targetType: string, targetId: string) {
  return tx.auditEvent.create({ data: { organizationId, actorId, requestId, action, targetType, targetId, metadata: {} } })
}

export function authService(db: PrismaClient) {
  async function register(body: unknown, requestId: string) {
    const input = signup.parse(body)
    const passwordHash = await hash(input.password, cost)
    return db.$transaction(async tx => {
      const { id: organizationId } = await tx.organization.create({ data: { name: input.name, slug: input.slug } })
      const admin = await tx.user.create({ data: {
        organizationId, emailNormalized: input.email, displayName: input.displayName, passwordHash, role: 'ADMIN'
      }, select: identity })
      await audit(tx, organizationId, admin.id, requestId, 'ORGANIZATION_CREATED', 'organization', organizationId)
      return admin
    })
  }

  async function registerCustomer(path: unknown, body: unknown) {
    const input = customer.parse(body)
    const org = await db.organization.findUnique({ where: { slug: slug.parse(path) }, select: { id: true } })
    if (!org) throw missing()
    const organizationId = org.id
    const { serviceId, areaId } = input
    const passwordHash = await hash(input.password, cost)
    return db.$transaction(async tx => {
      // Hold the active rows until both the account and its membership are committed.
      const options = await tx.$queryRaw<{ id: string }[]>`
        SELECT s.id FROM services s JOIN areas a ON a."organizationId" = s."organizationId"
        WHERE s."organizationId" = ${organizationId}::uuid AND s.id = ${serviceId}::uuid
          AND a.id = ${areaId}::uuid AND s.active AND a.active FOR SHARE OF s, a`
      if (!options.length) throw missing()
      const account = await tx.user.create({ data: {
        organizationId, emailNormalized: input.email, displayName: input.displayName, passwordHash, role: 'CUSTOMER'
      }, select: identity })
      await tx.membership.create({ data: { organizationId, customerId: account.id, serviceId, areaId } })
      return account
    })
  }

  async function signIn(body: unknown) {
    const input = login.parse(body)
    const user = await db.user.findFirst({
      where: { organization: { slug: input.slug }, emailNormalized: input.email },
      select: { id: true, organizationId: true, passwordHash: true, active: true }
    })
    // Unknown addresses still incur one bcrypt operation.
    if (!user) await hash(input.password, cost)
    const valid = user && await compare(input.password, user.passwordHash)
    if (!valid || !user?.active) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Check your workspace, email and password.')
    return db.user.update({
      where: { id: user.id, organizationId: user.organizationId, active: true },
      data: { lastLoginAt: new Date() }, select: identity
    })
  }

  async function invite(organizationId: string, actorId: string, body: unknown, requestId: string) {
    const input = inviteSchema.parse(body)
    const token = randomBytes(32).toString('hex')
    const expiresAt = new Date(Date.now() + 86400000)
    await db.$transaction(async tx => {
      const where = { organizationId, emailNormalized: input.email }
      if (await tx.user.findFirst({ where, select: { id: true } }))
        throw new HttpError(409, 'ALREADY_REGISTERED', 'This email already belongs to the workspace.')
      const record = await tx.staffInvite.create({ data: {
        ...where, createdById: actorId, role: input.role, expiresAt, tokenHash: digest(token)
      } })
      await audit(tx, organizationId, actorId, requestId, 'STAFF_INVITED', 'staffInvite', record.id)
    })
    return { token, expiresAt }
  }

  async function accept(body: unknown, requestId: string) {
    const input = invitation.parse(body)
    const tokenHash = digest(input.token)
    const passwordHash = await hash(input.password, cost)
    return db.$transaction(async tx => {
      const record = await tx.staffInvite.findUnique({ where: { tokenHash } })
      if (!record || !['MANAGER','AGENT'].includes(record.role)) throw invalidInvite()
      const { organizationId, emailNormalized, role, id } = record
      const now = new Date()
      const result = await tx.staffInvite.updateMany({
        where: { organizationId, id, tokenHash, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now }
      })
      if (!result.count) throw invalidInvite()
      const user = await tx.user.create({ data: {
        organizationId, role, emailNormalized, passwordHash, displayName: input.displayName
      }, select: identity })
      await audit(tx, organizationId, user.id, requestId, 'INVITE_ACCEPTED', 'staffInvite', id)
      return user
    })
  }
  return { register, registerCustomer, signIn, invite, accept }
}
