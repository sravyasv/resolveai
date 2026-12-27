import type { PrismaClient } from '@prisma/client'
import type { RequestHandler, Response } from 'express'
import { parse } from 'cookie'
import { SignJWT, jwtVerify } from 'jose'
import { z } from 'zod'
import type { Session } from '@resolveai/shared'
import type { AuthConfig } from '../../config/env.js'
import { unauthorized } from '../../middleware/http.js'

export const brand = { slug: true, name: true, brandColor: true } as const
export const identity = {
  id: true, organizationId: true, displayName: true, role: true, organization: { select: brand }
} as const
type Account = Session & { organizationId: string }
export function profile({ id, displayName, role, organization }: Account): Session {
  return { id, displayName, role, organization }
}

export function sessions(db: PrismaClient, config: AuthConfig, production: boolean) {
  const key = Buffer.from(config.JWT_SECRET, 'hex')
  const issuer = config.JWT_ISSUER
  const audience = config.JWT_AUDIENCE
  const cookie = { httpOnly: true, secure: production, sameSite: 'lax', path: '/' } as const
  const name = 'resolveai_session'

  const authenticate: RequestHandler = async (req, res, next) => {
    const token = parse(req.headers.cookie ?? '')[name]
    if (!token) throw unauthorized()
    let claims
    try {
      const { payload } = await jwtVerify(token, key, {
        algorithms: ['HS256'], issuer, audience, requiredClaims: ['exp','iat'], maxTokenAge: '2h'
      })
      claims = z.object({ sub: z.uuid(), org: z.uuid() }).parse(payload)
    } catch { throw unauthorized() }

    const user = await db.user.findFirst({
      where: { id: claims.sub, organizationId: claims.org, active: true }, select: identity
    })
    if (!user) throw unauthorized()
    res.locals.actor = user
    next()
  }

  async function issue(res: Response, account: Account, status = 201) {
    const token = await new SignJWT({ org: account.organizationId })
      .setProtectedHeader({ alg: 'HS256' }).setSubject(account.id)
      .setIssuer(issuer).setAudience(audience).setIssuedAt().setExpirationTime('2h').sign(key)
    res.cookie(name, token, { ...cookie, maxAge: 7200000 })
    res.status(status).json({ data: profile(account) })
  }
  function clear(res: Response) {
    res.clearCookie(name, cookie).sendStatus(204)
  }
  return { issue, authenticate, clear }
}
