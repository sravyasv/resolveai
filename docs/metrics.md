# ResolveAI local performance and workflow evaluation

27 December 2026, UTC • application revision `520167cd55d4acd0c76197850a109db22d98bc4b` plus the local benchmark scripts. All data is synthetic. No provider traffic, external load target or deployment.

**Main finding.** For 30 complaints about ten shared problems, grouping reduced successful staff API mutations from 90 to 30 per batch. Both paths still required 30 individual customer confirmations. The evaluation measures software work. Human time savings and financial impact remain unmeasured.

## Environment and controls

| Variable | Observed condition |
| --- | --- |
| Machine | AMD Ryzen 7 5825U with Radeon Graphics, 16 logical processors, 7.35 GiB RAM visible to Node |
| Software | Windows x64 build 10.0.22000, Node 22.24.0, PostgreSQL 16.16, k6 2.4.0 Windows amd64 |
| Execution | One compiled Express instance per run on a random 127.0.0.1 port. Client, worker and database shared the machine. Plain HTTP. |
| Storage | Migrated resolveai_test only. Random tenant IDs. Both runs verified fixture cleanup. |
| Access | Synthetic users with fixture bcrypt cost 4. The application's sign-in service and cookie issuer prepared sessions outside timing. Requests used normal authentication, authorization, Origin checks and rate limits. No login throughput measurement. |
| Worker | Local rules only, blocked provider transport and zero attempted calls. Two tenant-scoped processing loops using processOneJob, 1.5 s idle pause, 60 s leases. No global worker scanning other tenants. |
| Instrumentation | Request logs serialized with console output suppressed. No CPU isolation. Setup, migration, authentication and cleanup excluded from sampled endpoints. |

## API workload

[Raw k6 samples and job timings](benchmarks/load-1798383030715.json) • 14:50:30–14:52:12 UTC. One sequence, no overlapping workflow benchmark. Five users warmed up for 10 s (75 reads, zero failures). Warm-up excluded below. The runner requires no failed requests and p95 below one second before advancing. Each virtual user had a distinct authenticated customer and one active membership. A request started at most once per 700 ms per user. Every twentieth iteration starting at zero-based index 10 submitted a fresh billing complaint. Others fetched the customer's paginated complaint history.

| Users | Target / elapsed seconds | GET / POST | Requests | Requests/s | Mean ms | Median ms | p95 ms | Unexpected responses |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 5 | 30 / 30.121 | 205 / 10 | 215 | 7.14 | 9.17 | 7.68 | 13.12 | 0 |
| 20 | 60 / 60.246 | 1,640 / 80 | 1,720 | 28.55 | 21.99 | 19.20 | 40.38 | 0 |
| Pooled | 90 / 90.368 | 1,845 / 90 | 1,935 | 21.41 | 20.56 | 18.61 | 40.18 | 0 |

| Users | Endpoint | n | Mean ms | Median ms | p95 ms |
| ---: | --- | ---: | ---: | ---: | ---: |
| 5 | GET /api/v1/me/tickets | 205 | 7.82 | 7.65 | 10.04 |
| 5 | POST /api/v1/tickets | 10 | 36.75 | 35.84 | 52.48 |
| 20 | GET /api/v1/me/tickets | 1,640 | 20.41 | 19.00 | 30.93 |
| 20 | POST /api/v1/tickets | 80 | 54.44 | 43.06 | 115.22 |

Throughput divides observed samples by k6 elapsed time, including the final iteration. k6 http_req_duration covers sending, waiting and receiving. It excludes connection setup and asynchronous classification. Success required HTTP 200 for reads and 201 for new complaints. Percentiles use linear interpolation between adjacent sorted observations at index (n − 1) × quantile. The pooled distribution is dominated by reads. The five-user write p95 has only ten observations. The deliberate pace approaches 28.57 requests/s at 20 users, so the observed 28.55 describes this offered load only. Saturation, internet latency and sustained production capacity are unknown.

## Concurrency and data integrity

[Raw workflow samples, labels and recovery checks](benchmarks/workflow-1798383145889.json) • 14:52:25–14:53:03 UTC. Separate unpaced Promise.all batches used Node fetch on loopback. Each latency includes reading and parsing JSON. Compare within this table because these timings differ from k6.

| Scenario | n | Mean ms | Median ms | p95 ms | Outcome |
| --- | ---: | ---: | ---: | ---: | --- |
| 3 bursts × 5 fresh submissions | 15 | 54.62 | 26.32 | 122.15 | 15 created |
| 3 bursts × 20 fresh submissions | 60 | 82.82 | 72.10 | 145.67 | 60 created |
| 10 keys × 5 simultaneous identical submissions | 50 | 22.77 | 22.03 | 34.09 | 10 created, 40 replayed with original ID |
| Changed body on those same keys | 10 | 6.38 | 5.77 | 9.92 | 10 expected conflicts |
| 10 tickets × 2 competing agent claims | 20 | 16.41 | 15.26 | 24.68 | 10 winners, 10 expected conflicts |
| 5 simultaneous manager confirmations | 5 | 38.91 | 38.74 | 40.65 | 1 success, 4 expected conflicts |

The 75 fresh submissions and ten unique retried submissions yielded exactly 85 tickets, 85 submission events, 85 keys and 85 jobs. There were ten claim audit records. Every stored assignee matched the winning agent. The 85 matching reports from 20 distinct customers linked to one candidate. One confirmation produced 20 impact rows and 20 initial notices. No duplicate ticket, candidate, assignment or notice was observed in these trials. HTTP 409 was the expected business response for all 24 conflicts. This does not establish exactly-once execution.

## Correlation and background reliability

The [workflow cases](../scripts/benchmark/workflow.mjs) define expected groups before execution. The challenge set has 42 reports across 15 areas. It includes disconnected symptoms, multiple categories, repeat submissions by one person, unrelated problems in one area, cross-area controls, billing and ambiguous wording. Evaluate every unordered pair. Two unlinked rows never count as a predicted match.

| Measure | Result |
| --- | --- |
| Expected / produced shared groups | 9 / 9, including one missed and one extra group |
| Pair counts | 24 true positives, 3 false positives, 3 false negatives, 831 true negatives, 861 total |
| Precision | 24 / (24 + 3) = 88.89% |
| Recall | 24 / (24 + 3) = 88.89% |
| F1 | 48 / (48 + 3 + 3) = 88.89% |
| Local category matches | 41 / 42 (97.62%), 4 / 42 flagged for review |

The rule combined an unplugged router, a wrong password and cable damage because the reports shared a category, area and service. It missed a genuine synthetic trio when “Router lights red and sites unreachable” received OTHER and required review, leaving two eligible reporters. These cases illustrate the need for manager review. This small constructed set is aware of the rule vocabulary. It has no independent human labels or held-out real-world sample. The scores cannot establish general accuracy.

| Timing from stored PostgreSQL timestamps | n | Mean ms | Median ms | p95 ms |
| --- | ---: | ---: | ---: | ---: |
| Submission to job DONE across ordinary workloads | 397 | 1,330.86 | 1,529 | 1,564.20 |
| Third distinct submission to candidate event in matched batches | 60 | 1,538.40 | 1,539 | 1,557.05 |

All 397 ordinary jobs finished on their first claim. This includes 90 load-test jobs, 85 concurrency cases, 42 challenge reports and 180 matched comparison reports. All used rules. Four required human review. The detection interval uses CANDIDATE_CREATED event time minus the latest creation time in each three-reporter group. It includes queue delay. The fixture starts two idle worker lanes just before the burst, so the 1.5-second polling interval strongly influences these results. UI polling and final network delivery are excluded.

**Six deliberately disrupted jobs were counted separately.** Five synthetic leases were backdated after claim. Two processors competed for each expired job. Exactly one recovered each job, all five stale writes were rejected, and median recovery was 5.37 ms from starting the two processors after expiry. A sixth job threw one internal error. It scheduled a 5,000 ms delay and completed in 5,015.53 ms from the retry probe start, with probes every 100 ms. Six jobs completed in two attempts each with six classification audit events and zero terminal failures. These checks skip the original 60-second lease wait and do not simulate an OS crash.

## Business workflow comparison

Three matched pairs used fresh tenants, each with ten areas, three distinct reporters per area and identical subjects, descriptions and feedback. All 30 tickets were classified before timing. Order was individual first, grouped first, individual first. Requests ran sequentially without think time. Both arms used the same correlation logic. In the individual arm staff ignored candidates and processed tickets one at a time. This isolates the action paths and leaves ten unreviewed candidates per individual batch.

| Per 30-complaint batch | Individual | Grouped |
| --- | ---: | ---: |
| Staff sequence | Claim, start, request confirmation per ticket | Confirm, investigate, resolve per incident |
| Successful staff mutations | 90 | 30 |
| Tickets awaiting customer verification | 30 | 30 |
| Customer confirmations / resolved tickets | 30 / 30 | 30 / 30 |
| Resolved shared incidents / in-app notices | 0 / 0 | 10 / 90 |
| Staff loop elapsed, pair 1 | 645.56 ms | 314.23 ms |
| Staff loop elapsed, pair 2 | 645.40 ms | 301.55 ms |
| Staff loop elapsed, pair 3 | 665.44 ms | 309.45 ms |
| Median elapsed | 645.56 ms | 309.45 ms |

The measured staff request reduction was (270 − 90) / 270 = **66.67%** across all pairs. Including the unchanged customer feedback, post-intake mutations fell from 120 to 60 per batch. The median scripted staff loop was **52.07% shorter** using unrounded samples, calculated as 1 − 309.4476 / 645.5642. A grouped operation did more work per call, including in-app notifications. The two paths produced equivalent ticket outcomes but different communication and incident history.

**Human triage time saved — TBD.** No people were timed. The script excludes reading, deciding, diagnosis, drafting, actual remediation, waiting for customers and browser navigation. Do not translate request counts or elapsed API time into staff hours, cost savings or customer satisfaction. To measure human time, give participants matched labeled batches of 30–50 reports. Time reading and grouping in a spreadsheet, then review and confirmation in the app. Alternate order, score correct groups, include exceptions and record at least three paired trials. Report sample size and median times before computing any human-time reduction.

## Reproduce

Use an isolated, migrated local PostgreSQL database named resolveai_test. Stop other workers using that database. Run from the project root with Node 22 and installed lockfile dependencies. No API keys are needed. Use the official [k6 2.4.0 release](https://github.com/grafana/k6/releases/tag/v2.4.0). The measured Windows amd64 zip had SHA-256 `aaa90b3afc336faf90172c7addf45c4f41305f6f188e3d564f79466e80ac68e3`. The runner accepts K6_BIN pointing to the verified executable. On this Windows setup it defaults to the copy under LocalAppData in ResolveAI/benchmark/k6-v2.4.0-windows-amd64.

```powershell
$db = "$env:LOCALAPPDATA\ResolveAI\db.cmd"
& $db db:test
npm.cmd run build -w @resolveai/api
& $db benchmark:load
& $db benchmark:workflow
```

With a separate local setup, supply TEST_DATABASE_URL for the dedicated loopback test database through the process environment. Use `npm run db:test`, the API build command, `npm run benchmark:load` and `npm run benchmark:workflow`. Do not use a remote connection. The scripts use a random loopback listener and refuse production or a nonlocal test target. The k6 workload gets short-lived fixture sessions via stdin and disables k6 usage telemetry. Run the load script through its Node wrapper.

Each run writes a new timestamped JSON file in docs/benchmarks. Load samples contain method, HTTP status and duration in milliseconds. Workflow HTTP samples contain status and duration. Job latency arrays and detection arrays are in milliseconds. Use the exact file pair printed by a run. This command recomputes the recorded results offline.

```sh
node scripts/benchmark/summarize.mjs docs/benchmarks/load-1798383030715.json docs/benchmarks/workflow-1798383145889.json
```

The original 54 regression tests passed in seven files (9.44 s). Compiler lint, all workspace typechecks and production build passed. No live AI timings are included in the load measurements.
