import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { hash } from 'bcryptjs'
import { createApp } from '../../apps/api/dist/app.js'
import { localDatabase, processing } from '../../apps/api/dist/config/env.js'
import { database, probe } from '../../apps/api/dist/db/client.js'
import { authService } from '../../apps/api/dist/modules/auth/service.js'
import { sessions } from '../../apps/api/dist/modules/auth/session.js'
import { classifier } from '../../apps/api/dist/ai/classifier.js'
import { processOneJob } from '../../apps/api/dist/jobs/processor.js'

const url = localDatabase(process.env.TEST_DATABASE_URL, 'resolveai_test')
for (const key of ['GEMINI_API_KEY','GROQ_API_KEY','DATABASE_URL','TEST_DATABASE_URL']) delete process.env[key]
process.env.AI_ENABLED = 'false'
const fixtures = []
const config = { APP_ORIGIN: '', JWT_SECRET: randomBytes(32).toString('hex'), JWT_ISSUER: 'bench', JWT_AUDIENCE: 'local' }
export const db = database(url)
export const report = { started: new Date().toISOString(), commit: execFileSync('git', ['rev-parse','HEAD'], { encoding:'utf8' }).trim(),
  cpu: os.cpus()[0].model.trim(), logical: os.cpus().length, ramBytes: os.totalmem(), os: os.platform() + ' ' + os.release(),
  arch: os.arch(), node: process.version, ai: 'disabled', providerAttempts: 0 }
export const local = classifier(processing.parse({ AI_ENABLED: 'false' }), async () => {
  report.providerAttempts++
  throw new Error('No external requests allowed')
})
const app = createApp(probe(db), false, 120, { db, config })
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
export const origin = config.APP_ORIGIN = 'http://127.0.0.1:' + server.address().port
// Avoid measuring terminal rendering. Keep middleware and request serialization active.
console.info = () => {}

export function stats(values) {
  const xs = values.toSorted((a,b) => a-b)
  const n = xs.length
  if (!n) return { n }
  const at = q => {
    const pos = q * (n-1), i = Math.floor(pos)
    return xs[i] + (pos-i) * (xs[Math.ceil(pos)]-xs[i])
  }
  return { n, mean: xs.reduce((a,b) => a+b, 0)/n, median: at(.5), p95: at(.95), max: xs.at(-1) }
}
export async function run(name, fn) {
  let phase = 'database'
  try {
    const [info] = await db.$queryRaw`SELECT current_database() AS name, current_setting('server_version') AS version`
    assert.equal(info.name,'resolveai_test')
    report.postgres = info.version
    phase = name
    await fn()
    assert.equal(report.providerAttempts, 0)
    report.completed = true
  } catch (e) {
    report.completed = false
    report.error = { phase, type: e.name, code: e.code, location: e.stack?.split('\n').find(x=>x.includes('/benchmark/'))?.split('/benchmark/').pop() }
    console.error(report.error)
    process.exitCode = 1
  } finally {
    await new Promise(resolve => server.close(resolve))
    const where = { organizationId: { in: fixtures } }
    try {
      await db.$transaction([
        ...['notification','incidentImpact','auditEvent','timelineEvent','job','idempotencyRequest','ticket','incident',
          'membership','user','area','service'].map(model => db[model].deleteMany({ where })),
        db.organization.deleteMany({ where: { id: where.organizationId } })
      ])
      report.cleaned = await db.organization.count({ where: { id: where.organizationId } }) === 0
    } catch { report.cleaned = false; process.exitCode = 1 }
    await db.$disconnect()
    await mkdir('docs/benchmarks', { recursive: true })
    report.finished = new Date().toISOString()
    const path = 'docs/benchmarks/' + name + '-' + Date.parse(report.started) + '.json'
    await writeFile(path, JSON.stringify(report) + '\n', { flag: 'wx' })
    console.log(path, { completed: report.completed, cleaned: report.cleaned })
  }
}

// Create only synthetic identities and memberships. Tickets, jobs, incidents and notices go through the app.
export async function fixture(groups) {
  const slug = randomUUID(), password = randomUUID(), passwordHash = await hash(password, 4)
  const { id: organizationId } = await db.organization.create({ data: { slug, name: 'Synthetic benchmark', industry: 'Synthetic demo' } })
  fixtures.push(organizationId)
  const where = { organizationId }
  const { id: serviceId } = await db.service.create({ data: { ...where, name: 'Broadband' } })
  // Authenticate fixture users via the real password service and cookie issuer before timing.
  const auth = authService(db), session = sessions(db, config, false)
  async function person(role, areaId) {
    const email = randomUUID() + '@example.org'
    const { id } = await db.user.create({ data: { ...where, displayName: 'Synthetic member', role, emailNormalized: email, passwordHash } })
    const account = await auth.signIn({ email, slug, password })
    const client = { id }
    await session.issue({
      cookie(name, value) { client.cookie = name + '=' + value },
      status() { return this }, json() {}
    }, account)
    if (areaId) client.membershipId = (await db.membership.create({ data: { ...where, customerId:id, serviceId, areaId } })).id
    return client
  }
  const customers = []
  for (const [index,size] of groups.entries()) {
    const area = await db.area.create({ data: { ...where, name:'Zone '+index, code:'Z'+index } })
    for (let n=0; n<size; n++) customers.push(await person('CUSTOMER', area.id))
  }
  return { where, customers, manager: await person('MANAGER'), agents: [await person('AGENT'), await person('AGENT')] }
}

export async function post(actor, path, body = {}, key = randomUUID()) {
  const start = performance.now()
  const response = await fetch(origin + '/api/v1/' + path, {
    method:'POST', redirect:'error', signal: AbortSignal.timeout(15000),
    headers: { Origin: origin, Cookie: actor.cookie, 'Content-Type':'application/json', 'Idempotency-Key':key },
    body: JSON.stringify(body)
  })
  const json = await response.json()
  const ms = performance.now()-start
  return { status: response.status, ms, data: json.data }
}
export function submit(customer, subject, key) {
  return post(customer, 'tickets', { membershipId:customer.membershipId, subject,
    description:'This began early this morning.' }, key)
}

// Same claim and completion logic and idle interval as the app, limited to the new fixture tenant.
export async function working(where, action) {
  let stop = false
  async function lane() {
    while (!stop) if (!await processOneJob(db, local, 60000, where.organizationId)) await wait(1500)
  }
  const running = Promise.all([lane(),lane()]).catch(() => { stop = true })
  try {
    await action()
    const deadline = performance.now()+30000
    while (await db.job.count({ where: { ...where, status: { in:['PENDING','RUNNING'] } } })) {
      assert.ok(!stop && performance.now()<deadline)
      await wait(100)
    }
    assert.ok(!stop)
  } finally { stop = true; await running }
}
export async function jobs(where) {
  const tickets = await db.ticket.findMany({ where, select:{ id:true, createdAt:true, classificationSource:true, needsReview:true } })
  const rows = await db.job.findMany({ where, orderBy:{createdAt:'asc'} })
  const created = new Map(tickets.map(t => [t.id,t.createdAt]))
  const latency = rows.filter(r=>r.status==='DONE').map(r=>r.updatedAt-created.get(r.ticketId))
  return { tickets:tickets.length, total:rows.length, done:latency.length, failed:rows.filter(r=>r.status==='FAILED').length,
    rules:tickets.filter(t=>t.classificationSource==='RULES').length, review:tickets.filter(t=>t.needsReview).length,
    attempts:rows.map(r=>r.attempts), latency, summary: stats(latency) }
}
