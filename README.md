# TaskFlow

TaskFlow is a self-hosted workflow orchestrator built with Java 21 and PostgreSQL. Define a directed acyclic graph (DAG) in the visual editor or over REST, run independent tasks concurrently, and inspect every attempt.

The hard part is deciding what can safely run next when two parents finish together, an HTTP request fails, or a worker disappears. TaskFlow persists scheduling decisions in PostgreSQL so another process can resume work without reconstructing an in-memory queue.

[Architecture](ARCHITECTURE.md) · [API guide](docs/API.md) · [Benchmarks](BENCHMARKS.md) · [Engineering audit](ENGINEERING_AUDIT.md)

![TaskFlow dashboard showing execution volume, worker availability and recent workflow runs](docs/screenshots/dashboard.png)

## Run locally

With Docker Compose v2 and OpenSSL, run these commands from the project root. The first command creates private credentials only if `.env` does not already exist. See [`.env.example`](.env.example) for configuration.

```sh
test -e .env || (umask 077; printf 'ADMIN_TOKEN=%s\nDB_PASSWORD=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > .env)
docker compose up --build
```

Open [TaskFlow](http://127.0.0.1:8088) and sign in with `ADMIN_TOKEN` from `.env`. Once the [health endpoint](http://127.0.0.1:8088/actuator/health) reports `UP`, run `docker compose run --rm examples` in a second terminal. This registers local destinations and executes two workflows without paid services.

Open **Executions → Document processing → publish** to see a deliberate HTTP 503 followed by a successful retry. `docker compose down` stops the services and retains the database volume. Keep the same database password when restarting.

**Verification:** the [native setup](docs/LOCAL.md) was tested on macOS with PostgreSQL 17. Docker Compose, Testcontainers and hosted GitHub Actions have not been run in that environment.

## Architecture

```mermaid
flowchart LR
  UI[React dashboard] --> API
  Client[External application] --> API
  subgraph JVM[Spring Boot application]
    API[REST API] --> DAG[DAG validation]
    Dispatcher --> Pool[Bounded executor]
    Pool --> Handlers[Task handlers]
  end
  API <--> DB[(PostgreSQL)]
  Dispatcher <-->|Claim and renew| DB
  Pool -->|Record attempt outcome| DB
  Handlers -->|POST| Service[Approved HTTP service]
```

- **Backend:** Java 21, Spring Boot MVC, Security, Data JPA, JDBC, Flyway, PostgreSQL, OpenAPI and Maven Wrapper.
- **Dashboard:** React, TypeScript, Vite, React Flow, TanStack Query, Tailwind CSS and Recharts.

In the [document DAG](examples/document.json), `receive` unlocks `extract` and `validate`. They can run together. `publish` waits for both but takes its input from `extract`. Kahn’s algorithm rejects cycles before a definition is stored.

Workers claim ready tasks with `FOR UPDATE SKIP LOCKED` and commit before running handlers. A short lock on the workflow run serializes parent completions. Retryable failures use exponential backoff with jitter. If a lease expires, another worker can retry within the attempt budget. Attempt numbers fence stale results; external systems must deduplicate side effects.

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

## Verified performance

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
