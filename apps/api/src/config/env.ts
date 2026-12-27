import { z } from 'zod'

const databaseUrl = z.url({ protocol: /^postgres(ql)?$/ }).refine(value => {
  const url = new URL(value)
  return !!url.hostname && url.pathname.length > 1 && !value.includes('REPLACE_ME')
})

export const environment = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: databaseUrl,
  APP_ORIGIN: z.url({ protocol: /^https?$/ }).refine(v => URL.canParse(v) && new URL(v).origin === v),
  JWT_SECRET: z.string().regex(/^[a-f0-9]{64}$/i).refine(v => new Set(v.toLowerCase()).size >= 10),
  JWT_ISSUER: z.string().trim().min(1).default('resolveai'),
  JWT_AUDIENCE: z.string().trim().min(1).default('resolveai-web')
}).refine(v => v.NODE_ENV !== 'production' || v.APP_ORIGIN.startsWith('https://'), { path: ['APP_ORIGIN'] })

export type AuthConfig = Pick<z.infer<typeof environment>,
  'APP_ORIGIN' | 'JWT_SECRET' | 'JWT_ISSUER' | 'JWT_AUDIENCE'>

export function localDatabase(value: string | undefined, name: 'resolveai_dev' | 'resolveai_test') {
  const result = databaseUrl.safeParse(value)
  if (result.success && process.env.NODE_ENV !== 'production') {
    const url = new URL(result.data)
    if (['localhost', '127.0.0.1'].includes(url.hostname) && url.pathname === '/' + name
        && !url.search && !url.hash) return result.data
  }
  throw new Error('Expected a dedicated local ' + name + ' database without connection options')
}
