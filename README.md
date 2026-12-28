# ResolveAI â€” AI-Powered Proactive Service Recovery

ResolveAI helps service teams recognize when separate complaints may describe the same disruption. A manager reviews the evidence, sends updates to customers who might be affected, and checks whether service actually recovered for each reporter.

**Live application:** https://resolveai-1063.onrender.com
> Hosted on Render's free tier. Cold starts may delay access, and continuous availability is not guaranteed. Please use fictional data only.
![ResolveAI production dashboard](docs/images/production/01-dashboard-dark.png)

## Performance and benchmark results
| Metric | Measured result |
|---|---|
| Reduction in staff API operations | 66.7% |
| Reduction in scripted processing time | 52.1% |
| HTTP requests tested | 1,935 |
| Unexpected HTTP failures | 0 |
| p95 latency at 20 virtual users | 40.38 ms |
| Incident correlation F1-score | 88.89% |
| Background jobs completed | 397/397 |
| Automated regression tests passed | 54/54 |
These results were obtained through controlled synthetic
workflow comparisons, local k6 load testing, and automated
integration tests. They do not represent real-world business
savings or production-scale performance.
See the [benchmark methodology and results](docs/metrics.md)
for test conditions, limitations, and reproducibility instructions.


The production screenshots show synthetic records from the deployed application. The dashboard links to the underlying complaints and distinguishes distinct reporters from the wider potential audience.

## How a report becomes a recovery

1. A business configures a branded support portal, services, areas and staff invitations. Customers register for a service and area.
2. Submitting a complaint saves the ticket, retry key, timeline entry and classification job together. Retrying the same submission returns the original ticket.
3. The worker classifies each report. Staff can see the source and review uncertain results. Local rules work with no provider account.
4. Three distinct customers reporting the same eligible category within 30 minutes in one organization, service and area trigger a candidate. A manager or administrator confirms or dismisses it.
5. Confirmation records the potential audience at that moment. Matching customers receive in-app notices even if they never submitted a complaint.
6. Staff publish progress and report restoration. Each reporter can confirm recovery or reopen their own ticket. Private notes stay in the staff workspace.

## Staff and customer views

Staff can search and filter the inbox, claim work, review classification evidence and follow incident timelines. Role-aware views separate internal notes, customer updates and audit history.

![Dark incident workspace with linked reports, correlation evidence, impact snapshot and investigation history](docs/images/incident.png)

Customers can track their own complaints, read service updates and notifications, and report whether the fix worked. Both workspaces support light, dark and system themes.

<img src="docs/images/customer.png" alt="Customer portal with service updates and complaint history" width="300"> <img src="docs/images/recovery.png" alt="Customer recovery check with options to confirm or reopen" width="300">

## Architecture

```mermaid
flowchart LR
  Browser[Customer and staff browsers] --> App[Express API and React build]
  App --> DB[(PostgreSQL)]
  DB --> Worker[Leased job processor]
  Worker --> Classify[Validated classification]
  Classify --> Rules[Local rules]
  Classify -. optional .-> Providers[Gemini or Groq]
  Worker --> DB
```

One Node.js process runs the API and worker. Express serves the built React app on the same origin in production. During development Vite proxies API and health requests. PostgreSQL stores the jobs and business records together.

The API checks the signed session, tenant and current permissions. Workers claim jobs with expiring leases. Gemini and Groq are optional. The server validates structured results and evidence, falls back to local rules and applies deterministic grouping criteria. Only authorized staff can confirm a candidate.

| Location | Responsibility |
| --- | --- |
| `apps/web` | React, TypeScript, Vite, React Router, Tailwind and shared light/dark styles |
| `apps/api/src` | Express, Zod, signed HttpOnly sessions, role and tenant checks, classification and recovery |
| `apps/api/prisma` | PostgreSQL schema, migrations and optional fictional seed |
| `packages/shared` | Browser and server response types |
| `apps/api/tests` | Vitest, Supertest, provider mocks and PostgreSQL integration tests |
| `scripts` | Isolated provider checks and reproducible local workload measurements |

## Local measurements

The [benchmark report and raw samples](docs/metrics.md) cover a synthetic run on Windows with Node 22, PostgreSQL 16 and local classification. The load generator, server and database shared one machine. These results describe a paced, read-heavy workload. Production capacity and human time savings remain unknown.

| Scenario | Observed result |
| --- | --- |
| 20 virtual users, 1,640 reads and 80 submissions over 60.25 seconds | 28.55 requests/s, 21.99 ms mean, 19.20 ms median, 40.38 ms p95, zero unexpected responses |
| Submissions alone in that run | 115.22 ms p95 for the HTTP response, excluding background work |
| 397 ordinary classification jobs across workloads | All completed on first claim, 1.56 s p95 including queue delay with a 1.5 s idle poll |
| Three matched pairs of 30 complaints covering ten incidents per batch | Grouping reduced successful staff API actions from 90 to 30 per batch (66.67%). Both paths required 30 customer confirmations. |

On 42 constructed reports, pairwise grouping had three false matches and three missed matches. Human review remains essential.

## Run locally

Use Node.js 22, npm and PostgreSQL 16. Run commands at the repository root. In Windows PowerShell use `npm.cmd` if script execution is restricted.

1. On a new installation copy `.env.example` to `.env` privately, outside synced storage. Leave existing installations and launchers in place. Generate an independent random 32-byte secret encoded as 64 hex characters for `JWT_SECRET`. Set a separate random URL-safe database password. Replace both connection URL placeholders and `POSTGRES_PASSWORD` on a new Compose installation. Keep AI disabled.
2. Choose **one** database setup. With native PostgreSQL create separate `resolveai_dev` and `resolveai_test` databases and configure their respective local URLs. Alternatively run `docker compose up -d --wait db`. Compose initializes both databases on the first empty volume. Do not run both servers on port 5432.
3. Verify that `DATABASE_URL` points to local development and `TEST_DATABASE_URL` to the loopback test database without connection options. Run the following commands.

```sh
npm ci
npm run db:generate
npm run db:deploy
npm run db:test
npm test
npm run build
```

4. Start `npm run dev:api` and `npm run dev:web` in separate terminals. Visit [the local app](http://localhost:5173) using that exact origin. See [system status](http://localhost:5173/status) for health checks.

### Optional local container preview

After applying the development migration above to the Compose database, stop any native API using port 4000. Run `docker compose --profile preview up -d --build --wait` and open [localhost:4000](http://localhost:4000). This profile serves the built app over loopback HTTP in development mode with AI off. It never migrates or seeds the database. Stop with `docker compose --profile preview stop` to preserve the volume.

## Demonstration

Run `npm run demo` after test migration. It runs one isolated synthetic scenario with local rules, checks the resulting records, prints counts and cleans up its temporary tenants. The full test suite includes this scenario. Follow the [interactive walkthrough](docs/demo.md) to explore the interface with persistent fictional records.

## Verification

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm audit
```

Lint uses TypeScript diagnostics for unreachable code, switch fallthrough, overrides and unused labels. The [CI workflow](.github/workflows/ci.yml) provisions an isolated PostgreSQL service, installs the lockfile, generates Prisma Client, applies test migrations and runs checks plus image build and Compose validation. It requires no provider keys. See the [workflow runs](https://github.com/sravyasv/resolveai/actions/workflows/ci.yml) for each revision's result.

## Operating boundaries

- Customers choose their own membership. Impact is an estimate. A candidate cannot establish a root cause or prove an outage.
- Notifications are in-app only. Invitations are single-use links shared privately. Signed sessions expire after two hours. A copied session can remain valid after browser logout until expiry.
- Job leases support recovery after interruption. External calls can repeat after a crash. Sleeping hosts delay work. Rate limits are process-local and reset on restart.
- Classification can miss context. Only use fictional reports. CI uses mocks and local rules. A separate manual check succeeded once each with Gemini and Groq. These samples cannot establish ongoing availability or model accuracy.
- [Neon and Render deployment instructions](docs/deployment.md) cover migrations, runtime secrets, health checks and safe demo initialization.
- [Configuration and hosting guide](docs/operations.md) covers private provider testing, security, migration and deployment requirements. The application is deployed on Render with Neon PostgreSQL. Gemini classification has been verified in production; Groq has been verified locally. Before scaling, measure notification fan-out and evaluate shared throttling.
## Production screenshots
### Operational analytics
![Operational analytics](docs/images/production/02-dashboard-analytics.png)
### AI-powered complaint classification
![Gemini classification and evidence](docs/images/production/03-ai-classification.png)
### Shared incident management
![Incident correlation and recovery](docs/images/production/04-incident-workspace.png)
### Customer support portal
![Customer portal](docs/images/production/05-customer-portal.png)
### Proactive customer notifications
![Incident notifications](docs/images/production/06-proactive-notifications.png)
### Audit history
![Audit history](docs/images/production/07-audit-history.png)