# TaskFlow engineering audit

**2026-12-28 · local validation · Java 21 / PostgreSQL 17.12 / Node 26.15**

**Verdict:** suitable for an SDE portfolio and a live interview demonstration of durable scheduling, SQL concurrency control and REST integration. The strongest evidence is a real stale worker returning after another process acquired its task. The evidence supports a single trusted workspace with multiple JVMs on one host. It does not establish production readiness, high availability of PostgreSQL or exactly-once delivery.

## What was exercised

| Area | Evidence | Result |
|---|---|---|
| API reuse before fixes | [Independent CLI](integrations/briefing/app.mjs) | The CLI used the existing dev services, received a real 503 then success and read both parent outputs. |
| Independent client and receiver | [Integration check](audit/integration.mjs) | Two concurrent HTTP roots, dependent transform, downstream POST, retry, stable keys and one accepted action list. |
| Controlled performance | [Report](BENCHMARKS.md) · [samples](audit/samples.json) | 5 warm-ups + 30 measured runs per cell, two workloads × two slot counts. Mean reduction 73.72% for synthetic delay and 80.92% for loopback HTTP. |
| Duplicate submissions and claims | [Contention check](audit/claims.mjs) | 12 requests against two JVMs returned one run ID. Each JVM completed 16 of 32 tasks. Exactly 32 POSTs, 32 distinct task keys, 32 first attempts, no retries in this trial. |
| Concurrent completion and fault injection | [Fault harness](audit/faults.mjs) | 10 parallel joins, retry exhaustion, live stale-result rejection, crash and full worker restart passed. |
| Backend | `backend/src/test/java/io/taskflow/` | 12 JUnit tests passed, zero failures/errors/skips using native PostgreSQL. |
| Frontend | `frontend/src/graph.test.tsx`, `frontend/e2e/workflow.spec.ts` | Lint, strict TypeScript and Vite production build passed. 2 Vitest and 3 Playwright tests passed in Chrome, including connecting nodes, launching and inspecting a completed attempt. |

The corrected integration, contention, fault and benchmark runs used the same binary. Each harness created fresh PostgreSQL schemas; run numbers are local to the corresponding schema. The repository includes relative timings and reproducible checks rather than raw execution logs.

## External application boundary

[`integrations/briefing/app.mjs`](integrations/briefing/app.mjs) imports only Node built-ins. The [operator harness](audit/integration.mjs) registers approved destinations, issues a key, and starts the CLI in a separate process with just `API` and `TASKFLOW_KEY`. The CLI has no admin credential, JDBC connection, shared entity classes or Java plugin. Admin access with its key returned 403. After revocation, `/overview` returned 401. The submission was repeated with one idempotency key and returned the same run.

The original binary already supported this workflow through the documented APIs and predefined local services. The audit also exposed a deployment limitation: local demo paths were hardcoded in `Access.java`. They are now defaults in `application-dev.properties`, with an explicit loopback-only override. The second run used a new [receiver](integrations/briefing/service.mjs) with `/digest`, `/actions` and `/handoff`. No application-specific scheduler, handler or graph logic was added. The configuration change was needed to register **different local HTTP paths**; it was not needed to consume the original API. The normal approved HTTPS path was not exercised over the public internet.

In the second run the two root task intervals overlapped by about 48 ms. `package` started after both finished. It wraps only the action list: `dependsOn` controls readiness, while `source` selects **one** parent output. The CLI combines summary and actions itself. The receiver rejected the first notification with HTTP 503, then accepted the wrapped list. Both POSTs used `1:notify` and `run-1`. The inbox is bounded and process-local, not durable deduplication. Use distinct downstream namespaces across independent TaskFlow databases because numeric IDs can repeat. [Manual setup](integrations/briefing/README.md).

## Failure evidence

[`audit/faults.mjs`](audit/faults.mjs) starts two independent one-slot JVMs against the same schema. Signals target only its own child processes. PostgreSQL stays running. Event timestamps are UTC; PostgreSQL timestamps include their offset. The measured recovery intervals start after child exit and end at observed completion, including polling and attempt-history reads. Each fault timing is one observation, not a recovery SLA.

| Experiment | Observed outcome |
|---|---|
| Runs 1–10, parallel parents | In every run the 350 ms parents occupied different JVMs and overlapped. The join ran once, after both parents finished. A separate JUnit barrier test releases two completion transactions together to exercise contention directly. |
| Run 11, retry exhaustion | 200 ms delay, 60 ms timeout, two retries. Three failed attempts. Gaps from failure to next start were about 704 and 1032 ms. Run FAILED; dependent SKIPPED with no attempts. |
| Run 12, stale worker | Paused one JVM via SIGSTOP and resumed it only after observing attempt 2 RUNNING on the other JVM. The harness observed rejection of the stale result while the run was still RUNNING. Attempt 1 remained LEASE_EXPIRED. Attempt 2 succeeded; the join ran once. |
| Run 13, crash | SIGKILL terminated the owner of one task. The surviving worker reclaimed it after expiry and successfully completed attempt 2. The other branch did not repeat. Completion observed in **27.778 s**. |
| Run 14, full application restart | Killed both JVMs during execution and started two new processes using the same schema. Both original attempts expired, both replacements succeeded, one join completed. **27.479 s** including JVM startup. |

[`audit/claims.mjs`](audit/claims.mjs) separately checks delivery at the receiver, because a database uniqueness constraint alone cannot prove how many HTTP calls occurred. Normal contention yielded no duplicates. Failure after a destination accepts a request but before the database commit can still cause a duplicate. An expired claim consumes an attempt; a task with no remaining retries fails instead of being redelivered.

## Review and corrections

The review covered authored backend, schema, frontend, example clients/services, manifests, wrapper configuration, Compose, Dockerfile and CI. Generated bundles, third-party library internals and the archived proposal were not treated as application source.

| Finding | Correction and verification |
|---|---|
| Hidden HTTP retry | A real server returning 503 with `Retry-After: 0` caused OkHttp to replay a POST despite `retryOnConnectionFailure(false)`. `HandlersTest.httpContract` failed before the fix. `Handlers.java` now uses a one-shot body so retries pass through the attempt ledger. The regression test checks call count, headers, 400, blocked redirects, redaction and size limits. The per-call deadline also supersedes default socket read/write timers. |
| Credential handling | The old redaction regex missed newline-containing field names; `PayloadTest` reproduced it. `Store.java` now uses a compiled, newline-aware search and rejects trailing JSON. Removed automatic admin token injection from `frontend/vite.config.ts` and the corresponding request header in `src/data.ts`. An anonymous request with the old header returned 401 on Vite, and the browser suite checks server enforcement. The existing sign-in screen is used. |
| Admission and cancellation races | `Dispatcher.java` used approximate pool counters and could race shutdown after committing a claim. Permits now bound outstanding claims, are returned on all exit paths, and dispatch is synchronized with shutdown. `QueueStore.current` rechecks ownership, attempt, lease and state before invoking work. Shutdown waits again after interrupting the pool. `EngineTest.racingClaimsAndSynchronizedCompletions` races six contenders for two roots and verifies cancelled work fails admission and publication. No claim is made that cancellation can recall an already sent POST. |
| Transaction boundaries | `Api.start` atomically materializes runs; `QueueStore.claim` commits through a separate Spring bean before handler invocation. No JDBC transaction spans external work. `finish` locks the run before checking the task fence and publishing readiness. Updated the parent filter to the PostgreSQL JSONB existence operator (`??` in JDBC) matching the GIN index. Cancellation records wall-clock completion rather than transaction start. Index selection was not profiled. |
| Resource lifetime | Bounded the original `examples/demo.mjs` retry set and decode UTF-8 after joining bounded chunks. `frontend/src/graph.tsx` now cancels the latest pending animation frame. Response streams use try-with-resources. The new service caps its call ledger and inbox. The Java executor and its queue are bounded; persisted backlog and history are not. No long-duration leak claim. |
| Business coupling and simulated work | Moved fixed dev paths out of Java. Only JSON operations, delays, pass-through and registered HTTP requests are engine primitives. Test doubles are confined to tests; the HTTP contract test mocks destination lookup and calls a real loopback server. Demo 503 injection and synthetic delays are intentional, labeled workloads. Dashboard queries use real API results. |
| Dependencies and secrets | Direct tooling and library usage was checked against imports/build configuration. No new runtime dependencies. Frontend tooling is currently listed alongside runtime dependencies; the packaged app contains the compiled bundle. A scoped source scan found no literal service keys, private keys, long bearer constants or assigned credentials in project files. Evidence JSON contains no tokens. This is not a full secret-history or vulnerability scan. |

Java source paths above are relative to `backend/src/main/java/io/taskflow/`. SQL: `backend/src/main/resources/db/migration/V1__engine.sql`. The recovery regression now expires and reaps its test claim in a single transaction so the scheduled reaper cannot steal the test setup. The real signal harness uses no database edits.

## Reproduce

Use Java 21, Node 24+ and a **dedicated** local PostgreSQL database accessible by `taskflow` with schema creation privileges. Set `JAVA_HOME` and `DB_PASSWORD` as needed. The native harness accepts a loopback JDBC URL without extra parameters. Free ports 18100, 18201/18204, 18301/18302, 18400, 18501/18502 and 19090. Run sequentially from the repository root; the HTTP harnesses share port 19090. Chrome is required for the UI test. The signal test requires a POSIX host.

```sh
export TEST_DB=jdbc:postgresql://127.0.0.1:55432/postgres
(cd backend && ./mvnw -ntp clean verify)
(cd frontend && npm ci && npm run lint && npm test && npm run build)
node audit/integration.mjs > .local-integration.json
node audit/claims.mjs > .local-claims.json
node audit/faults.mjs > .local-faults.json
node audit/benchmark.mjs > .local-benchmark.json
node audit/statistics.mjs .local-benchmark.json
node audit/ui.mjs
```

The scripts assert outcomes and exit nonzero on failure. Database schemas are intentionally left for inspection. A final `clean verify` passed all 12 tests and all three browser tests passed against that clean JAR. The frontend used existing installed dependencies. The browser harness serves `frontend/dist` from an isolated Spring instance.

## Limits and interview guidance

- **Implemented and observed:** PostgreSQL-based claiming, bounded concurrent execution, dependency ordering, retries, durable attempts, fencing, API key scoping and integration. Explain why the run lock prevents missed fan-in at the cost of contention on wide workflows.
- **Implemented but not independently exercised here:** Docker image and Compose startup, GitHub Actions, Testcontainers branch, public HTTPS and DNS-change cases, long-running lease renewal across many periods. Docker was absent. No external deployment or publishing.
- **Not established:** database failover, multi-host network partitions, sustained saturation, exactly-once effects, isolation between tenants, arbitrary output merging or production credential management. Credentials in free text cannot be reliably redacted. Service keys are workspace-wide. Keep this local and avoid sensitive data.
- **Next engineering priorities:** add a crash test at the external-commit boundary with durable receiver deduplication, measure dispatcher lag and lock contention under backlog, test database loss and establish payload/history retention limits. The frontend build still reports a large JavaScript chunk. The controlled timings are workflow observations, not service capacity promises.
