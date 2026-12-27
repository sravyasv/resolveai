import { Router, json } from 'express'
import type { PrismaClient, Role } from '@prisma/client'
import { z } from 'zod'
import type { AuthConfig } from '../config/env.js'
import { actor, allow, HttpError, throttle } from '../middleware/http.js'
import { profile, sessions } from './auth/session.js'
import { authService } from './auth/service.js'
import { setup } from './organizations/setup.js'
import { ticketRoutes } from './tickets/routes.js'
import { incidentRoutes } from './incidents/routes.js'

export type ApiOptions = { db: PrismaClient, config: AuthConfig }
export function routes({ db, config }: ApiOptions, production: boolean) {
  const api = Router()
  const session = sessions(db, config, production)
  const auth = authService(db)
  const org = setup(db)
  const signup = throttle(5, 60)
  const staff: Role[] = ['ADMIN','MANAGER','AGENT']
  const admin = allow('ADMIN')
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (!['GET','HEAD','OPTIONS'].includes(req.method)) {
      if (req.get('origin') !== config.APP_ORIGIN) throw new HttpError(403, 'INVALID_ORIGIN', 'Untrusted origin.')
      z.strictObject({}).parse(req.query)
    }
    next()
  })
  api.use(json({ limit: '32kb', inflate: false }))
  api.get('/public/organizations/:slug', throttle(60, 1), async (req, res) => {
    res.json({ data: await org.portal(req.params.slug) })
  })
  api.post('/auth/register-organization', signup, async (req, res) => {
    await session.issue(res, await auth.register(req.body, res.locals.requestId))
  })
  api.post('/auth/register-customer/:slug', signup, async (req, res) => {
    await session.issue(res, await auth.registerCustomer(req.params.slug, req.body))
  })
  api.post('/auth/login', throttle(10, 15), async (req, res) => {
    await session.issue(res, await auth.signIn(req.body), 200)
  })
  api.post('/auth/invites/accept', throttle(10, 15), async (req, res) => {
    await session.issue(res, await auth.accept(req.body, res.locals.requestId))
  })

  const protectedRoute = [session.authenticate, throttle(120, 1, true)]
  ticketRoutes(api, db, protectedRoute)
  incidentRoutes(api, db, protectedRoute)
  api.post('/auth/logout', ...protectedRoute, (req, res) => {
    z.strictObject({}).parse(req.body ?? {})
    session.clear(res)
  })
  api.get('/auth/me', ...protectedRoute, (_req, res) => { res.json({ data: profile(actor(res)) }) })
  api.get('/organization', ...protectedRoute, allow(...staff), (_req, res) => {
    res.json({ data: actor(res).organization })
  })
  for (const kind of ['services','areas','staff','me/memberships'] as const) {
    const roles = kind === 'staff' ? allow('ADMIN','MANAGER') : kind === 'me/memberships' ? allow('CUSTOMER') : allow(...staff)
    api.get('/' + kind, ...protectedRoute, roles, async (req, res) => {
      const { organizationId, id } = actor(res)
      res.json(await org.list(kind, organizationId, id, req.query))
    })
  }
  for (const kind of ['services','areas','organization'] as const) {
    if (kind !== 'organization') api.post('/' + kind, ...protectedRoute, admin, async (req, res) => {
      const { organizationId, id } = actor(res)
      res.status(201).json({ data: await org.save(kind, organizationId, id, res.locals.requestId, req.body) })
    })
    api.patch(kind === 'organization' ? '/organization' : '/' + kind + '/:id', ...protectedRoute, admin, async (req, res) => {
      const { organizationId, id } = actor(res)
      res.json({ data: await org.save(kind, organizationId, id, res.locals.requestId, req.body, req.params.id) })
    })
  }
  api.post('/staff/invites', ...protectedRoute, admin, throttle(10, 60, true), async (req, res) => {
    const { organizationId, id } = actor(res)
    const { token, expiresAt } = await auth.invite(organizationId, id, req.body, res.locals.requestId)
    res.status(201).json({ data: { inviteUrl: config.APP_ORIGIN + '/invite/' + token, expiresAt } })
  })
  return api
}
