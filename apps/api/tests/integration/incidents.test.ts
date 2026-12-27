import { randomBytes, randomUUID } from 'node:crypto'
import { hash } from 'bcryptjs'
import request from 'supertest'
import { afterAll, expect, it } from 'vitest'
import { createApp } from '../../src/app.js'
import { classifier } from '../../src/ai/classifier.js'
import { localDatabase, processing } from '../../src/config/env.js'
import { database, probe } from '../../src/db/client.js'
import { processOneJob } from '../../src/jobs/processor.js'
import { changeIncident } from '../../src/modules/incidents/actions.js'
import { prepare, submit } from '../../src/modules/tickets/submission.js'

const db = database(localDatabase(process.env.TEST_DATABASE_URL, 'resolveai_test'))
const organizations: string[] = []
const config = { APP_ORIGIN: 'https://test.example', JWT_SECRET: randomBytes(32).toString('hex'),
  JWT_ISSUER: 'test', JWT_AUDIENCE: 'web' }
const root = '/api/v1/'
const password = randomUUID()
const confirmation = { reason: 'Private evidence reviewed', publicNote: 'Checking the service disruption.' }
const resolution = { resolutionNote: 'Service restored. Please check your connection.' }

async function fixture(name = 'ConnectNet') {
  const slug = randomUUID()
  const app = createApp(probe(db), true, 120, { db, config })
  const { id: organizationId } = await db.organization.create({ data: { slug, name, industry: 'Synthetic demo' } })
  organizations.push(organizationId)
  const { id: serviceId } = await db.service.create({ data: { organizationId, name: name === 'ConnectNet' ? 'Broadband' : 'Water' } })
  const area = (code: string) => db.area.create({ data: { organizationId, name: code, code } })
  const north = await area(name === 'ConnectNet' ? 'North' : 'Tower B')
  const south = await area('South')
  const passwordHash = await hash(password, 4)
  const person = (role: 'CUSTOMER'|'AGENT'|'ADMIN'|'MANAGER') => db.user.create({ data: {
    organizationId, displayName: 'Synthetic ' + role, emailNormalized: randomUUID() + '@test.example', passwordHash, role
  } })
  async function member(areaId = north.id, active = true) {
    const user = await person('CUSTOMER')
    const { id: membershipId } = await db.membership.create({ data: { organizationId, customerId: user.id, serviceId, areaId, active } })
    return { user, membershipId }
  }
  async function login(user: Awaited<ReturnType<typeof person>>) {
    const res = await request(app).post(root + 'auth/login').set('Origin', config.APP_ORIGIN)
      .send({ slug, email: user.emailNormalized, password }).expect(200)
    const cookie = res.headers['set-cookie']![0]!.split(';')[0]!
    return {
      get: (path: string) => request(app).get(root + path).set('Cookie', cookie),
      post: (path: string, body: object = {}) => request(app).post(root + path)
        .set('Cookie', cookie).set('Origin', config.APP_ORIGIN).send(body)
    }
  }
  async function report(customer: Awaited<ReturnType<typeof member>>, subject = 'No internet at home', key = randomUUID()) {
    const result = await submit(db, prepare(customer.user, key, {
      membershipId: customer.membershipId, subject, description: 'Since early morning at my home.'
    }))
    if (result.status === 201) await processOneJob(db, classifier(processing.parse({})), 60000, organizationId)
    return result.ticket.id
  }
  const manager = await login(await person('MANAGER'))
  const portal = () => request(app).get(root + 'public/organizations/' + slug)
  return { manager, organizationId, login, report, person, member, south, portal }
}

async function candidate() {
  const f = await fixture()
  const a = await f.member(), b = await f.member(), c = await f.member()
  const key = randomUUID()
  const first = await f.report(a, 'Internet stopped working', key)
  expect(await f.report(a, 'Internet stopped working', key)).toBe(first)
  const second = await f.report(b)
  const third = await f.report(c, 'I cannot connect to the internet')
  const { id } = await db.incident.findFirstOrThrow({ where: { organizationId: f.organizationId } })
  return { ...f, a, b, c, first, second, third, id, path: 'incidents/' + id }
}
afterAll(async () => {
  const where = { organizationId: { in: organizations } }
  await db.$transaction([
    db.notification.deleteMany({ where }), db.incidentImpact.deleteMany({ where }),
    db.auditEvent.deleteMany({ where }), db.timelineEvent.deleteMany({ where }), db.job.deleteMany({ where }),
    db.idempotencyRequest.deleteMany({ where }), db.ticket.deleteMany({ where }), db.incident.deleteMany({ where }),
    db.membership.deleteMany({ where }), db.user.deleteMany({ where }), db.area.deleteMany({ where }),
    db.service.deleteMany({ where }), db.organization.deleteMany({ where: { id: where.organizationId } })
  ])
  await db.$disconnect()
})

it('Section 12 replay · I01-I04 D01 · snapshots eight, resolves reports, preserves individual feedback and metrics', async () => {
  const { manager, organizationId, member, login, report, south, a, b, first, second, path, portal } = await candidate()
  const other = await fixture('UrbanLiving')
  await other.report(await other.member(), 'No water in our building')
  const where = { organizationId }
  const customer = await login(a.user)
  const neighbor = await login(b.user)
  const people = await Promise.all(Array.from({ length: 5 }, () => member()))
  await member(undefined, false)
  const inactive = await member()
  await db.user.update({ where: { id: inactive.user.id }, data: { active: false } })
  const outside = await member(south.id)
  const southTicket = await report(outside)
  await report(a)
  await report(people[0]!, 'Billing error')
  await report(people[1]!, 'Unclear problem')
  expect((await portal()).body.data.incidents).toHaveLength(0)
  const overview = async () => (await manager.get('analytics/overview').expect(200)).body.data
  expect(await overview()).toMatchObject({ incidents: { CANDIDATE: 1 }, responseSeconds: null, potential: 0 })
  const confirm = () => manager.post(path + '/confirm', confirmation)
  expect((await Promise.all([confirm(), confirm()])).map(r => r.status).sort()).toEqual([200,409])
  await confirm().expect(409)
  expect(await db.incidentImpact.count({ where })).toBe(8)
  expect(await db.notification.count({ where })).toBe(8)
  expect(await db.notification.count({ where: { ...where, recipientId: outside.user.id } })).toBe(0)
  const detail = (await manager.get(path).expect(200)).body.data
  expect(detail).toMatchObject({ potential: 8, reporters: 3, reportedInSnapshot: 3 })
  expect(detail.people).toHaveLength(8)
  expect(detail.reports).toHaveLength(4)
  expect((await manager.get('incidents?status=CONFIRMED&limit=1')).body.pagination.total).toBe(1)
  await manager.post(path + '/investigate', { publicNote: 'Technicians are reviewing the disruption.' }).expect(200)
  await manager.post(path + '/notes', { visibility: 'INTERNAL', message: 'Private analysis' }).expect(200)
  const key = randomUUID()
  const publish = () => manager.post(path + '/notes', { visibility: 'CUSTOMER_PUBLIC', message: 'Repairs underway' }).set('Idempotency-Key', key)
  await publish().expect(200)
  await publish().expect(409)
  expect((await portal()).body.data.incidents).toMatchObject([{ publicNote: 'Repairs underway' }])
  expect((await customer.get('me/service-status')).body.data).toHaveLength(1)
  expect((await (await login(outside.user)).get('me/service-status')).body.data).toHaveLength(0)
  const own = 'me/tickets/' + first
  for (const res of [await portal(), await customer.get(own), await customer.get('notifications')]) {
    expect(res.text).not.toMatch(/Private|Synthetic CUSTOMER|membershipId|reportIds|No internet at home/)
  }
  await manager.post(path + '/resolve', resolution).expect(200)
  await manager.post(path + '/resolve', resolution).expect(409)
  expect(await db.notification.count({ where })).toBe(32)
  expect(await db.ticket.count({ where: { ...where, status: 'WAITING_CUSTOMER' } })).toBe(4)
  expect(await db.ticket.findUnique({ where: { id: southTicket } })).toMatchObject({ status: 'OPEN' })
  expect((await portal()).body.data.incidents).toHaveLength(0)
  await customer.post(own + '/confirm').expect(200)
  await neighbor.post('me/tickets/' + second + '/reopen', { reason: 'Still offline' }).expect(200)
  expect((await customer.get(own)).body.data.status).toBe('RESOLVED')
  const metrics = await overview()
  expect(metrics).toMatchObject({ potential: 8, resolved: 1, recoveries: 1, reopens: 1, responses: 4,
    status: { OPEN: 3, WAITING_CUSTOMER: 2, RESOLVED: 1, REOPENED: 1 }, incidents: { RESOLVED: 1 },
    classifications: { REVIEW_REQUIRED: 1, CLASSIFIED: 6 } })
  expect(metrics.daily).toHaveLength(7)
  expect(metrics.daily.at(-1)).toMatchObject({ tickets: 7, incidents: 1 })
  expect((await manager.get('audit?limit=100')).text).toContain('INCIDENT_RESOLVED')
  expect((await other.manager.get('analytics/overview')).body.data.potential).toBe(0)
  expect(await db.notification.count({ where: { organizationId: other.organizationId } })).toBe(0)
  console.info('Synthetic replay (rules only)', {
    reporters: detail.reporters, linked: detail.reports.length, snapshot: detail.potential,
    notifications: await db.notification.count({ where }), resolvedIncidents: metrics.resolved,
    confirmedRecoveries: metrics.recoveries, reopened: metrics.reopens
  })
}, 25000)

it('rolls back confirmation and recovery if the final audit insert fails', async () => {
  const { manager, person, path, organizationId, id } = await candidate()
  const admin = await person('ADMIN')
  const broken = db.$extends({ query: { auditEvent: {
    create({ args, query }) {
      args.data.actorId = randomUUID()
      return query(args)
    }
  } } }) as unknown as typeof db
  const where = { organizationId, incidentId: id }
  await expect(changeIncident(broken, admin, id, 'confirm', confirmation, randomUUID()))
    .rejects.toMatchObject({ code: 'P2003' })
  expect(await db.incidentImpact.count({ where })).toBe(0)
  expect(await db.notification.count({ where })).toBe(0)
  expect(await db.ticket.count({ where: { ...where, firstResponseAt: null } })).toBe(3)
  expect(await db.timelineEvent.count({ where })).toBe(1)
  await manager.post(path + '/confirm', confirmation).expect(200)
  await expect(changeIncident(broken, admin, id, 'resolve', resolution, randomUUID()))
    .rejects.toMatchObject({ code: 'P2003' })
  expect(await db.ticket.count({ where: { ...where, status: 'OPEN' } })).toBe(3)
  expect(await db.notification.count({ where })).toBe(3)
  expect((await manager.get(path)).body.data.status).toBe('CONFIRMED')
})

it('serializes late classification with confirmation and keeps one notice per recipient', async () => {
  const { manager, member, report, organizationId, path } = await candidate()
  const fourth = await member()
  await Promise.all([report(fourth), manager.post(path + '/confirm', confirmation).expect(200)])
  expect((await manager.get(path)).body.data).toMatchObject({ potential: 4, reporters: 4 })
  expect(await db.notification.count({ where: { organizationId } })).toBe(4)
})

it('I05 N01 · late reporters get current updates once without expanding the original snapshot', async () => {
  const { manager, path, organizationId, report, member, login, a } = await candidate()
  const existing = await member()
  await manager.post(path + '/confirm', confirmation).expect(200)
  await manager.post(path + '/investigate', { publicNote: 'Testing the line' }).expect(200)
  const late = await member()
  const id = await report(late)
  await report(late)
  await report(existing)
  const reader = await login(late.user)
  const notices = async () => (await reader.get('notifications?unread=true').expect(200)).body
  const messages = await notices()
  expect(messages).toMatchObject({ unreadCount: 1, data: [{ message: 'Testing the line' }] })
  expect((await reader.get('me/tickets/' + id)).body.data.serviceUpdate.status).toBe('INVESTIGATING')
  expect(await db.notification.count({ where: { organizationId, recipientId: existing.user.id } })).toBe(2)
  expect(await db.incidentImpact.count({ where: { organizationId } })).toBe(4)
  const mark = 'notifications/' + messages.data[0].id + '/read'
  await (await login(a.user)).post(mark).expect(404)
  await reader.post(mark).expect(200)
  await reader.post(mark).expect(200)
  expect((await notices()).unreadCount).toBe(0)
  await manager.post(path + '/resolve', resolution).expect(200)
  expect((await notices()).unreadCount).toBe(1)
  await reader.post('notifications/read-all').expect(200)
  expect((await notices()).data).toHaveLength(0)
  expect((await manager.get(path)).body.data).toMatchObject({ potential: 4, reporters: 5 })
})

it('C04 A03 A04 · limits disclosure, rejects invalid actions and dismisses without reusing suppressed reports', async () => {
  const { manager, path, login, a, person, organizationId, first, member, report } = await candidate()
  const foreign = await fixture()
  const agent = await login(await person('AGENT'))
  await foreign.manager.get(path).expect(404)
  await foreign.manager.post(path + '/confirm', confirmation).expect(404)
  await agent.post(path + '/confirm', confirmation).expect(403)
  await (await login(a.user)).post(path + '/confirm', confirmation).expect(403)
  expect((await agent.get(path)).body.data).not.toHaveProperty('people')
  expect((await agent.get('analytics/overview')).body.data).toEqual({ status: {} })
  await agent.get('audit').expect(403)
  await manager.get('incidents?limit=101').expect(400)
  await manager.post(path + '/resolve', resolution).expect(409)
  await manager.post(path + '/confirm', { ...confirmation, organizationId }).expect(400)
  await manager.post(path + '/dismiss', { reason: ' ' }).expect(400)
  await manager.post(path + '/dismiss', { reason: 'Separate issues' }).expect(200)
  await manager.post(path + '/confirm', confirmation).expect(409)
  const ticket = await db.ticket.findUniqueOrThrow({ where: { id: first } })
  expect(ticket.incidentId).toBeNull()
  expect(ticket.groupingSuppressedUntil!.getTime() - ticket.createdAt.getTime()).toBe(1800000)
  await report(await member())
  expect(await db.incident.count({ where: { organizationId } })).toBe(1)
  expect(await db.notification.count({ where: { organizationId } })).toBe(0)
})

it('I03 · preserves prior individual recovery, waiting status and first response during cascade', async () => {
  const { manager, path, login, a, b, first, second, third, id, person, report } = await candidate()
  const reopened = await report(a)
  const assigneeId = (await person('AGENT')).id
  for (const ticket of [first,second,third,reopened]) {
    const base = 'tickets/' + ticket
    await manager.post(base + '/assign', { assigneeId }).expect(200)
    await manager.post(base + '/start').expect(200)
    if (ticket !== third) await manager.post(base + '/request-confirmation', { note: 'Please verify' }).expect(200)
  }
  const owner = await login(a.user)
  await owner.post('me/tickets/' + first + '/confirm').expect(200)
  await owner.post('me/tickets/' + reopened + '/reopen', { reason: 'No improvement' }).expect(200)
  const waiting = await login(b.user)
  const before = (await waiting.get('me/tickets/' + second)).body.data
  await manager.post(path + '/confirm', confirmation).expect(200)
  await manager.post(path + '/resolve', resolution).expect(200)
  expect(await db.ticket.findUnique({ where: { id: first } })).toMatchObject({ status: 'RESOLVED', incidentId: id })
  expect((await waiting.get('me/tickets/' + second)).body.data).toMatchObject({
    firstResponseAt: before.firstResponseAt, status: 'WAITING_CUSTOMER'
  })
  expect(await db.ticket.findUnique({ where: { id: third } })).toMatchObject({ status: 'WAITING_CUSTOMER' })
  expect(await db.ticket.findUnique({ where: { id: reopened } })).toMatchObject({ status: 'WAITING_CUSTOMER' })
}, 15000)
