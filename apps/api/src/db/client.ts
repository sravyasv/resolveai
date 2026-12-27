import { PrismaClient } from '@prisma/client'

export function database(url: string) {
  return new PrismaClient({ datasourceUrl: url })
}

export function probe(db: PrismaClient) {
  return async () => {
    await db.$queryRaw`SELECT 1`
  }
}
