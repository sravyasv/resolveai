import request from 'supertest'
import { expect, it, vi } from 'vitest'
import { createApp } from '../../src/app.js'
import { localDatabase } from '../../src/config/env.js'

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
