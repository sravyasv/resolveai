import { createApp } from './app.js'
import { environment } from './config/env.js'
import { database, probe } from './db/client.js'
import { startWorker } from './jobs/processor.js'

const parsed = environment.safeParse(process.env)
if (!parsed.success) {
  console.error('Invalid settings:', parsed.error.issues.map(issue => issue.path.join('.')))
  process.exit(1)
}
const { DATABASE_URL, PORT, NODE_ENV } = parsed.data
const db = database(DATABASE_URL)
const production = NODE_ENV === 'production'
const serveWeb = production || parsed.data.LOCAL_CONTAINER
const app = createApp(probe(db), production, 120, { db, config: parsed.data }, serveWeb)
const server = app.listen(PORT, serveWeb ? '0.0.0.0' : '127.0.0.1',
  () => console.info('ResolveAI listening on port', PORT))

const drain = startWorker(db, parsed.data)

let closing = false
async function shutdown() {
  if (closing) return
  closing = true
  const deadline = setTimeout(() => process.exit(1), 25_000)
  try {
    const closed = new Promise<void>(resolve => server.close(() => resolve()))
    await Promise.all([closed, drain()])
  } finally {
    await db.$disconnect()
    clearTimeout(deadline)
  }
  console.info('Shutdown complete')
}
function stop() {
  void shutdown().catch(() => {
    console.error('Shutdown failed')
    process.exitCode = 1
  })
}
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
