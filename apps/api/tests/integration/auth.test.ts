import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { afterAll, expect, it, vi } from 'vitest'
import request from 'supertest'
import { SignJWT } from 'jose'
import { compare } from 'bcryptjs'
import { createApp } from '../../src/app.js'
import { database, probe } from '../../src/db/client.js'
import { localDatabase } from '../../src/config/env.js'

const db = database(localDatabase(process.env.TEST_DATABASE_URL, 'resolveai_test'))
const origin = 'https://workspace.example'
const config = {
  JWT_SECRET: randomBytes(32).toString('hex'), JWT_ISSUER: 'testing', JWT_AUDIENCE: 'browser', APP_ORIGIN: origin
}
const password = randomBytes(20).toString('hex')
const account = { email: 'Admin@example.org', password, displayName: 'Alex' }
const slugs: string[] = []
function client() {
  const app = createApp(probe(db), true, 120, { db, config })
  const root = '/api/v1'
  const get = (path: string, cookie = '') => request(app).get(root + path).set('Cookie', cookie)
  const post = (path: string, data: object, cookie = '') =>
    request(app).post(root + path).set('Origin', origin).set('Cookie', cookie).send(data)
  const patch = (path: string, data: object, cookie: string) =>
    request(app).patch(root + path).set('Origin', origin).set('Cookie', cookie).send(data)
  async function workspace() {
    const slug = 'test-' + randomUUID()
    slugs.push(slug)
    const result = await post('/auth/register-organization', { ...account, name: 'Workspace', slug }).expect(201)
    expect(result.body.data.role).toBe('ADMIN')
    expect(result.text).not.toMatch(/password|token|organizationId/i)
    const header = result.headers['set-cookie']![0]!
    for (const flag of ['HttpOnly','Secure','SameSite=Lax','Path=/','Max-Age=7200']) expect(header.includes(flag)).toBe(true)
    const cookie = header.split(';')[0]!
    const serviceId = (await post('/services', { name: 'Water' }, cookie).expect(201)).body.data.id
    const areaId = (await post('/areas', { name: 'North', code: 'n' }, cookie).expect(201)).body.data.id
    return { slug, cookie, serviceId, areaId, id: result.body.data.id }
  }
  return { app, get, post, patch, workspace }
}

afterAll(async () => {
  // Delete only organizations with this run's random slugs, on the guarded test database.
  const where = { organizationId: { in: (await db.organization.findMany({
    where: { slug: { in: slugs } }, select: { id: true }
  })).map(row => row.id) } }
  await db.$transaction([
    db.auditEvent.deleteMany({ where }), db.staffInvite.deleteMany({ where }),
    db.membership.deleteMany({ where }), db.user.deleteMany({ where }),
    db.area.deleteMany({ where }), db.service.deleteMany({ where }),
    db.organization.deleteMany({ where: { id: where.organizationId } })
  ])
  await db.$disconnect()
})

it('rejects oversized and malformed bodies, denies foreign origins and logs only safe request fields', async () => {
  const { app } = client()
  const marker = randomUUID()
  const path = '/api/v1/auth/login'
  const log = vi.spyOn(console, 'info').mockImplementation(() => {})
  try {
    const large = await request(app).post(path).set('Origin', origin).send({ password: marker.repeat(1000) }).expect(400)
    expect(large.body.error.code).toBe('INVALID_INPUT')
    const invalid = await request(app).post(path).set('Origin', origin).type('json').send('{' + marker).expect(400)
    const denied = await request(app).post(path).set('Origin', 'https://foreign.example')
      .set('Authorization', marker).set('Cookie', 'test=' + marker).send({ password: marker }).expect(403)
    expect(denied.headers['access-control-allow-origin']).toBeUndefined()
    await request(app).post(path).send({}).expect(403)
    await request(app).get('/api/v1/public/organizations/' + marker + '?q=' + marker).expect(404)
    expect(log.mock.calls.length).toBeGreaterThanOrEqual(5)
    expect(JSON.stringify(log.mock.calls)).toContain(denied.headers['x-request-id'])
    expect(JSON.stringify([log.mock.calls, large.body, invalid.body, denied.body])).not.toContain(marker)
  } finally {
    log.mockRestore()
  }
})

it('hashes passwords, normalizes login and clears the cookie on logout', async () => {
  const { workspace, get, post } = client()
  const { slug, id } = await workspace()
  const row = await db.user.findFirstOrThrow({ where: { id, organization: { slug } } })
  expect(await compare(password, row.passwordHash)).toBe(true)
  expect(row.emailNormalized).toBe('admin@example.org')
  const credentials = { slug, email: row.emailNormalized, password }
  const wrong = await post('/auth/login', { ...credentials, password: 'wrong' }).expect(401)
  const absent = await post('/auth/login', { ...credentials, slug: randomUUID() }).expect(401)
  expect(wrong.body.error.message).toEqual(absent.body.error.message)
  const session = await post('/auth/login', credentials).expect(200)
  const cookie = session.headers['set-cookie']![0]!.split(';')[0]!
  await get('/auth/me', cookie).expect(200)
  await post('/auth/logout', {}, cookie).expect(204).expect('Set-Cookie', /Expires=Thu, 01 Jan 1970/)
  await get('/auth/me').expect(401)
}, 15000)

it('rejects modified, expired, wrong-audience and wrong-tenant sessions and reloads current role and activity', async () => {
  const { workspace, get, post } = client()
  const { id, slug, cookie } = await workspace()
  const { id: organizationId } = await db.organization.findUniqueOrThrow({ where: { slug } })
  await get('/auth/me', cookie + 'abc').expect(401)
  for (const [org, audience, expires] of [[organizationId,'browser','-1h'],[organizationId,'other','1h'],[randomUUID(),'browser','1h']] as const) {
    const jwt = await new SignJWT({ org }).setProtectedHeader({ alg: 'HS256' })
      .setSubject(id).setIssuer('testing').setAudience(audience).setIssuedAt().setExpirationTime(expires)
      .sign(Buffer.from(config.JWT_SECRET, 'hex'))
    await get('/auth/me', 'resolveai_session=' + jwt).expect(401)
  }
  const where = { id, organizationId }
  await db.user.update({ where, data: { role: 'MANAGER' } })
  await get('/staff', cookie).expect(200)
  await post('/services', { name: 'Power' }, cookie).expect(403)
  await db.user.update({ where, data: { active: false } })
  await get('/auth/me', cookie).expect(401)
  await post('/auth/login', { slug, password, email: account.email }).expect(401)
})

it('selects the correct tenant for a shared email and checks Origin even for authenticated changes', async () => {
  const { workspace, post, app, get } = client()
  const a = await workspace()
  const b = await workspace()
  for (const { slug, id } of [a,b]) {
    const result = await post('/auth/login', { slug, email: account.email, password }).expect(200)
    expect(result.body.data.id).toBe(id)
    expect(result.body.data.organization.slug).toBe(slug)
  }
  await request(app).patch('/api/v1/organization').set('Cookie', a.cookie)
    .set('Origin', 'https://untrusted.example').send({ name: 'Changed' }).expect(403)
  expect((await get('/organization', a.cookie)).body.data.name).toBe('Workspace')
  await post('/auth/register-organization', { ...account, slug: a.slug, name: 'Second' }).expect(409)
  expect(await db.user.count({ where: { organization: { slug: a.slug } } })).toBe(1)
}, 15000)

it('isolates staff, area and service changes, and rejects foreign signup selections', async () => {
  const { workspace, get, post, patch } = client()
  const a = await workspace()
  const b = await workspace()
  const list = await get('/staff', a.cookie).expect(200)
  expect(list.body.data.map((row: { id: string }) => row.id)).toEqual([a.id])
  await patch('/services/' + b.serviceId, { active: false }, a.cookie).expect(404)
  await patch('/areas/' + b.areaId, { name: 'Tampered' }, a.cookie).expect(404)
  const portal = (await get('/public/organizations/' + b.slug)).body.data
  expect(portal.services).toEqual([{ id: b.serviceId, name: 'Water' }])
  expect(portal.areas).toEqual([{ id: b.areaId, name: 'North' }])
  for (const [serviceId, areaId] of [[b.serviceId, a.areaId],[a.serviceId, b.areaId]]) {
    await post('/auth/register-customer/' + a.slug, { ...account, email: 'a@example.org', serviceId, areaId }).expect(404)
  }
  expect(await db.user.count({ where: { organization: { slug: a.slug } } })).toBe(1)
}, 15000)

it('limits customers to their own active memberships and preserves history on deactivation', async () => {
  const { workspace, get, post, patch } = client()
  const { areaId, serviceId, slug, cookie } = await workspace()
  const path = '/auth/register-customer/' + slug
  const data = { ...account, serviceId, areaId, email: 'first@example.org' }
  await post(path, { ...data, role: 'ADMIN' }).expect(400)
  const first = await post(path, data).expect(201)
  expect(first.body.data.role).toBe('CUSTOMER')
  const own = first.headers['set-cookie']![0]!.split(';')[0]!
  await post(path, { ...data, email: 'second@example.org' }).expect(201)
  const members = await get('/me/memberships', own).expect(200)
  expect(members.body.data).toHaveLength(1)
  expect(members.body.data[0].service.id).toBe(serviceId)
  for (const route of ['/organization','/staff','/services','/areas']) await get(route, own).expect(403)
  await get('/me/memberships', cookie).expect(403)
  await patch('/areas/' + areaId, { active: false }, cookie).expect(200)
  expect((await get('/me/memberships', own)).body.data).toEqual([])
  expect((await get('/public/organizations/' + slug)).body.data.areas).toEqual([])
  await post(path, { ...data, email: 'third@example.org' }).expect(404)
  expect(await db.membership.count({ where: { organization: { slug } } })).toBe(2)
}, 15000)

it('restricts invitation roles, stores only a hash and accepts exactly once under concurrency', async () => {
  const { workspace, get, post } = client()
  const { cookie, slug } = await workspace()
  const staff = { email: 'agent@example.org', role: 'AGENT' }
  await post('/staff/invites', { ...staff, role: 'ADMIN' }, cookie).expect(400)
  const result = await post('/staff/invites', staff, cookie).expect(201)
  const token = result.body.data.inviteUrl.split('/').pop()
  const row = await db.staffInvite.findFirstOrThrow({ where: { organization: { slug } } })
  expect(row.tokenHash === createHash('sha256').update(token).digest('hex')).toBe(true)
  const body = { token, password, displayName: 'Staff' }
  await post('/auth/invites/accept', { ...body, role: 'ADMIN' }).expect(400)
  const responses = await Promise.all([post('/auth/invites/accept', body), post('/auth/invites/accept', body)])
  expect(responses.map(r => r.status).sort()).toEqual([201,409])
  const accepted = responses.find(r => r.status === 201)!
  expect(accepted.body.data.role).toBe('AGENT')
  const agent = accepted.headers['set-cookie']![0]!.split(';')[0]!
  await get('/services', agent).expect(200)
  await get('/staff', agent).expect(403)
  await post('/staff/invites', staff, agent).expect(403)
  const other = await post('/staff/invites', { email: 'manager@example.org', role: 'MANAGER' }, cookie).expect(201)
  await db.staffInvite.updateMany({ where: { organizationId: row.organizationId, usedAt: null }, data: { expiresAt: new Date(0) } })
  await post('/auth/invites/accept', { ...body, token: other.body.data.inviteUrl.split('/').pop() }).expect(409)
  expect(await db.auditEvent.count({ where: { organizationId: row.organizationId, action: 'INVITE_ACCEPTED' } })).toBe(1)
}, 15000)

it('rejects invalid origin, malformed JSON, oversized bodies and spoofed input before writes', async () => {
  const { app, post, get, patch, workspace } = client()
  const path = '/api/v1/auth/register-organization'
  await request(app).post(path).send({}).expect(403)
  await request(app).post(path).set('Origin', origin + '.invalid').send({}).expect(403)
  await request(app).post(path).set('Origin', origin).type('json').send('{').expect(400)
  await request(app).post(path).set('Origin', origin).send({ text: 'a'.repeat(33000) }).expect(400)
  const { cookie } = await workspace()
  await get('/services').expect(401)
  await get('/services?limit=101', cookie).expect(400)
  await post('/services', { name: 'A', organizationId: randomUUID() }, cookie).expect(400)
  await patch('/areas/bad', { active: false }, cookie).expect(400)
  await patch('/organization', { slug: 'hijack' }, cookie).expect(400)
  await patch('/organization', { brandColor: '#345ABC', name: 'Elm' }, cookie).expect(200)
  expect((await get('/auth/me', cookie)).body.data.organization.name).toBe('Elm')
})

it('enforces password byte bounds and independent signup and login rate limits', async () => {
  const { post } = client()
  for (let i = 0; i < 5; i++) {
    await post('/auth/register-organization', { ...account, name: 'Example', slug: randomUUID(),
      password: i ? 'short' : '界'.repeat(25) }).expect(400)
  }
  await post('/auth/register-organization', {}).expect(429).expect('Retry-After', /\d+/)
  for (let i = 0; i < 10; i++) await post('/auth/login', {}).expect(400)
  await post('/auth/login', {}).expect(429).expect('Retry-After', /\d+/)
})
