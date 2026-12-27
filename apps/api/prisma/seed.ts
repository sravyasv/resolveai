import { hash } from 'bcryptjs'
import { localDatabase } from '../src/config/env.js'
import { database } from '../src/db/client.js'

const password = process.env.DEMO_PASSWORD
if (process.env.DEMO_SEED !== 'true' || process.env.NODE_ENV !== 'development'
    || !password || password.length < 12 || Buffer.byteLength(password) > 72) {
  throw new Error('Require development, DEMO_SEED=true and a local fixture password (12+ characters, max 72 bytes).')
}
const db = database(localDatabase(process.env.DATABASE_URL, 'resolveai_dev'))
const tenants = [
  { slug: 'connectnet', name: 'ConnectNet', service: 'Broadband',
    areas: [['North Zone', 'N', 8, 1], ['South Zone', 'S', 4, 0]] },
  { slug: 'urbanliving', name: 'UrbanLiving', service: 'Water',
    areas: [['Tower B', 'B', 3, 0]] }
] as const

async function seed() {
  const passwordHash = await hash(password!, 12)
  await db.$transaction(async tx => {
    for (const tenant of tenants) {
      const { slug, name } = tenant
      const existing = await tx.organization.findUnique({ where: { slug } })
      if (existing) {
        if (existing.industry !== 'Synthetic demo' || existing.name !== name) throw new Error('Slug in use')
        console.info('Skipping existing synthetic tenant', name)
        continue
      }
      const { id: organizationId } = await tx.organization.create({
        data: { slug, name, industry: 'Synthetic demo' }
      })
      const service = await tx.service.create({ data: { organizationId, name: tenant.service } })
      const account = (label: string) => ({
        organizationId, displayName: 'Synthetic ' + label,
        emailNormalized: label.toLowerCase() + '@' + slug + '.example', passwordHash
      })
      await tx.user.createMany({ data: [
        { ...account('admin'), role: 'ADMIN' }, { ...account('manager'), role: 'MANAGER' },
        { ...account('agent1'), role: 'AGENT' }, { ...account('agent2'), role: 'AGENT' }
      ] })
      for (const [areaName, code, active, inactive] of tenant.areas) {
        const area = await tx.area.create({ data: { organizationId, name: areaName, code } })
        for (let i = 1; i <= active + inactive; i++) {
          const user = await tx.user.create({ data: { ...account(code + i), role: 'CUSTOMER' } })
          await tx.membership.create({ data: {
            organizationId, customerId: user.id, serviceId: service.id, areaId: area.id, active: i <= active
          } })
        }
      }
    }
  })
  console.info('Synthetic seed complete')
}

seed().catch(() => {
  console.error('Seed failed. Check local migrations and reserved demo slugs.')
  process.exitCode = 1
}).finally(() => db.$disconnect())
