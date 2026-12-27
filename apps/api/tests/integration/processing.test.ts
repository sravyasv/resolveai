import { randomBytes, randomUUID } from 'node:crypto'
import { hash } from 'bcryptjs'
import request from 'supertest'
import { afterAll, expect, it } from 'vitest'
import { classifier } from '../../src/ai/classifier.js'
import { rules } from '../../src/ai/report.js'
import { createApp } from '../../src/app.js'
import { localDatabase, processing } from '../../src/config/env.js'
import { database, probe } from '../../src/db/client.js'
import { claim, fail, finish } from '../../src/jobs/repository.js'
import { processOneJob } from '../../src/jobs/processor.js'
import { prepare, submit } from '../../src/modules/tickets/submission.js'

const db = database(localDatabase(process.env.TEST_DATABASE_URL, 'resolveai_test'))
const organizations: string[] = []
const offline = classifier(processing.parse({}))
const past = new Date(0)
const config = { APP_ORIGIN: 'https://test.example', JWT_SECRET: randomBytes(32).toString('hex'),
  JWT_ISSUER: 'test', JWT_AUDIENCE: 'browser' }
const password = randomUUID()

async function fixture() {
  const slug = randomUUID()
  const { id: organizationId } = await db.organization.create({ data: { slug, name: 'Fixture' } })
  organizations.push(organizationId)
  const { id: serviceId } = await db.service.create({ data: { organizationId, name: 'Internet' } })
  const { id: areaId } = await db.area.create({ data: { organizationId, code: 'N', name: 'North' } })
  const passwordHash = await hash(password, 4)
  const app = createApp(probe(db), true, 120, { db, config })
  const person = (role: 'MANAGER'|'AGENT'|'CUSTOMER'|'ADMIN') => db.user.create({ data: {
    organizationId, displayName: 'Fixture', emailNormalized: randomUUID() + '@test.example', passwordHash, role
  } })
  async function login(user: Awaited<ReturnType<typeof person>>) {
    const response = await request(app).post('/api/v1/auth/login').set('Origin', config.APP_ORIGIN)
      .send({ slug, email: user.emailNormalized, password }).expect(200)
    const cookie = response.headers['set-cookie']![0]!.split(';')[0]!
    return {
      review: (id: string, body: object = verified) => request(app)
        .post('/api/v1/tickets/' + id + '/review-classification').set('Origin', config.APP_ORIGIN).set('Cookie', cookie).send(body),
      read: (id: string) => request(app).get('/api/v1/me/tickets/' + id).set('Cookie', cookie)
    }
  }
  async function member(overrides: { serviceId?: string, areaId?: string } = {}) {
    const user = await person('CUSTOMER')
    const { id: membershipId } = await db.membership.create({ data: {
      organizationId, serviceId, areaId, customerId: user.id, ...overrides
    } })
    return { user, membershipId }
  }
  async function report(subject = 'No internet', customer?: Awaited<ReturnType<typeof member>>) {
    const { user, membershipId } = customer ?? await member()
    return (await submit(db, prepare(user, randomUUID(), {
      membershipId, subject, description: 'Since yesterday morning.'
    }))).ticket.id
  }
  const work = () => processOneJob(db, offline, 60000, organizationId)
  return { organizationId, report, member, login, person, work }
}
const verified = { category: 'CONNECTIVITY', urgency: 'HIGH', summary: 'Disconnected', reason: 'Checked with reporter' }
afterAll(async () => {
  const where = { organizationId: { in: organizations } }
  await db.$transaction([
    db.notification.deleteMany({ where }), db.auditEvent.deleteMany({ where }), db.timelineEvent.deleteMany({ where }),
    db.job.deleteMany({ where }), db.idempotencyRequest.deleteMany({ where }), db.ticket.deleteMany({ where }),
    db.incident.deleteMany({ where }), db.membership.deleteMany({ where }), db.user.deleteMany({ where }),
    db.area.deleteMany({ where }), db.service.deleteMany({ where }), db.organization.deleteMany({ where: { id: where.organizationId } })
  ])
  await db.$disconnect()
})

it('C01/C03 serializes concurrent threshold crossings and subsequent reports without public confirmation', async () => {
  const { organizationId, report, work } = await fixture()
  const where = { organizationId }
  await Promise.all(Array.from({ length: 4 }, () => report()))
  await Promise.all(Array.from({ length: 4 }, work))
  const incidents = await db.incident.findMany({ where })
  expect(incidents).toMatchObject([{ status: 'CANDIDATE', evidence: { distinctCustomers: 3, threshold: 3, ruleVersion: 'v1' } }])
  expect(incidents[0]!.evidence).toHaveProperty('reportIds.length', 3)
  expect(await db.ticket.count({ where: { ...where, incidentId: incidents[0]!.id, classificationSource: 'RULES' } })).toBe(4)
  expect(await db.job.count({ where: { ...where, status: 'DONE' } })).toBe(4)
  expect(await db.notification.count({ where })).toBe(0)
  expect(await db.auditEvent.count({ where: { ...where, action: 'CANDIDATE_CREATED' } })).toBe(1)
})

it('C02 excludes repeat customers, other scopes, stale/future, suppressed, ambiguous and ineligible reports', async () => {
  const { organizationId, report, member, work } = await fixture()
  const other = await fixture()
  await other.report()
  await other.work()
  const same = await member()
  for (let n = 0; n < 3; n++) {
    await report('No internet', same)
    await report('Billing error')
    await report('Strange behaviour')
    await report('Billing and no internet')
  }
  const service = await db.service.create({ data: { organizationId, name: 'Phone' } })
  const area = await db.area.create({ data: { organizationId, name: 'South', code: 'S' } })
  await report(undefined, await member({ serviceId: service.id }))
  await report(undefined, await member({ areaId: area.id }))
  await report('Very slow')
  for (const offset of [-31, 5]) await db.ticket.update({ where: { id: await report() },
    data: { createdAt: new Date(Date.now() + offset * 60000) } })
  await db.ticket.update({ where: { id: await report() }, data: { groupingSuppressedUntil: new Date(Date.now() + 60000) } })
  await report()
  for (let n = 0; n < 19; n++) expect(await work()).toBe(true)
  await report()
  expect(await db.ticket.count({ where: { organizationId, classificationState: 'REVIEW_REQUIRED' } })).toBe(6)
  expect(await db.incident.count({ where: { organizationId: { in: [organizationId, other.organizationId] } } })).toBe(0)
}, 15000)

it('persists validated provider output and completes a failed provider attempt with rules in one claim', async () => {
  const { organizationId, report } = await fixture()
  const config = processing.parse({ AI_ENABLED: 'true', GEMINI_API_KEY: randomUUID(), GEMINI_MODEL: 'mock' })
  const value = { category: 'CONNECTIVITY', urgency: 'MEDIUM', summary: 'Connection lost',
    evidence: ['No internet'], needsReview: false }
  for (const valid of [true, false]) {
    const id = await report()
    const classify = classifier(config, async () => Response.json({ candidates: [{ content: { parts: [{
      text: JSON.stringify(valid ? value : { ...value, evidence: ['invented quote'] })
    }] } }] }))
    await processOneJob(db, classify, 60000, organizationId)
    const ticket = await db.ticket.findUniqueOrThrow({ where: { id } })
    expect(ticket).toMatchObject({ classificationState: 'CLASSIFIED', evidence: value.evidence,
      classificationSource: valid ? 'GEMINI' : 'RULES', status: 'OPEN' })
    if (valid) expect(ticket).toMatchObject(value)
    expect(await db.job.findFirst({ where: { organizationId, ticketId: id } })).toMatchObject({ attempts: 1, status: 'DONE' })
  }
})

it('C04 respects original suppression deadlines after unlinking and allows only fresh evidence to regroup', async () => {
  const { organizationId, report, work, login, person } = await fixture()
  const where = { organizationId }
  for (let n = 0; n < 3; n++) {
    await report()
    await work()
  }
  const first = await db.incident.findFirstOrThrow({ where })
  const old = await db.ticket.findMany({ where: { ...where, incidentId: first.id } })
  expect(old).toHaveLength(3)
  // Fixture for the state left by dismissal. No incident management endpoint is exercised.
  await db.$transaction([
    db.incident.update({ where: { ...where, id: first.id }, data: { status: 'DISMISSED', dismissalReason: 'Unrelated' } }),
    ...old.map(row => db.ticket.update({ where: { ...where, id: row.id }, data: {
      incidentId: null, groupingSuppressedUntil: new Date(row.createdAt.getTime() + 30 * 60000)
    } }))
  ])
  const manager = await login(await person('MANAGER'))
  for (const row of old) await manager.review(row.id).expect(200)
  for (let n = 1; n <= 3; n++) {
    await report()
    await work()
    expect(await db.incident.count({ where: { ...where, status: 'CANDIDATE' } })).toBe(n === 3 ? 1 : 0)
  }
  expect(await db.ticket.count({ where: { ...where, id: { in: old.map(r => r.id) }, incidentId: null } })).toBe(3)
})

it('fences expired and replaced tokens, including stale failures', async () => {
  const { organizationId, report } = await fixture()
  await report()
  const acquire = () => claim(db, 60000, organizationId)
  const winners = (await Promise.all([acquire(), acquire(), acquire()])).filter(Boolean)
  expect(winners).toHaveLength(1)
  const old = winners[0]!
  const where = { id: old.id }
  await db.job.update({ where, data: { leaseUntil: past } })
  expect(await finish(db, old, rules('No internet'))).toBe(false)
  const next = (await acquire())!
  expect(next.leaseToken).not.toBe(old.leaseToken)
  await fail(db, old)
  expect(await finish(db, old, rules('Very slow'))).toBe(false)
  expect(await finish(db, next, rules('No internet'))).toBe(true)
  expect(await finish(db, next, rules('Very slow'))).toBe(false)
  expect(await db.job.findUnique({ where })).toMatchObject({ attempts: 2, status: 'DONE' })
  expect(await db.ticket.findFirst({ where: { organizationId } })).toMatchObject({ category: 'CONNECTIVITY' })
})

it.each(['error','crash'])('stops after three claims on %s and flags the pending ticket', async mode => {
  const { organizationId, report } = await fixture()
  const ticketId = await report()
  const where = { organizationId, ticketId }
  for (let attempts = 1; attempts <= 3; attempts++) {
    if (mode === 'error') {
      await processOneJob(db, async () => { throw new Error('private fixture') }, 60000, organizationId)
      if (attempts < 3) {
        const job = await db.job.findFirstOrThrow({ where })
        expect(job.availableAt.getTime() - job.updatedAt.getTime()).toBeGreaterThanOrEqual(attempts === 1 ? 4999 : 14999)
        expect(await claim(db, 60000, organizationId)).toBeNull()
        await db.job.updateMany({ where, data: { availableAt: past } })
      }
    } else {
      expect(await claim(db, 60000, organizationId)).toMatchObject({ attempts })
      await db.job.updateMany({ where, data: { leaseUntil: past } })
    }
  }
  expect(await claim(db, 60000, organizationId)).toBeNull()
  expect(await db.job.findFirst({ where })).toMatchObject({ status: 'FAILED', attempts: 3, lastError: 'PROCESSING_EXHAUSTED' })
  expect(await db.ticket.findUnique({ where: { id: ticketId } })).toMatchObject({ classificationState: 'REVIEW_REQUIRED', needsReview: true })
})

it('manual review enforces permissions, beats pending automation, triggers grouping and freezes linked edits', async () => {
  const { organizationId, report, member, login, person, work } = await fixture()
  const other = await fixture()
  const owner = await member()
  const customer = await login(owner.user)
  const manager = await login(await person('MANAGER'))
  const agent = await login(await person('AGENT'))
  const admin = await login(await person('ADMIN'))
  await report()
  await report()
  await work()
  await work()
  const id = await report('Something wrong', owner)
  const job = (await claim(db, 60000, organizationId))!
  await customer.review(id).expect(403)
  await agent.review(id).expect(403)
  await manager.review(await other.report()).expect(404)
  await manager.review(id, { ...verified, reason: ' ' }).expect(400)
  const response = await manager.review(id).expect(200)
  expect(response.body.data).toMatchObject({ classificationRevision: 1, incident: { status: 'CANDIDATE' } })
  expect(await finish(db, job, rules('Very slow'))).toBe(true)
  expect(await db.job.findUnique({ where: { id: job.id } })).toMatchObject({ status: 'DONE' })
  await admin.review(id).expect(409)
  const visible = (await customer.read(id).expect(200)).body.data
  expect(visible.classificationSource).toBe('MANUAL')
  for (const key of ['incident','summary','evidence','category']) expect(visible).not.toHaveProperty(key)
  expect(JSON.stringify(visible)).not.toContain(verified.reason)
  const until = new Date(Date.now() + 60000)
  const suppressed = await report()
  await db.ticket.update({ where: { id: suppressed }, data: { groupingSuppressedUntil: until } })
  await admin.review(suppressed).expect(200)
  await work()
  expect(await db.ticket.findUnique({ where: { id: suppressed } })).toMatchObject({
    incidentId: null, groupingSuppressedUntil: until, classificationSource: 'MANUAL'
  })
})
