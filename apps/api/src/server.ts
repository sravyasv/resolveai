import { createApp } from './app.js'
import { environment } from './config/env.js'
import { database, probe } from './db/client.js'

const parsed = environment.safeParse(process.env)
if (!parsed.success) {
  console.error('Invalid settings:', parsed.error.issues.map(issue => issue.path.join('.')))
  process.exit(1)
}
const { DATABASE_URL, PORT, NODE_ENV } = parsed.data
const db = database(DATABASE_URL)
const production = NODE_ENV === 'production'
const app = createApp(probe(db), production, 120, { db, config: parsed.data })
const server = app.listen(PORT, production ? '0.0.0.0' : '127.0.0.1',
  () => console.info('ResolveAI listening on port', PORT))

function shutdown() {
  const deadline = setTimeout(() => process.exit(1), 10_000)
  deadline.unref()
  server.close(async () => {
    await db.$disconnect()
    clearTimeout(deadline)
  })
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
