# TaskFlow architecture

TaskFlow is a modular monolith. Each Spring Boot process exposes the same API and runs a bounded worker pool. Multiple processes can share one PostgreSQL schema. The Compose build serves the React bundle from the JAR; development uses Vite. There is no separate queue, broker or leader election.

## Definition and execution

1. [`Workflow`](backend/src/main/java/io/taskflow/domain/Workflow.java) is independent of Spring. It builds adjacency lists and in-degrees, rejects invalid edges, and runs Kahn’s algorithm in stable input order. Graph validation takes O(V + E) time and space, excluding persistence and HTTP destination checks.
2. [`Api`](backend/src/main/java/io/taskflow/Api.java) locks a logical workflow when allocating a version. A run references one immutable definition. Submission materializes all nodes in one transaction, marking roots `READY` and others `PENDING`. An advisory lock and unique constraint serialize submissions with the same consumer and idempotency key. Different request hashes conflict.
3. [`Dispatcher`](backend/src/main/java/io/taskflow/Dispatcher.java) schedules a poll 150 ms after the previous poll completes. A semaphore bounds outstanding claims to `WORKERS` (default four). A completed task releases capacity; it does not wake the dispatcher. This is simple but adds measurable delay for short tasks.
4. [`QueueStore.claim`](backend/src/main/java/io/taskflow/QueueStore.java) skips locked ready rows, increments the attempt, opens its history record and assigns a 20-second lease. The transaction commits before executor handoff. The worker checks ownership again before invoking a [handler](backend/src/main/java/io/taskflow/Handlers.java). No database transaction spans an HTTP call.
5. On completion, `finish` locks the run, verifies task state, attempt number and lease, then records the outcome. The last parent sees earlier committed siblings and activates eligible children once. Different runs can progress independently. The per-run lock can become a bottleneck for wide graphs.

## Failure and recovery

Retryable failures return to `READY` with a future due time. Backoff uses a random 500–1,000 ms base multiplied by `2^(attempt − 1)`, with at most eight retries. A terminal failure skips waiting tasks and cancels active siblings. Cancellation prevents new state publication but cannot recall a request already sent.

Heartbeats and lease reconciliation run on startup and every four seconds. Renewal is limited by the configured timeout plus grace. Expired attempts become `LEASE_EXPIRED`; tasks with remaining budget can be claimed again. A stale attempt cannot overwrite a newer result.

PostgreSQL coordinates task ownership, not the external service’s transaction. If a worker dies after the service accepts a request, a later attempt can deliver it again. A receiving application should persist its own deduplication record using the supplied idempotency key.

[Data model](docs/DATABASE.md) · [API contract](docs/API.md) · [Fault experiments](ENGINEERING_AUDIT.md) · [Polling measurements](BENCHMARKS.md)
