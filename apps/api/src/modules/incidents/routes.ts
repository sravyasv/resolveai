import type { PrismaClient } from '@prisma/client'
import type { RequestHandler, Router } from 'express'
import { z } from 'zod'
import { actor, allow } from '../../middleware/http.js'
import { changeIncident } from './actions.js'
import { overview } from './analytics.js'
import { auditHistory, incidents, investigation, notices, markRead, serviceStatus } from './queries.js'

export function incidentRoutes(api: Router, db: PrismaClient, auth: RequestHandler[]) {
  const staff = allow('MANAGER','ADMIN','AGENT')
  const manager = allow('MANAGER','ADMIN')
  const empty = z.strictObject({})
  api.get('/incidents', ...auth, staff, async (req, res) => {
    res.json(await incidents(db, actor(res).organizationId, req.query))
  })
  api.get('/incidents/:id', ...auth, staff, async (req, res) => {
    res.json({ data: await investigation(db, actor(res), z.uuid().parse(req.params.id), req.query) })
  })
  for (const action of ['confirm','dismiss','investigate','notes','resolve']) {
    api.post('/incidents/:id/' + action, ...auth, manager, async (req, res) => {
      res.json({ data: await changeIncident(db, actor(res), z.uuid().parse(req.params.id), action,
        req.body, res.locals.requestId, req.get('Idempotency-Key')) })
    })
  }
  api.get('/me/service-status', ...auth, allow('CUSTOMER'), async (req, res) => {
    empty.parse(req.query)
    res.json({ data: await serviceStatus(db, actor(res)) })
  })
  api.get('/notifications', ...auth, async (req, res) => {
    res.json(await notices(db, actor(res), req.query))
  })
  api.post('/notifications/read-all', ...auth, async (req, res) => {
    empty.parse(req.body ?? {})
    res.json({ data: await markRead(db, actor(res)) })
  })
  api.post('/notifications/:id/read', ...auth, async (req, res) => {
    empty.parse(req.body ?? {})
    res.json({ data: await markRead(db, actor(res), z.uuid().parse(req.params.id)) })
  })
  api.get('/audit', ...auth, manager, async (req, res) => {
    res.json(await auditHistory(db, actor(res).organizationId, req.query))
  })
  api.get('/analytics/overview', ...auth, staff, async (req, res) => {
    const { days } = z.strictObject({ days: z.enum(['7','30']).default('7') }).parse(req.query)
    res.json({ data: await overview(db, actor(res), Number(days)) })
  })
}
