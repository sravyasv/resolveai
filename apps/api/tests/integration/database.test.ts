import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, expect, it } from 'vitest'
import { createApp } from '../../src/app.js'
import { localDatabase } from '../../src/config/env.js'
import { database, probe } from '../../src/db/client.js'

const db = database(localDatabase(process.env.TEST_DATABASE_URL, 'resolveai_test'))
afterAll(() => db.$disconnect())

it('reports readiness from PostgreSQL', async () => {
  await request(createApp(probe(db))).get('/health/ready').expect(200, { data: { status: 'ready' } })
})

it('rejects membership across organizations', async () => {
  await expect(db.$transaction(async tx => {
    const org = () => tx.organization.create({ data: { name: 'Test', slug: randomUUID() } })
    const { id: organizationId } = await org()
    const other = await org()
    const customer = await tx.user.create({ data: {
      organizationId, role: 'CUSTOMER', displayName: 'Fixture',
      emailNormalized: 'fixture@test.example', passwordHash: 'disabled'
    } })
    const area = await tx.area.create({ data: { organizationId, name: 'Area', code: 'A' } })
    const service = await tx.service.create({ data: { organizationId: other.id, name: 'Water' } })
    await tx.membership.create({ data: {
      organizationId, areaId: area.id, serviceId: service.id, customerId: customer.id
    } })
  })).rejects.toMatchObject({ code: 'P2003' })
})

it('allows history but enforces a single active incident', async () => {
  await expect(db.$transaction(async tx => {
    const { id: organizationId } = await tx.organization.create({ data: { name: 'Test', slug: randomUUID() } })
    const service = await tx.service.create({ data: { organizationId, name: 'Water' } })
    const area = await tx.area.create({ data: { organizationId, name: 'Area', code: 'A' } })
    const data = {
      organizationId, serviceId: service.id, areaId: area.id, category: 'FACILITY' as const,
      title: 'Constraint fixture', firstReportAt: new Date(), lastReportAt: new Date(),
      evidence: {}, correlationRuleVersion: 'v1'
    }
    await tx.incident.create({ data: { ...data, status: 'RESOLVED' } })
    await tx.incident.create({ data: { ...data, status: 'CONFIRMED' } })
    try {
      await tx.incident.create({ data })
    } catch (error) {
      expect(error).toMatchObject({ code: 'P2002' })
      throw new Error('Duplicate blocked')
    }
  })).rejects.toThrow('Duplicate blocked')
})

it('rejects a timeline event without a parent', async () => {
  await expect(db.$transaction(async tx => {
    const org = await tx.organization.create({ data: { name: 'Test', slug: randomUUID() } })
    await tx.timelineEvent.create({ data: {
      organizationId: org.id, eventType: 'TEST', visibility: 'INTERNAL', message: 'Test', metadata: {}
    } })
  })).rejects.toThrow(/exactly_one_parent/)
})
