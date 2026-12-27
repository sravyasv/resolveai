import type { PrismaClient } from '@prisma/client'
import { setTimeout as pause } from 'node:timers/promises'
import { classifier } from '../ai/classifier.js'
import type { Classifier } from '../ai/report.js'
import type { Processing } from '../config/env.js'
import { claim, fail, finish, pendingInput } from './repository.js'

export async function processOneJob(db: PrismaClient, classify: Classifier, leaseMs: number, organizationId?: string) {
  const job = await claim(db, leaseMs, organizationId)
  if (!job) return false
  try {
    const input = await pendingInput(db, job)
    const result = input ? await classify(input.subject + ' — ' + input.description, input.customer.displayName) : null
    await finish(db, job, result)
  } catch {
    console.warn('Classification job failed. Checking retry budget.')
    await fail(db, job)
  }
  return true
}

export function startWorker(db: PrismaClient, config: Processing) {
  const classify = classifier(config)
  const stop = new AbortController()
  async function lane() {
    while (!stop.signal.aborted) {
      try {
        if (await processOneJob(db, classify, config.JOB_LEASE_MS)) continue
      } catch {
        console.warn('Worker database operation failed. Will poll again.')
      }
      await pause(1500, undefined, { signal: stop.signal }).catch(() => {})
    }
  }
  const running = Array.from({ length: config.WORKER_ENABLED ? config.WORKER_CONCURRENCY : 0 }, lane)
  return async () => {
    stop.abort()
    await Promise.all(running)
  }
}
