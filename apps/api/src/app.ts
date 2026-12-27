import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import express, { type Response, type ErrorRequestHandler } from 'express'
import helmet from 'helmet'
import { rateLimit } from 'express-rate-limit'
import { routes, type ApiOptions } from './modules/routes.js'
import { mapError } from './middleware/http.js'
import type { ApiError, HealthResponse } from '@resolveai/shared'

const web = fileURLToPath(new URL('../../web/dist/', import.meta.url))

function fail(res: Response, status: number, code: string, message: string) {
  res.locals.errorCode = code
  res.status(status).json({
    error: { code, message, requestId: res.locals.requestId, details: [] }
  } satisfies ApiError)
}

export function createApp(checkDatabase: () => Promise<void>, production = false, limit = 120, api?: ApiOptions,
  serveWeb = production) {
  const app = express()
  // No verified proxy chain. Ignore client-supplied forwarding metadata, including in IP limits.
  app.set('trust proxy', false)
  app.use((req, _res, next) => {
    delete req.headers.forwarded
    delete req.headers['x-forwarded-for']
    next()
  })
  app.use(helmet({ strictTransportSecurity: production, contentSecurityPolicy: {
    directives: { 'upgrade-insecure-requests': production ? [] : null, 'frame-ancestors': ["'none'"],
      'form-action': ["'self'"], 'connect-src': ["'self'"], 'font-src': ["'self'"] }
  }}))
  app.use((req, res, next) => {
    const requestId = randomUUID()
    res.locals.requestId = requestId
    res.set('X-Request-Id', requestId)
    const start = performance.now()
    res.on('finish', () => console.info(JSON.stringify({
      requestId, route: req.route?.path ?? 'unmatched', status: res.statusCode, code: res.locals.errorCode,
      durationMs: Math.round(performance.now() - start)
    })))
    next()
  })
  app.use('/health', rateLimit({
    windowMs: 60_000, limit, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (_req, res) => fail(res, 429, 'RATE_LIMITED', 'Try again later.')
  }))
  app.get('/health/live', (_req, res) => {
    res.set('Cache-Control', 'no-store').json({ data: { status: 'live' } } satisfies HealthResponse)
  })
  let pending: Promise<void> | undefined
  app.get('/health/ready', async (_req, res) => {
    res.set('Cache-Control', 'no-store')
    const timeout = AbortSignal.timeout(3000)
    try {
      pending ??= checkDatabase().finally(() => { pending = undefined })
      await Promise.race([pending, new Promise((_, reject) => {
        timeout.onabort = () => reject(new Error('Timeout'))
      })])
      res.json({ data: { status: 'ready' } } satisfies HealthResponse)
    } catch {
      fail(res, 503, 'DATABASE_UNAVAILABLE', 'Database is unavailable.')
    }
  })
  if (api) app.use('/api/v1', routes(api, production))
  const missing = (res: Response) => fail(res, 404, 'NOT_FOUND', 'Route not found.')
  app.use(['/api', '/health'], (_req, res) => missing(res))
  if (serveWeb) {
    app.use('/assets', express.static(web + 'assets', { immutable: true, maxAge: '1y' }))
    app.get('/{*path}', (req, res) => {
      if (!req.accepts('html') || req.path.startsWith('/assets/')) return missing(res)
      res.set('Cache-Control', 'no-cache').sendFile(web + 'index.html')
    })
  }
  app.use((_req, res) => missing(res))
  const errors: ErrorRequestHandler = (_error, _req, res, _next) => {
    if (res.headersSent) return res.end()
    const error = mapError(_error)
    fail(res, error.status, error.code, error.message)
  }
  app.use(errors)
  return app
}
