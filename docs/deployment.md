# ResolveAI on Neon and Render

This runbook is for a future authorized demonstration. Creating a Render service starts a deploy. Stop before provisioning until authorized. Use only free plans with no payments or automatic upgrades. Keep the repository private and use fictional data. The web service itself will be public.

## 1. Prepare Neon

1. On [Neon Free](https://neon.com/docs/introduction/plans), create a dedicated PostgreSQL 16 project near the planned Render region. Create an empty database named `resolveai` owned by the project's migration owner. In **Connect**, select the correct branch, database and owner. Disable connection pooling to get the [direct hostname](https://neon.com/docs/connect/connection-pooling). Keep the owner password in a password manager.
2. For Prisma 6 use this URL format privately. Replace all angle-bracket fields and percent-encode the username and password components. Use the direct endpoint for both roles with a small application pool for this single instance. Never put either URL in source or shell history.

```text
postgresql://<role>:<encoded-password>@<direct-host>/resolveai?sslmode=require&sslaccept=strict&connection_limit=5&connect_timeout=15
```

3. From a clean checkout of the green commit, with Node 22 and a fresh private PowerShell session at the repository root, run the following once. Confirm the owner URL points to the intended empty database before applying SQL. Use a backup and review pending SQL before subsequent upgrades. The runtime image excludes the Prisma CLI.

```powershell
npm.cmd ci
if ($LASTEXITCODE) { throw 'Install failed' }
npm.cmd run db:generate
if ($LASTEXITCODE) { throw 'Client generation failed' }
$uri = Read-Host 'Direct Neon owner URL' -AsSecureString
try {
  $env:DATABASE_URL = [System.Net.NetworkCredential]::new('', $uri).Password
  $target = [uri]$env:DATABASE_URL
  if ($target.Host -notlike '*.neon.tech' -or $target.Host -like '*-pooler.*' -or $target.AbsolutePath -ne '/resolveai') { throw 'Check target' }
  npm.cmd run db:deploy
  if ($LASTEXITCODE) { throw 'Migration failed' }
  .\node_modules\.bin\prisma.cmd migrate status --schema apps/api/prisma/schema.prisma
  if ($LASTEXITCODE) { throw 'Check migration state' }
} finally {
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
  $uri.Dispose()
  Remove-Variable target -ErrorAction SilentlyContinue
}
```

4. Create a separate [SQL role](https://neon.com/docs/manage/roles) for the runtime. In a trusted [psql](https://www.postgresql.org/docs/16/app-psql.html) session, connect as the owner using the direct hostname and password prompt. Use an up-to-date CA bundle for verify-full. Replace the placeholders. Run the statements once, stopping on any error. Use a fresh random password at the hidden runtime password prompts.

```sh
psql -W "host=<direct-host> dbname=resolveai user=<owner> sslmode=verify-full sslrootcert=<path-to-ca-bundle>"
```

```sql
\set ON_ERROR_STOP on
CREATE ROLE resolveai_app LOGIN;
\password resolveai_app
GRANT CONNECT ON DATABASE resolveai TO resolveai_app;
GRANT USAGE ON SCHEMA public TO resolveai_app;
GRANT SELECT, INSERT, UPDATE ON TABLE
  public.organizations, public.users, public.staff_invites, public.services,
  public.areas, public.memberships, public.incidents, public.tickets,
  public.incident_impacts, public.timeline_events, public.notifications,
  public.audit_events, public.idempotency_requests, public.jobs TO resolveai_app;
\q
```

Keep owner credentials off Render. The current schema uses UUIDs. Review grants for any future schema changes.

## 2. Configure one Render web service

Use [New → Web Service](https://render.com/docs/web-services), connect only the private ResolveAI repository and select `main` at the verified commit. Choose **Free**, **Docker**, the nearby region and **Auto-Deploy Off**. Leave Root Directory empty. Set Dockerfile Path to `./Dockerfile` and Docker Build Context to `.`. Set Health Check Path to `/health/live`. No disk, separate worker, static site or additional database is required.

Leave build, pre-deploy and Docker Command overrides blank. [Render builds the Dockerfile](https://render.com/docs/docker). Its build stage runs `npm ci --no-audit --no-fund` and `npm run db:generate && npm run build`. Startup uses `node apps/api/dist/server.js` as user `node`. Do not add secret build arguments.

Set server environment variables under **Environment** before creation. Use a password manager to generate 64 independent random hexadecimal characters for the session secret. Replace placeholders privately.

```text
NODE_ENV=production
PORT=10000
APP_ORIGIN=https://<assigned-service-hostname>
DATABASE_URL=<direct URL above with role resolveai_app and its own password>
JWT_SECRET=<64 random hex characters>
JWT_ISSUER=resolveai
JWT_AUDIENCE=resolveai-web
WORKER_ENABLED=true
WORKER_CONCURRENCY=2
JOB_LEASE_MS=60000
AI_ENABLED=false
AI_TIMEOUT_MS=8000
```

Use the exact Render HTTPS origin without a trailing slash. If the assigned hostname differs from the proposed name, correct APP_ORIGIN and redeploy before signing in. Leave GEMINI_API_KEY, GEMINI_MODEL, GROQ_API_KEY, GROQ_MODEL, TEST_DATABASE_URL, LOCAL_CONTAINER, DEMO_SEED and DEMO_PASSWORD unset. No AI account is required. Never run tests, benchmarks, resets or fixture scripts on Neon.

## 3. Initialize and verify the hosted demo

After approval and deployment, verify that `/health/live` and `/health/ready` both return HTTP 200. Confirm the deployed SHA. Readiness checks database connectivity only.

1. Open `/register`, create one fictional organization and save its slug. In Settings create a service and area. The administrator can review incidents directly.
2. Use separate browser profiles or sign out between accounts. Register four fictional customers at `/support/<slug>/register` for that same service and area using unique private passwords. Respect signup throttling. The default limit is five signups per hour per IP, which can be shared behind a proxy.
3. Submit the three [walkthrough complaints](demo.md) from three different customers within 30 minutes. Wait for Local rules classification. Review and confirm the candidate as administrator. Check that the fourth customer received an in-app notice without submitting a report.
4. Investigate, publish an update and resolve. Confirm recovery as one reporter and reopen as another. Verify the timeline, dashboard, audit history and logout. The [local seed](demo.md) is restricted to loopback `resolveai_dev`. Hosted data must come through the application.

[Render Free](https://render.com/docs/free) sleeps after 15 idle minutes and shares 750 free hours per workspace per month. [Neon Free](https://neon.com/docs/introduction/plans) includes 100 CU-hours per project monthly and suspends compute after five idle minutes. Worker polling can keep Neon awake. Render sleep pauses job processing until a request wakes the service. Monitor both quotas and stop before exhausting them. This setup cannot guarantee continuous service.
