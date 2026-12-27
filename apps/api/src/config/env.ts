import { z } from 'zod'

const databaseUrl = z.url({ protocol: /^postgres(ql)?$/ }).refine(value => {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  return !!url.hostname && url.pathname.length > 1 && !value.includes('REPLACE_ME')
})

const flag = z.enum(['true','false']).transform(value => value === 'true')
export const processing = z.object({
  AI_ENABLED: flag.default(false),
  GEMINI_API_KEY: z.string().trim().default(''),
  GEMINI_MODEL: z.string().trim().default(''),
  GROQ_API_KEY: z.string().trim().default(''),
  GROQ_MODEL: z.string().trim().default(''),
  AI_TIMEOUT_MS: z.coerce.number().int().min(1).max(8000).default(8000),
  WORKER_ENABLED: flag.default(true),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(2),
  JOB_LEASE_MS: z.coerce.number().int().min(25000).max(300000).default(60000)
})
export type Processing = z.infer<typeof processing>

export const environment = processing.extend({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: databaseUrl,
  DEMO_SEED: flag.default(false),
  LOCAL_CONTAINER: flag.default(false),
  APP_ORIGIN: z.url({ protocol: /^https?$/ }).refine(v => URL.canParse(v) && new URL(v).origin === v),
  JWT_SECRET: z.string().regex(/^[a-f0-9]{64}$/i).refine(v => new Set(v.toLowerCase()).size >= 10),
  JWT_ISSUER: z.string().trim().min(1).default('resolveai'),
  JWT_AUDIENCE: z.string().trim().min(1).default('resolveai-web')
}).superRefine((v, ctx) => {
  function invalid(field: string) {
    ctx.addIssue({ code: 'custom', path: [field], message: 'Unsafe runtime configuration' })
  }
  if (v.LOCAL_CONTAINER && (v.NODE_ENV !== 'development' || v.APP_ORIGIN !== 'http://localhost:4000'))
    invalid('LOCAL_CONTAINER')
  if (v.NODE_ENV !== 'production') return
  if (!v.APP_ORIGIN.startsWith('https://')) invalid('APP_ORIGIN')
  if (v.DEMO_SEED) invalid('DEMO_SEED')
  if (!URL.canParse(v.DATABASE_URL)) return
  const url = new URL(v.DATABASE_URL)
  const params = url.searchParams
  if (!url.username || !url.password || url.hash || ['/resolveai_test', '/resolveai_dev'].includes(url.pathname)
      || params.getAll('sslmode').join() !== 'require' || params.getAll('sslaccept').join() !== 'strict')
    invalid('DATABASE_URL')
})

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
