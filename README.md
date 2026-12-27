# ResolveAI · Phase 3

ResolveAI supports individual complaint tracking through customer-confirmed recovery. Classification jobs remain pending. No AI provider or incident grouping runs at this checkpoint. System checks remain available at /status.

## Try the workflow

1. Register a workspace at /register. In /app/settings add a service and area, then use Team to invite an Agent. Open the one-time invitation privately in a separate browser profile.
2. Open /support/your-slug in a separate customer session. Register for the service and use Report a problem on /customer. Use only fictional data. Keep the reference shown after submission.
3. As the agent, open /app/tickets, claim the complaint and start investigating. Try an internal note, a customer update and a request for confirmation. Managers and admins can assign a ticket to an active agent or manager.
4. Refresh the customer's detail view. Verify the public update is visible and the internal note is absent. Confirm recovery or reopen with a reason. Refresh the inbox to see the result.

Run `npm.cmd run build` to typecheck all workspaces and build the API and browser bundle.

## Existing Windows installation

Use the private launcher on the configured machine from the project root. It starts PostgreSQL on demand and supplies the API signing key outside the OneDrive workspace. Open two PowerShell terminals.

```powershell
# Terminal 1
$db = "$env:LOCALAPPDATA\ResolveAI\db.cmd"
& $db dev:api

# Terminal 2
npm.cmd run dev:web
```

Use http://localhost:5173 exactly. The API validates the browser origin. For tests run `& "$env:LOCALAPPDATA\ResolveAI\db.cmd" test`. No repository .env is needed here. Keep the launcher and key files private. Do not run Compose against the same port while native PostgreSQL is running.

## Fresh local setup with Compose

Use Node 22 (tested on 22.24.0), npm and Docker Compose with Linux containers. Run from the repository root in PowerShell. Use npm.cmd if PowerShell blocks npm.ps1.

1. Run `Copy-Item .env.example .env` on first setup only, outside any shared or synced folder. Replace the database placeholders with the same random URL-safe local database password. Use an independent cryptographically random 32-byte value encoded as 64 hexadecimal characters for JWT_SECRET. Keep the two database names distinct. Keep credentials private.
2. Start the database and install the locked packages.

```powershell
docker compose up -d --wait db
npm.cmd ci
npm.cmd run db:generate
npm.cmd run db:deploy
npm.cmd run db:test
npm.cmd test
npm.cmd run build
```

Compose creates resolveai_dev and resolveai_test on first volume initialization. If using a local PostgreSQL 16 server instead, create both databases first and set both URLs to match your loopback server. The test command requires TEST_DATABASE_URL and a migrated database. The deployment command uses DATABASE_URL. Never point these steps at production.

3. For optional synthetic data, set DEMO_SEED=true and DEMO_PASSWORD to a unique disposable password (12 or more characters, up to 72 UTF-8 bytes) in .env. Run `npm.cmd run db:seed`. Set DEMO_SEED=false again. Existing synthetic organizations are skipped. Inspect counts with the following query on the Compose database.

```powershell
docker compose exec db psql -U postgres -d resolveai_dev -c 'SELECT active, count(*) FROM memberships GROUP BY active'
```

4. Run `npm.cmd run dev:api` and `npm.cmd run dev:web` in separate terminals. Open http://localhost:5173/status and try Check again. The API listens at http://127.0.0.1:4000 by default. Production requires an HTTPS APP_ORIGIN, secure cookies and the built SPA served through Express. No deployment is configured here.

To stop the local database while preserving its volume, run `docker compose stop db`.
