// Manual Windows verification only. No server poller, external test runner or credentials on disk.
import { randomBytes, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { createApp } from '../apps/api/dist/app.js'
import { database, probe } from '../apps/api/dist/db/client.js'
import { localDatabase, processing } from '../apps/api/dist/config/env.js'
import { processOneJob } from '../apps/api/dist/jobs/processor.js'
import { classifier } from '../apps/api/dist/ai/classifier.js'

const live = process.argv[2] === '--live'
const models = { GEMINI: 'gemini-3.1-flash-lite', GROQ: 'openai/gpt-oss-20b' }
const keys = live ? { GEMINI: process.env.GEMINI_API_KEY?.trim(), GROQ: process.env.GROQ_API_KEY?.trim() } : {}
for (const name of ['GEMINI_API_KEY','GROQ_API_KEY','DATABASE_URL','DEBUG','NODE_DEBUG']) delete process.env[name]
const result = { date: new Date().toISOString(), mode: live ? 'live' : 'offline', attempts: [], tickets: [] }
const dir = join(process.env.LOCALAPPDATA, 'ResolveAI', 'verification')
const label = { RULES: 'Local rules', GEMINI: 'Gemini AI', GROQ: 'Groq AI' }
const sent = new Set()
let db, browser, server, organizationId, stage = 'preflight'
const check = condition => { if (!condition) throw new Error('Verification check failed') }

function providerCheck(index) {
  const config = processing.parse({
    AI_ENABLED: String(live && index < 2),
    GEMINI_API_KEY: keys.GEMINI, GEMINI_MODEL: models.GEMINI,
    GROQ_API_KEY: index === 1 ? keys.GROQ : undefined, GROQ_MODEL: models.GROQ
  })
  let attempt
  const classify = classifier(config, async (url, init) => {
    const provider = url === 'https://api.groq.com/openai/v1/chat/completions' ? 'GROQ' : 'GEMINI'
    const injected = index === 1 && provider === 'GEMINI'
    attempt = { provider, mode: injected ? 'injected-invalid-evidence' : 'live' }
    result.attempts.push(attempt)
    if (injected) {
      // Force local rejection of a fabricated quote without using another Gemini request.
      const invalid = { category: 'CONNECTIVITY', urgency: 'MEDIUM', summary: 'Connection issue',
        evidence: ['phrase absent from input'], needsReview: false }
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(invalid) }] } }] })
    }
    check(live && index < 2 && !sent.has(provider))
    check(provider === 'GROQ' || url === 'https://generativelanguage.googleapis.com/v1beta/models/' + models.GEMINI + ':generateContent')
    sent.add(provider)
    attempt.requested = models[provider]
    const response = await fetch(url, init)
    attempt.http = response.status
    if (!response.ok) return response
    const data = await response.json()
    const actual = provider === 'GEMINI' ? data.modelVersion : data.model
    attempt.reported = typeof actual === 'string' && /^(?:gemini-|openai\/gpt-oss-)[a-z0-9.-]{1,64}$/i.test(actual)
      && !Object.values(keys).some(key => actual.includes(key)) ? actual : null
    return Response.json(data)
  })
  return async (...args) => {
    // The isolated CLI processes one job at a time. Retain only classifier timing fields.
    const previous = console.info
    console.info = message => {
      try {
        const { provider, status, elapsedMs } = JSON.parse(message)
        if (attempt && provider === attempt.provider && /^(ok|http_\d{3}|invalid_response|network|timeout)$/.test(status)
          && Number.isSafeInteger(elapsedMs)) Object.assign(attempt, { status, elapsedMs })
      } catch {}
    }
    try { return await classify(...args) } finally { console.info = previous }
  }
}

async function run() {
  check(!process.env.CI && process.env.NODE_ENV === 'development')
  if (live) check(keys.GEMINI && keys.GROQ && !keys.GEMINI.startsWith('gsk_') && keys.GROQ.startsWith('gsk_')
    && !/\s/.test(keys.GEMINI + keys.GROQ))
  db = database(localDatabase(process.env.TEST_DATABASE_URL, 'resolveai_test'))
  delete process.env.TEST_DATABASE_URL
  await probe(db)()
  const { chromium } = createRequire(import.meta.url)(join(dir, 'node_modules', 'playwright-core'))
  browser = await chromium.launch({ channel: 'msedge', headless: true })
  const config = { APP_ORIGIN: '', JWT_SECRET: randomBytes(32).toString('hex'), JWT_ISSUER: 'local', JWT_AUDIENCE: 'check' }
  server = createApp(probe(db), false, 120, { db, config }, true).listen(0, '127.0.0.1')
  await once(server, 'listening')
  config.APP_ORIGIN = 'http://127.0.0.1:' + server.address().port
  const origin = config.APP_ORIGIN
  const page = await browser.newPage()
  page.setDefaultTimeout(8000)
  // The normal authenticated HTTP API creates every account and ticket.
  async function api(client, path, body) {
    const response = await client.fetch(origin + '/api/v1/' + path, {
      method: body ? 'POST' : 'GET', data: body, headers: { Origin: origin, 'Idempotency-Key': randomUUID() }
    })
    check(response.ok())
    return (await response.json()).data
  }
  stage = 'synthetic workspace'
  const slug = 'verify-' + randomUUID()
  const account = n => ({ displayName: 'Synthetic User ' + n, email: 'user' + n + '@example.org', password: randomUUID() })
  const admin = page.request
  const owner = await api(admin, 'auth/register-organization', { slug, name: 'Synthetic provider check', ...account(0) })
  organizationId = (await db.organization.findUniqueOrThrow({ where: { slug, users: { some: { id: owner.id } } } })).id
  const serviceId = (await api(admin, 'services', { name: 'Broadband' })).id
  const areaId = (await api(admin, 'areas', { name: 'North Zone', code: 'N' })).id
  await page.goto(origin + '/app/tickets')
  await page.locator('.queue-row, .empty').first().waitFor()
  const subjects = ['Internet stopped working', 'No internet at home', 'I cannot connect to the internet']
  for (const [index, subject] of subjects.entries()) {
    stage = 'customer ' + (index + 1)
    const context = await browser.newContext()
    const client = context.request
    await api(client, 'auth/register-customer/' + slug, { ...account(index + 1), serviceId, areaId })
    const membershipId = (await api(client, 'me/memberships'))[0].id
    const { id } = await api(client, 'tickets', { membershipId, subject, description: 'My broadband has no internet since this morning.' })
    await context.close()
    stage = 'worker ' + (index + 1)
    check(await processOneJob(db, providerCheck(index), 60000, organizationId))
    const ticket = await api(admin, 'tickets/' + id)
    const source = ticket.classificationSource
    check(Object.hasOwn(label, source))
    const row = { source, category: ticket.category, state: ticket.classificationState, indicator: false }
    result.tickets.push(row)
    stage = 'staff indicator ' + (index + 1)
    await page.goto(origin + '/app/tickets/' + id)
    await page.locator('.triage .progress').filter({ hasText: label[source] }).waitFor()
    row.indicator = true
    if (index < 2) check((await api(admin, 'incidents')).length === 0)
  }
  stage = 'incident correlation'
  const incidents = await api(admin, 'incidents')
  result.candidates = incidents.filter(i => i.status === 'CANDIDATE').length
  if (incidents.length === 1) {
    const incident = await api(admin, 'incidents/' + incidents[0].id)
    result.reporters = incident.reporters
    result.linked = incident.reports.length
  }
  result.correlated = result.candidates === 1 && result.reporters === 3 && result.linked === 3
  const expected = live ? ['GEMINI','GROQ','RULES'] : ['RULES','RULES','RULES']
  result.expectedSources = result.tickets.every((r,i) => r.source === expected[i])
  if (live) result.invalidEvidenceRejected = result.attempts[1]?.mode === 'injected-invalid-evidence'
    && result.attempts[1]?.status === 'invalid_response'
  result.passed = result.correlated && result.expectedSources && (!live || result.invalidEvidenceRejected)
}

async function cleanup() {
  await browser?.close()
  server?.close()
  if (!organizationId) return
  const where = { organizationId }
  await db.$transaction([
    db.notification.deleteMany({ where }), db.incidentImpact.deleteMany({ where }),
    db.auditEvent.deleteMany({ where }), db.timelineEvent.deleteMany({ where }), db.job.deleteMany({ where }),
    db.idempotencyRequest.deleteMany({ where }), db.ticket.deleteMany({ where }), db.incident.deleteMany({ where }),
    db.membership.deleteMany({ where }), db.user.deleteMany({ where }), db.area.deleteMany({ where }),
    db.service.deleteMany({ where }), db.organization.delete({ where: { id: organizationId } })
  ])
}
// Silence normal request diagnostics in this one-shot process. Output only the fixed report below.
console.info = () => {}
try {
  await run()
} catch {
  result.failedStage = stage
  result.passed = false
} finally {
  try { await cleanup(); result.cleanup = true } catch { result.cleanup = false; result.passed = false }
  await db?.$disconnect()
}
result.hostedRequests = sent.size
const safe = JSON.stringify(result, null, 2)
console.log(safe)
await writeFile(join(dir, result.mode + '-' + Date.now() + '.json'), safe, { flag: 'wx' })
if (!result.passed) process.exitCode = 1
