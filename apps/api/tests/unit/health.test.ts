import request from 'supertest'
import { randomBytes } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { createApp } from '../../src/app.js'
import { environment, localDatabase } from '../../src/config/env.js'

it('keeps liveness independent and sanitizes readiness failures', async () => {
  const check = vi.fn(async () => { throw new Error('private diagnostic') })
  const app = createApp(check)
  await request(app).get('/health/live').expect(200, { data: { status: 'live' } })
  expect(check).not.toHaveBeenCalled()
  const result = await request(app).get('/health/ready').expect(503)
  expect(result.body.error.requestId).toEqual(result.headers['x-request-id'])
  expect(result.body.error.code).toBe('DATABASE_UNAVAILABLE')
  expect(result.text).not.toContain('private diagnostic')
})

it('keeps unknown API and health routes out of the SPA', async () => {
  const app = createApp(async () => {}, true)
  for (const path of ['/api/v1/missing', '/health/missing']) {
    await request(app).get(path).expect(404).expect('Content-Type', /json/)
  }
})

it('limits repeated probes', async () => {
  const app = createApp(async () => {}, false, 1)
  await request(app).get('/health/live').expect(200)
  await request(app).get('/health/live').expect(429).expect('Retry-After', /\d+/)
})

it('blocks unsafe database targets', () => {
  for (const value of ['postgresql://remote/resolveai_test', 'postgresql://localhost/resolveai_dev',
    'postgresql://localhost/resolveai_test?host=remote', undefined]) {
    expect(() => localDatabase(value, 'resolveai_test')).toThrow()
  }
})

it('validates HTTPS, strict database TLS and production isolation without throwing on invalid URLs', () => {
  const db = 'postgresql://user:' + randomBytes(16).toString('hex') + '@db.example/app'
  const production = { NODE_ENV: 'production', JWT_SECRET: randomBytes(32).toString('hex'),
    DATABASE_URL: db + '?sslmode=require&sslaccept=strict', APP_ORIGIN: 'https://app.example' }
  expect(environment.parse(production)).toMatchObject({ AI_ENABLED: false, LOCAL_CONTAINER: false })
  for (const invalid of [{ JWT_SECRET: 'placeholder' }, { APP_ORIGIN: 'http://app.example' },
    { APP_ORIGIN: 'https://app.example/path' }, { DATABASE_URL: 'malformed secret' },
    { DATABASE_URL: db }, { DATABASE_URL: production.DATABASE_URL + '&sslmode=disable' },
    { DATABASE_URL: production.DATABASE_URL.replace('/app?', '/resolveai_test?') },
    { LOCAL_CONTAINER: 'true' }, { DEMO_SEED: 'true' }]) {
    expect(environment.safeParse({ ...production, ...invalid }).success).toBe(false)
  }
})

it('keeps the same probe limit across spoofed forwarding headers and sends restrictive production headers', async () => {
  const app = createApp(async () => {}, true, 1)
  const first = await request(app).get('/health/live').set('X-Forwarded-For', '192.0.2.1').expect(200)
  expect(first.headers['strict-transport-security']).toMatch(/max-age=/)
  expect(first.headers['content-security-policy']).toContain("connect-src 'self'")
  expect(first.headers['x-content-type-options']).toBe('nosniff')
  expect(first.headers['referrer-policy']).toBe('no-referrer')
  await request(app).get('/health/live').set('X-Forwarded-For', '192.0.2.2')
    .set('Forwarded', 'for=192.0.2.3').expect(429).expect('Retry-After', /^\d+$/)
})
