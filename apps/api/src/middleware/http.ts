import type { RequestHandler, Response } from 'express'
import { rateLimit } from 'express-rate-limit'
import { Prisma, type Role } from '@prisma/client'
import { z } from 'zod'
import type { Session } from '@resolveai/shared'

export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message) }
}
export const missing = () => new HttpError(404, 'NOT_FOUND', 'Resource not found.')
export const unauthorized = () => new HttpError(401, 'UNAUTHENTICATED', 'Please sign in again.')
export const actor = (res: Response): Session & { organizationId: string } => res.locals.actor
export function allow(...roles: Role[]): RequestHandler {
  return (_req, res, next) => {
    if (!roles.includes(actor(res).role)) throw new HttpError(403, 'FORBIDDEN', 'Permission denied.')
    next()
  }
}

export function throttle(limit: number, minutes: number, perUser = false) {
  return rateLimit({
    windowMs: minutes * 60000, limit, standardHeaders: 'draft-7', legacyHeaders: false,
    ...(perUser ? { keyGenerator: (_req, res) => actor(res).id } : {}),
    handler: (_req, _res, next) => next(new HttpError(429, 'RATE_LIMITED', 'Too many requests. Try again later.'))
  })
}

export function mapError(error: unknown) {
  if (error instanceof HttpError) return error
  if (error instanceof z.ZodError || error instanceof URIError ||
      (error instanceof Error && 'status' in error && [400, 413, 415].includes(Number(error.status)))) {
    const field = error instanceof z.ZodError ? error.issues[0]?.path[0] : null
    return new HttpError(400, 'INVALID_INPUT', field ? 'Check the ' + String(field) + ' field.' : 'Invalid request.')
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2025') return missing()
    if (['P2002', 'P2034'].includes(error.code))
      return new HttpError(409, 'CONFLICT', 'This record already exists or has changed.')
  }
  if (error instanceof Prisma.PrismaClientInitializationError ||
      (error instanceof Prisma.PrismaClientKnownRequestError && ['P1001','P1002','P1017','P2024'].includes(error.code)))
    return new HttpError(503, 'DATABASE_UNAVAILABLE', 'Database is unavailable.')
  return new HttpError(500, 'INTERNAL_ERROR', 'Request failed.')
}
