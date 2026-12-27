import { randomUUID, randomBytes } from 'node:crypto'
import { hash } from 'bcryptjs'
import request from 'supertest'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createApp } from '../../src/app.js'
import { localDatabase } from '../../src/config/env.js'
import { database, probe } from '../../src/db/client.js'
import { prepare, submit as persist } from '../../src/modules/tickets/submission.js'

const db = database(localDatabase(process.env.TEST_DATABASE_URL, 'resolveai_test'))
const config = {
  APP_ORIGIN: 'https://test.example', JWT_SECRET: randomBytes(32).toString('hex'),
  JWT_ISSUER: 'test', JWT_AUDIENCE: 'browser'
}
const root = '/api/v1'
const password = randomUUID()
const organizations: string[] = []
const users = { owner: 'CUSTOMER', neighbor: 'CUSTOMER', first: 'AGENT', second: 'AGENT',
  manager: 'MANAGER', admin: 'ADMIN' } as const
type Person = { id: string, cookie: string }

function client() {
  const app = createApp(probe(db), true, 120, { db, config })
  const post = (person: Person, path: string, data: object = {}) => request(app)
    .post(root + path).set('Origin', config.APP_ORIGIN).set('Cookie', person.cookie).send(data)
  const get = (person: Person, path: string) => request(app).get(root + path).set('Cookie', person.cookie)
  const submit = (person = a.owner, key: string = randomUUID(), data: object = a.report) =>
    post(person, '/tickets', data).set('Idempotency-Key', key)
  const create = async () => (await submit().expect(201)).body.data.id as string
  return { post, get, submit, create }
}

async function fixture() {
  const slug = randomUUID()
  const { id: organizationId } = await db.organization.create({ data: { name: 'Test', slug } })
  organizations.push(organizationId)
  const service = await db.service.create({ data: { organizationId, name: 'Broadband' } })
  const area = await db.area.create({ data: { organizationId, name: 'North', code: 'N' } })
  const people = {} as Record<keyof typeof users, Person>
  const passwordHash = await hash(password, 4)
  const { post } = client()
  for (const name of Object.keys(users) as (keyof typeof users)[]) {
    const email = name + '@test.example'
    const { id } = await db.user.create({ data: {
      organizationId, emailNormalized: email, passwordHash, displayName: name, role: users[name]
    } })
    const result = await post({ id, cookie: '' }, '/auth/login', { slug, email, password }).expect(200)
    people[name] = { id, cookie: result.headers['set-cookie']![0]!.split(';')[0]! }
  }
  const member = (customerId: string) => db.membership.create({ data: {
    organizationId, customerId, serviceId: service.id, areaId: area.id
  } })
  const { id: membershipId } = await member(people.owner.id)
  const neighbor = await member(people.neighbor.id)
  const report = { membershipId, subject: 'Cable offline', description: 'Broadband stopped working.' }
  return { ...people, organizationId, report, area, service, neighborMembership: neighbor.id }
}
let a: Awaited<ReturnType<typeof fixture>>
let b: typeof a
beforeAll(async () => { a = await fixture(); b = await fixture() }, 20000)
afterAll(async () => {
  const where = { organizationId: { in: organizations } }
  await db.$transaction([
    db.auditEvent.deleteMany({ where }), db.timelineEvent.deleteMany({ where }), db.job.deleteMany({ where }),
    db.idempotencyRequest.deleteMany({ where }), db.ticket.deleteMany({ where }), db.membership.deleteMany({ where }),
    db.user.deleteMany({ where }), db.area.deleteMany({ where }), db.service.deleteMany({ where }),
    db.organization.deleteMany({ where: { id: where.organizationId } })
  ])
  await db.$disconnect()
})

it('T01-T03 commits one complete report under concurrent retries and detects changed payloads', async () => {
  const { submit } = client()
  const key = randomUUID()
  const report = { ...a.report, subject: randomUUID() }
  const results = await Promise.all(Array.from({ length: 5 }, () => submit(a.owner, key, report)))
  expect(results.map(r => r.status).sort()).toEqual([200,200,200,200,201])
  const { id } = results[0]!.body.data
  for (const result of results) expect(result.body.data).toMatchObject({ id, status: 'OPEN', classificationState: 'PENDING' })
  const { organizationId } = a
  const where = { organizationId, ticketId: id }
  expect(await db.ticket.count({ where: { organizationId, subject: report.subject } })).toBe(1)
  expect(await db.job.findMany({ where })).toMatchObject([{ kind: 'CLASSIFY_TICKET', status: 'PENDING', dedupeKey: 'classify:' + id + ':0' }])
  expect(await db.timelineEvent.count({ where })).toBe(1)
  expect(await db.idempotencyRequest.count({ where: { organizationId, key, resultTicketId: id } })).toBe(1)
  const again = await submit(a.owner, key, { description: report.description, subject: ' ' + report.subject, membershipId: report.membershipId }).expect(200)
  expect(again.body.data.id).toBe(id)
  await submit(a.owner, key, { ...report, description: 'Different complaint' }).expect(409)
  expect(await db.ticket.count({ where: { organizationId, subject: report.subject } })).toBe(1)
  expect((await submit(a.owner, randomUUID(), report).expect(201)).body.data.id).not.toBe(id)
  await submit(a.neighbor, key, { ...report, membershipId: a.neighborMembership }).expect(201)
})

it('T01 rolls back every earlier write if PostgreSQL rejects the initial timeline event', async () => {
  const { organizationId } = a
  const key = randomUUID()
  const subject = randomUUID()
  const input = prepare({ organizationId, id: a.owner.id, role: 'CUSTOMER' }, key, { ...a.report, subject })
  const before = await db.job.count({ where: { organizationId } })
  // Corrupt only the last foreign key in this test client. The real database enforces it.
  const broken = db.$extends({ query: { timelineEvent: {
    create({ args, query }) {
      args.data.ticketId = randomUUID()
      return query(args)
    }
  } } })
  await expect(persist(broken as unknown as typeof db, input)).rejects.toMatchObject({ code: 'P2003' })
  expect(await db.ticket.count({ where: { organizationId, subject } })).toBe(0)
  expect(await db.idempotencyRequest.count({ where: { organizationId, key } })).toBe(0)
  expect(await db.job.count({ where: { organizationId } })).toBe(before)
})

it('rechecks active membership and service on submission but preserves the original retry result', async () => {
  const { submit } = client()
  const key = randomUUID()
  const created = await submit(b.owner, key, b.report).expect(201)
  const where = { organizationId: b.organizationId, id: b.report.membershipId }
  const service = { organizationId: b.organizationId, id: b.service.id }
  try {
    await db.membership.update({ where, data: { active: false } })
    await submit(b.owner, randomUUID(), b.report).expect(404)
    expect((await submit(b.owner, key, b.report).expect(200)).body.data.id).toBe(created.body.data.id)
    await db.membership.update({ where, data: { active: true } })
    await db.service.update({ where: service, data: { active: false } })
    await submit(b.owner, randomUUID(), b.report).expect(404)
  } finally {
    await db.membership.update({ where, data: { active: true } })
    await db.service.update({ where: service, data: { active: true } })
  }
})

it('T04 serializes competing claims and prevents a losing agent from changing the ticket', async () => {
  const { create, post } = client()
  const id = await create()
  const base = '/tickets/' + id
  const results = await Promise.all([a.first, a.second].map(agent => post(agent, base + '/claim')))
  expect(results.map(r => r.status).sort()).toEqual([200,409])
  const [winner, loser] = results[0]!.status === 200 ? [a.first,a.second] : [a.second,a.first]
  const where = { organizationId: a.organizationId, id }
  expect((await db.ticket.findFirstOrThrow({ where })).assignedToId).toBe(winner.id)
  await post(loser, base + '/start').expect(403)
  await post(loser, base + '/notes', { message: 'No', visibility: 'INTERNAL' }).expect(403)
  await post(winner, base + '/assign', { assigneeId: loser.id }).expect(403)
  expect(await db.auditEvent.count({ where: { organizationId: a.organizationId, targetId: id } })).toBe(1)
  expect(await db.timelineEvent.count({ where: { organizationId: a.organizationId, ticketId: id } })).toBe(2)
})

it('rejects foreign staff, membership substitution, forged fields and cross-owner actions', async () => {
  const { create, post, get, submit } = client()
  const id = await create()
  const path = '/tickets/' + id
  await get({ id: '', cookie: '' }, path).expect(401)
  await get(a.owner, path).expect(403)
  await get(b.admin, path).expect(404)
  await post(b.first, path + '/claim').expect(404)
  await post(b.manager, path + '/assign', { assigneeId: b.first.id }).expect(404)
  for (const person of [a.neighbor,b.owner]) {
    await get(person, '/me' + path).expect(404)
    await post(person, '/me' + path + '/confirm').expect(404)
    await submit(person).expect(404)
  }
  await post(a.owner, path + '/claim').expect(403)
  await submit(a.admin).expect(403)
  await post(a.owner, '/tickets', a.report).expect(400)
  for (const extra of [{ customerId: a.neighbor.id }, { status: 'RESOLVED' }, { subject: 'bad' },
    { description: 'short' }, { category: 'BILLING' }, { organizationId: b.organizationId }]) {
    await submit(a.owner, randomUUID(), { ...a.report, ...extra }).expect(400)
  }
  await submit(a.owner, 'x'.repeat(101)).expect(400)
  for (const assigneeId of [a.owner.id, b.first.id, a.admin.id]) {
    await post(a.manager, path + '/assign', { assigneeId }).expect(404)
  }
  expect((await get(a.manager, path)).body.data.assignedTo).toBeNull()
})

it('T05 enforces transitions, private history, reassignment, confirmation and both reopen paths', async () => {
  const { get, post, create } = client()
  const id = await create()
  const base = '/tickets/' + id
  const mine = '/me' + base
  const action = (person: Person, name: string, body = {}) => post(person, base + '/' + name, body)
  const resolve = () => action(a.second, 'request-confirmation', { note: 'Please check again.' })
  const confirm = () => post(a.owner, mine + '/confirm', { note: 'Restored' })
  await action(a.first, 'start').expect(409)
  await confirm().expect(409)
  await action(a.admin, 'assign', { assigneeId: a.first.id }).expect(200)
  await action(a.manager, 'assign', { assigneeId: a.second.id }).expect(200)
  await action(a.first, 'start').expect(403)
  await resolve().expect(409)
  const secret = randomUUID()
  await action(a.second, 'notes', { message: secret, visibility: 'INTERNAL' }).expect(200)
  expect((await get(a.owner, mine)).body.data.firstResponseAt).toBeNull()
  const started = await action(a.second, 'start').expect(200)
  const first = started.body.data.firstResponseAt
  expect(first).toBeTruthy()
  await action(a.second, 'start').expect(409)
  await action(a.second, 'notes', { message: 'Checking line', visibility: 'CUSTOMER_PUBLIC' }).expect(200)
  await action(a.manager, 'request-confirmation', { note: '  ' }).expect(400)
  await resolve().expect(200)
  await post(a.owner, mine + '/reopen', {}).expect(400)
  await post(a.owner, mine + '/reopen', { reason: 'Still down' }).expect(200)
  await action(a.second, 'start').expect(200)
  await resolve().expect(200)
  const results = await Promise.all([confirm(), confirm()])
  expect(results.map(r => r.status).sort()).toEqual([200,409])
  const resolved = (await get(a.owner, mine)).body.data
  expect(resolved.status).toBe('RESOLVED')
  expect(resolved.resolvedAt).toBeTruthy()
  expect(resolved.customerConfirmedAt).toBe(resolved.resolvedAt)
  expect(resolved.timeline.filter((e: {eventType:string}) => e.eventType === 'RECOVERY_CONFIRMED')).toHaveLength(1)
  const reopened = await post(a.owner, mine + '/reopen', { reason: 'Failed again' }).expect(200)
  expect(reopened.body.data).toMatchObject({ status: 'REOPENED', firstResponseAt: first, resolvedAt: null, customerConfirmedAt: null })
  expect(reopened.text).toContain('Checking line')
  expect(reopened.text).not.toContain(secret)
  expect(reopened.text).not.toMatch(/INTERNAL|assignedTo|actorId|REVIEW_REQUIRED/)
  expect((await get(a.first, base)).text).toContain(secret)
  expect(await db.job.count({ where: { organizationId: a.organizationId, ticketId: id } })).toBe(1)
})

it('paginates filtered tenant results in stable order without leaking foreign or private rows', async () => {
  const { submit, post, get } = client()
  const search = randomUUID()
  for (const user of [a.owner, a.owner, b.owner]) {
    await submit(user, randomUUID(), { ...(user === b.owner ? b : a).report, subject: search }).expect(201)
  }
  const url = '/tickets?limit=1&status=OPEN&search=' + search + '&area=' + a.area.id
  const page = await get(a.first, url).expect(200)
  expect(page.body.pagination.total).toBe(2)
  const id = page.body.data[0].id
  expect((await get(a.first, url + '&page=2')).body.data[0].id).not.toBe(id)
  await post(a.first, '/tickets/' + id + '/claim').expect(200)
  expect((await get(a.first, url + '&assignee=me')).body.data[0].id).toBe(id)
  expect((await get(a.first, url + '&assignee=unassigned')).body.pagination.total).toBe(1)
  expect((await get(a.first, url + '&category=BILLING&urgency=HIGH')).body.data).toEqual([])
  expect((await get(a.neighbor, '/me/tickets')).text).not.toContain(id)
  await get(a.first, '/tickets?limit=101').expect(400)
  await get(a.first, '/tickets?status=INVALID').expect(400)
  await get(a.owner, '/me/tickets?customerId=' + a.neighbor.id).expect(400)
})

it('limits new submissions per customer while accepting committed replays', async () => {
  const { submit } = client()
  const key = randomUUID()
  await submit(a.owner, key).expect(201)
  for (let i = 0; i < 9; i++) await submit().expect(201)
  const blocked = randomUUID()
  await submit(a.owner, blocked).expect(429).expect('Retry-After', /\d+/)
  await submit(a.owner, key).expect(200)
  expect(await db.idempotencyRequest.count({ where: { organizationId: a.organizationId, key: blocked } })).toBe(0)
})
