# Operations guide

This is a deployment plan. Check the [workflow runs](https://github.com/sravyasv/resolveai/actions/workflows/ci.yml) for test and image build results. Running the image, deploying the app and verifying live model calls are separate steps.

## Runtime configuration

Use the host secret store. Never put database URLs, session secrets or provider keys in Docker build arguments, frontend variables, command lines, screenshots or logs. Keep local files outside shared storage. See [.env.example](../.env.example) for local placeholders.

| Variable | Policy |
| --- | --- |
| NODE_ENV, PORT | Use production and the web host's port. The API binds to 0.0.0.0 in production. TLS must terminate at a trusted HTTPS edge. |
| APP_ORIGIN | Exact canonical HTTPS browser origin, no path or trailing slash. Serve the UI and API under that same origin. |
| JWT_SECRET | Generate 32 independent random bytes encoded as 64 hex digits with a secure generator. Changing the secret invalidates issued sessions. |
| JWT_ISSUER, JWT_AUDIENCE | Defaults are resolveai and resolveai-web. Keep stable within an environment. |
| DATABASE_URL | Dedicated application database with a limited runtime role, percent-encoded credentials and `sslmode=require&sslaccept=strict` for production. Retain any other compatible provider parameters. Check the [Prisma 6 connector options](https://www.prisma.io/docs/orm/v6/overview/databases/postgresql). |
| TEST_DATABASE_URL | Local or CI only. A loopback database named resolveai_test with no query parameters. |
| LOCAL_CONTAINER, DEMO_SEED, DEMO_PASSWORD | Local only. Omit from production. The first two flags default to false. |
| WORKER_ENABLED, WORKER_CONCURRENCY, JOB_LEASE_MS | Defaults are true, 2 and 60000. Set concurrency within 1–8 and lease within 25000–300000 ms. Disabling workers leaves queued items pending. |
| AI_ENABLED, AI_TIMEOUT_MS | Defaults are false and 8000. Allowed timeout is 1–8000 ms per provider. |
| GEMINI_API_KEY, GEMINI_MODEL, GROQ_API_KEY, GROQ_MODEL | Optional server-only pairs. Use account-supported model identifiers. Missing pairs are skipped. |

## Bounded Windows provider check

This opt-in manual check uses the existing Windows PostgreSQL launcher, Node 22, PowerShell and Microsoft Edge. Run it at the project root. The launcher supplies the local test URL. No changes to the launcher or a repository .env are required. Never run alongside a worker consuming the test database. Keep real keys out of automated tests and CI.

First verify both accounts have **no billing** and that input and output are free in your region. Check [Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing), [Gemini 3.1 Flash-Lite](https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite), [Groq plan limits](https://console.groq.com/docs/rate-limits) and [Groq strict output support](https://console.groq.com/docs/structured-outputs). This check cannot inspect billing. Skip live mode if uncertain.

One-time preparation after installing the project dependencies, or after application changes:

```powershell
$db = "$env:LOCALAPPDATA\ResolveAI\db.cmd"
& $db db:test
npm.cmd run build
npm.cmd install --prefix "$env:LOCALAPPDATA\ResolveAI\verification" --ignore-scripts --no-audit --no-fund --save-exact playwright-core@1.56.1
& $db verify:ai
```

The offline run should show three Local rules indicators, one candidate, successful cleanup and zero hosted requests. Once this passes, run the next command **once** from a private interactive PowerShell session. Disable session transcripts and screen recording. Never supply keys as command arguments.

```powershell
& "$env:LOCALAPPDATA\ResolveAI\db.cmd" verify:ai:live
```

Enter Gemini and then Groq at the two masked prompts. The child PowerShell process uses Read-Host -AsSecureString and passes the plaintext values through temporary process environment variables to Node. The verifier removes those variables before launching Edge. PowerShell clears its copies on exit. Keys still exist in process memory during use. Use a trusted local machine. The check expects a Groq key beginning with gsk_ to help catch swapped inputs.

| Report | Provider path | Expected staff indicator |
| --- | --- | --- |
| Internet stopped working | One live gemini-3.1-flash-lite request, no backup | Gemini AI |
| No internet at home | Injected Gemini result with invented evidence, then one live openai/gpt-oss-20b request | Groq AI |
| I cannot connect to the internet | Hosted calls disabled | Local rules |

The second primary response is deliberately invalid and generated locally. This tests rejection and fallback without another live Gemini request. The classifier enforces its normal schema, literal evidence and eight-second provider deadline. A valid model output can still require review. No provider retries run in this check.

Each run registers an isolated synthetic organization and three customers via the API. Only this tenant's jobs are claimed. Edge checks the real staff complaint detail labels. No candidate may appear before the third report. Three eligible connectivity classifications should produce one candidate with three distinct reporters and three links. A fallback can still produce a candidate when a live request failed. Check expectedSources, individual attempt statuses, correlated, passed and cleanup separately.

Reports are time-stamped JSON files under `%LOCALAPPDATA%\ResolveAI\verification`. Each live attempt records its requested model, the provider-reported identifier when available, HTTP status when received, classifier outcome and elapsedMs. Time includes the network request and validation. Injected timings are local. One sample per provider cannot establish general speed or accuracy. A timeout, 429 or invalid response is not a live classification success. Respect quotas and investigate before repeating. The harness removes only its own fixtures on normal completion. A forced process kill can leave synthetic records in the test database.

## Optional single-provider setup for a separate development environment

1. Use a separate local instance and database containing only synthetic records. Check pending work first. Enabling a provider affects older jobs and every tenant. Redaction can miss private details. Never use confidential text.
2. Check [Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing), [limits](https://ai.google.dev/gemini-api/docs/rate-limits) and [structured output support](https://ai.google.dev/gemini-api/docs/structured-output?api=generate-content). Only continue with an unbilled project and a model whose input and output are free for your account and region. Stop if billing or payment details are required. Create a private key in [Google AI Studio](https://aistudio.google.com/apikey) following [Google's key guidance](https://ai.google.dev/gemini-api/docs/api-key).
3. In a fresh PowerShell process with normal local database and JWT settings, leave Groq unset. Use the following to avoid entering the key as command text. The API process receives a plaintext environment value while running.

```powershell
$env:GEMINI_MODEL = Read-Host 'Eligible model ID'
$key = Read-Host 'Private API key' -AsSecureString
try {
  $env:GEMINI_API_KEY = [System.Net.NetworkCredential]::new('', $key).Password
  $env:AI_ENABLED = 'true'
  npm.cmd run dev:api
} finally {
  Remove-Item Env:GEMINI_API_KEY, Env:GEMINI_MODEL, Env:AI_ENABLED -ErrorAction SilentlyContinue
  $key.Dispose()
}
```

4. Submit one fictional report through the portal. Check the staff view for Gemini provenance and literal evidence. A local rules label means a model result was not accepted. Check only provider status and elapsed time. Stop the API, close the shell, revoke the temporary key and restart with AI disabled.
5. For an independent Groq check, substitute the GROQ variables and leave Gemini unset. Check [free plan limits](https://console.groq.com/docs/rate-limits) and select a [strict schema model](https://console.groq.com/docs/structured-outputs). Never use live providers in automated tests.

Each classification tries Gemini once, then Groq once when configured. Schema, enum, size and evidence checks can reject provider output. Failure falls back to local rules. Ambiguous results need human review. A crash or internal database failure can cause another attempt on a later lease. Three job claims is the default maximum.

## Hosting evaluation

Checked public documentation on 27 December 2026. Recheck current account eligibility and quotas before any release. A free plan can suspend service. Avoid accounts with paid overages, automatic upgrades or payment requirements.

- **Preferred demonstration topology** — One [Render web service](https://render.com/docs/web-services) serving the UI, API and worker with external Neon PostgreSQL. [Render Free](https://render.com/docs/free) lists 750 hours per workspace per month, spin-down after 15 minutes without inbound traffic, ephemeral local storage and bandwidth/build allowances. Without a payment method excess use can suspend services or builds. Free Render PostgreSQL expires after 30 days.
- [Neon Free](https://neon.com/docs/introduction/plans) lists 100 CU-hours per project per month and scale-to-zero after five idle minutes. Check storage, transfer and connection limits on the selected plan. Worker polling and database readiness queries can keep compute awake while the app runs. Free allowances cannot guarantee uninterrupted processing. Budget for cold starts at both layers.
- A separate static frontend host would require a proven same-origin reverse proxy or a redesign of cookie and Origin handling. Keep the existing single-origin architecture. If zero cost cannot be assured, use the local demonstration.

## Release checklist for an authorized deployment

1. Run CI on the exact revision. Verify the production image starts as a non-root user. Select a private managed database in a nearby region. Create separate migration and runtime roles. Check connection limits and configure a small Prisma pool appropriate for the worker and requests.
2. Review pending SQL and backup options. From a trusted release shell with the locked dependencies and generated client, inject the **direct** migration URL privately as DATABASE_URL. Run `npm run db:deploy` once. Clear that credential. Never reset, run tests or seed there. The runtime image omits migration tooling.
3. Select a Free Docker web service with repository root context and the root Dockerfile. Keep automatic deployment disabled. Use the default image command. Set the production values above with the runtime role and AI disabled. Use the assigned HTTPS origin and host PORT. Only publish HTTPS. Prevent upstream logs from retaining invitation URL tokens, cookies or request bodies.
4. Keep forwarded client IPs untrusted until the edge and hop count have been verified. Shared proxy addresses can cause unrelated clients to share limits. Test public throttling with controlled requests before inviting users. A future proxy change must prove clients cannot spoof addresses.
5. Check [host health settings](https://render.com/docs/health-checks). Use `/health/live` for process liveness and separately require `/health/ready` to return 200 before opening access. Readiness is a bounded database probe. It does not prove migrations or worker progress. Check a synthetic signup, login, report, manager confirmation, notification, recovery and logout over real HTTPS before sharing a link.

## Failure handling

- Unsafe API methods require the trusted Origin. No credentialed cross-origin access is configured. Production cookies are Secure, HttpOnly, host-only and SameSite=Lax. Requests are limited to 32 KiB of JSON. Log correlation uses generated request IDs, route templates, durations, status and safe error codes.
- IP limits cover login (10 per 15 minutes), signups (5 per hour) and public routes. Accounts share 120 authenticated requests per minute. New complaints are limited to 10 per 10 minutes per customer. Respect Retry-After on HTTP 429. Memory counters reset on restart.
- A 503 database error can occur during cold start or outage. Recheck readiness. Retry a complaint with its original key. Review pending classification and worker warnings after recovery. Avoid manual job edits. Expired leases are reclaimed after restart. A stale worker cannot write after losing its lease.
- SIGTERM and SIGINT stop new connections and worker claims. Allow more than 25 seconds for graceful exit. In-flight work may need lease recovery at the deadline. This process has no failover replica, distributed limiter or external alerting service.
