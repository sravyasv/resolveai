import type { Router, RequestHandler } from 'express'
import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { actor, allow, throttle } from '../../middleware/http.js'
import { detail, list } from './queries.js'
import { prepare, replay, submit } from './submission.js'
import { act } from './actions.js'
import { reviewTicket } from './classification.js'

export function ticketRoutes(api: Router, db: PrismaClient, protectedRoute: RequestHandler[]) {
  const customer = allow('CUSTOMER')
  const staff = allow('AGENT', 'MANAGER', 'ADMIN')
  api.post('/tickets/:id/review-classification', ...protectedRoute, allow('MANAGER','ADMIN'), async (req, res) => {
    res.json({ data: await reviewTicket(db, actor(res), z.uuid().parse(req.params.id), req.body, res.locals.requestId) })
  })
  api.post('/tickets', ...protectedRoute, customer, async (req, res, next) => {
    const input = prepare(actor(res), req.get('Idempotency-Key'), req.body)
    const existing = await replay(db, input)
    if (existing) {
      res.json({ data: existing })
      return
    }
    res.locals.submission = input
    next()
  }, throttle(10, 10, true), async (_req, res) => {
    const { status, ticket } = await submit(db, res.locals.submission)
    res.status(status).json({ data: ticket })
  })

  for (const [path, role] of [['/tickets', staff], ['/me/tickets', customer]] as const) {
    api.get(path, ...protectedRoute, role, async (req, res) => {
      res.json(await list(db, actor(res), req.query))
    })
    api.get(path + '/:id', ...protectedRoute, role, async (req, res) => {
      z.strictObject({}).parse(req.query)
      res.json({ data: await detail(db, actor(res), z.uuid().parse(req.params.id)) })
    })
  }
  for (const [action, role] of Object.entries({
    claim: allow('AGENT'), assign: allow('MANAGER', 'ADMIN'), start: staff,
    'request-confirmation': staff, notes: staff, confirm: customer, reopen: customer
  })) {
    const prefix = ['confirm','reopen'].includes(action) ? '/me/tickets/' : '/tickets/'
    api.post(prefix + ':id/' + action, ...protectedRoute, role, async (req, res) => {
      const id = z.uuid().parse(req.params.id)
      res.json({ data: await act(db, actor(res), id, action, req.body, res.locals.requestId) })
    })
  }
}
