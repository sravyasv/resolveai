import { execFileSync } from 'node:child_process'
import { localDatabase } from '../src/config/env.js'

const url = localDatabase(process.env.TEST_DATABASE_URL, 'resolveai_test')
execFileSync(process.execPath, [
  'node_modules/prisma/build/index.js', 'migrate', 'deploy', '--schema', 'apps/api/prisma/schema.prisma'
], { stdio: 'inherit', env: { ...process.env, DATABASE_URL: url } })
