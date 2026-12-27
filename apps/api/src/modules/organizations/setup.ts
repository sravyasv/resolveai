import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { audit, label, slug } from '../auth/service.js'
import { brand } from '../auth/session.js'
import { missing } from '../../middleware/http.js'

const option = { id: true, name: true } as const
const item = { ...option, active: true } as const
const zone = { ...item, code: true } as const
const service = z.strictObject({ name: label })
const area = service.extend({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{1,24}$/) })
const patch = service.extend({ active: z.boolean() }).partial().refine(v => Object.keys(v).length > 0)
const settings = service.extend({ brandColor: z.string().regex(/^#[a-f0-9]{6}$/i) })
  .partial().refine(v => Object.keys(v).length > 0)
const paging = z.strictObject({
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
})
export type List = 'services' | 'areas' | 'staff' | 'me/memberships'
export function setup(db: PrismaClient) {
  async function portal(path: unknown) {
    const org = await db.organization.findUnique({ where: { slug: slug.parse(path) }, select: {
      ...brand,
      services: { where: { active: true }, select: option, orderBy: { name: 'asc' } },
      areas: { where: { active: true }, select: option, orderBy: { name: 'asc' } },
      incidents: {
        where: { status: { in: ['CONFIRMED','INVESTIGATING'] } },
        select: { publicNote: true, status: true, service: { select: { name: true } }, area: { select: { name: true } } },
        orderBy: { createdAt: 'desc' }
      }
    } })
    if (!org) throw missing()
    return org
  }

  async function list(kind: List, organizationId: string, customerId: string, query: unknown) {
    const { page, limit } = paging.parse(query)
    const range = { skip: (page - 1) * limit, take: limit, orderBy: { id: 'desc' as const } }
    const where = { organizationId }
    function result<T>([data, total]: [T[], number]) {
      return { data, pagination: { page, limit, total } }
    }
    switch (kind) {
      case 'services': return result(await db.$transaction([
        db.service.findMany({ where, select: item, ...range }), db.service.count({ where })
      ]))
      case 'areas': return result(await db.$transaction([
        db.area.findMany({ where, select: zone, ...range }), db.area.count({ where })
      ]))
      case 'staff': {
        const staff = { organizationId, active: true, role: { not: 'CUSTOMER' as const } }
        return result(await db.$transaction([
          db.user.findMany({ where: staff, select: { id: true, displayName: true, role: true },
            ...range, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }), db.user.count({ where: staff })
        ]))
      }
      case 'me/memberships': {
        const own = { organizationId, customerId, active: true, service: { active: true }, area: { active: true } }
        return result(await db.$transaction([
          db.membership.findMany({ where: own, select: { id: true, service: { select: option }, area: { select: option } },
            ...range }), db.membership.count({ where: own })
        ]))
      }
    }
  }

  function save(kind: 'services' | 'areas' | 'organization', organizationId: string, actorId: string,
    requestId: string, body: unknown, path?: unknown) {
    const id = path === undefined ? undefined : z.uuid().parse(path)
    return db.$transaction(async tx => {
      const record = await write()
      await audit(tx, organizationId, actorId, requestId, id || kind === 'organization' ? 'SETTINGS_UPDATED' : 'SETTINGS_CREATED',
        kind, record.id)
      if (kind === 'organization') {
        return tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: brand })
      }
      return record

      function write() {
        if (kind === 'organization') return tx.organization.update({
          where: { id: organizationId }, data: settings.parse(body), select: { id: true }
        })
        if (kind === 'services') return id
          ? tx.service.update({ where: { id, organizationId }, data: patch.parse(body), select: item })
          : tx.service.create({ data: { organizationId, ...service.parse(body) }, select: item })
        return id
          ? tx.area.update({ where: { id, organizationId }, data: patch.parse(body), select: zone })
          : tx.area.create({ data: { organizationId, ...area.parse(body) }, select: zone })
      }
    })
  }
  return { list, save, portal }
}
