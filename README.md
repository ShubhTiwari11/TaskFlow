# TaskFlow

[![Verify TaskFlow](https://github.com/ShubhTiwari11/TaskFlow/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ShubhTiwari11/TaskFlow/actions/workflows/ci.yml)

TaskFlow runs workflows whose steps depend on one another. Define a graph in the React editor or over REST. Java workers run independent steps in parallel, and PostgreSQL records which steps can start next.

**What happens if a worker dies?** In a [local test with two JVMs](ENGINEERING_AUDIT.md), one worker was killed mid-task. The other reclaimed the task after its lease expired and finished the second attempt in **27.8 seconds**. The completed branch did not run again. Recovery time depends on lease expiry and the work left to do.

[Run locally](#run-locally) · [Architecture](ARCHITECTURE.md) · [API guide](docs/API.md) · [Benchmarks](BENCHMARKS.md) · [Engineering audit](ENGINEERING_AUDIT.md)

![TaskFlow dashboard showing execution volume, worker availability and recent workflow runs](docs/screenshots/dashboard.png)

## Run locally

With Docker Compose v2 and OpenSSL, run these commands from the project root. The first command creates private credentials only if `.env` does not already exist. See [`.env.example`](.env.example) for configuration.

```sh
test -e .env || (umask 077; printf 'ADMIN_TOKEN=%s\nDB_PASSWORD=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > .env)
docker compose up --build
```

Open [TaskFlow](http://127.0.0.1:8088) and sign in with `ADMIN_TOKEN` from `.env`. Once the [health endpoint](http://127.0.0.1:8088/actuator/health) reports `UP`, run `docker compose run --rm examples` in a second terminal. This registers local destinations and executes two workflows without paid services.

Open **Executions → Document processing → publish** to see a deliberate HTTP 503 followed by a successful retry. `docker compose down` stops the services and retains the database volume. Keep the same database password when restarting.

For a setup without Compose, follow the [native setup guide](docs/LOCAL.md). The [CI workflow](.github/workflows/ci.yml) covers backend verification, the frontend build, Docker image startup, example workflows and browser tests.

## Architecture

**Example workflow** · [Open the definition](examples/document.json)

```mermaid
flowchart LR
  R[Receive] --> E[Extract]
  R --> V[Validate]
  E --> P[Publish]
  V --> P
```

The API checks the graph and saves the run in PostgreSQL. Each JVM polls the same database for ready tasks. That keeps the queue and the run history together, at the cost of polling delay and database contention.

- **Backend** · Java 21, Spring Boot MVC, Security, Data JPA, JDBC, Flyway, PostgreSQL, OpenAPI and Maven Wrapper.
- **Dashboard** · React, TypeScript, Vite, React Flow, TanStack Query, Tailwind CSS and Recharts.

In the [document DAG](examples/document.json), `receive` unlocks `extract` and `validate`. They can run together. `publish` waits for both but takes its input from `extract`. [Kahn’s algorithm](backend/src/main/java/io/taskflow/domain/Workflow.java) rejects cycles before storage. The [validation suite](backend/src/test/java/io/taskflow/domain/WorkflowTest.java) checks a chain of 10,000 tasks. That test measures correctness of the ordering, not execution capacity.

[Workers](backend/src/main/java/io/taskflow/QueueStore.java) claim ready tasks with `FOR UPDATE SKIP LOCKED` and commit before running handlers. A short lock on the workflow run serializes parent completions. Retryable failures use exponential backoff with jitter. If a lease expires, another worker can retry within the attempt budget. The database rejects stale results using attempt numbers. An HTTP request can still reach a destination twice, so the receiver must deduplicate side effects.

### Where to look in the code

- [Dispatcher](backend/src/main/java/io/taskflow/Dispatcher.java) limits concurrent work and renews 20-second leases.
- [Flyway migration](backend/src/main/resources/db/migration/V1__engine.sql) defines the tables and indexes for run state. See the [database guide](docs/DATABASE.md).
- [Workflow editor](frontend/src/graph.tsx) and [browser tests](frontend/e2e/workflow.spec.ts) show how a definition moves from the canvas to an execution.
- [Compose configuration](compose.yaml) binds the dashboard to loopback. Set `APP_PORT` to change the host port and `APPROVED_URLS` to allow specific external destinations. Keep `ADMIN_TOKEN` and `DB_PASSWORD` private.

## Screenshots

Captured from local executions with three worker JVMs and synthetic demo inputs. Select an image to inspect it at full resolution.

| Workflow builder | Live execution graph |
|---|---|
| [![Six-task incident briefing workflow with three branches](docs/screenshots/builder.png)](docs/screenshots/builder.png) | [![Running graph with task input, output and attempt history](docs/screenshots/execution.png)](docs/screenshots/execution.png) |
| **Execution history** | **Worker monitoring** |
| [![Completed, running and failed executions](docs/screenshots/history.png)](docs/screenshots/history.png) | [![Three workers reporting active tasks and heartbeats](docs/screenshots/workers.png)](docs/screenshots/workers.png) |

## Integrate an application

Register an approved destination under **Integrations** and issue a service key under **API keys**. Send `Authorization: Bearer <key>` to `/api/v1`. Validate a definition with `POST /validate`, save it with `POST /workflows`, then use the returned ID to start a run:

```sh
curl -fsS http://127.0.0.1:8088/api/v1/executions \
  -H "Authorization: Bearer $TASKFLOW_KEY" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $REQUEST_ID" \
  -d "{\"workflow\":$WORKFLOW_ID,\"input\":{\"text\":\"Review deployment\"}}"
```

Set the three shell variables first. Reuse `REQUEST_ID` only when retrying the same submission. Poll `GET /executions/{id}` for progress. See the [standalone Node client and receiver](integrations/briefing/README.md), [complete curl example](docs/API.md) and [Swagger UI](http://127.0.0.1:8088/swagger-ui/index.html).

## Local benchmarks

Mean workflow latency on an Apple M1 with 8 GiB RAM. Each configuration ran the same four independent tasks, with five warm-ups and 30 measured runs.

| Workload | One slot | Four slots | Mean reduction |
|---|---:|---:|---:|
| Four synthetic 240 ms delays | 1,247.62 ms | 327.89 ms | 73.72% |
| Four loopback HTTP requests | 573.21 ms | 109.40 ms | 80.92% |

The **5.24× HTTP latency ratio** primarily reflects three extra scheduling gaps in the one-slot baseline. Those gaps averaged 456 ms per workflow, accounting for 98.3% of the difference. [Timing breakdown, P95, throughput and reproduction](BENCHMARKS.md).

## Tests and limits

```sh
(cd backend && ./mvnw verify)  # JDK 21 and Docker for Testcontainers
(cd frontend && npm ci && npm run lint && npm test && npm run build)  # Node 24+
node audit/statistics.mjs      # Recalculate the published results offline
```

[Browser, native PostgreSQL and recovery checks](docs/LOCAL.md) cover the visual editor and worker interruption. This release targets a single trusted workspace. Service keys are workspace-wide. Delivery can repeat after a crash. Multi-host partitions, database failover and sustained production capacity remain unverified.
