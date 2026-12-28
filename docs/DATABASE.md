# PostgreSQL model

[Flyway V1](../backend/src/main/resources/db/migration/V1__engine.sql) is authoritative. Use a new migration for changes. Hibernate validates rather than creates the mapped schema.

```text
workflows 1──* definitions 1──* runs 1──* tasks 1──* attempts
```

- `workflows`: logical identity, archive flag, optimistic revision. A locked workflow row serializes definition version allocation.
- `definitions`: immutable `(workflow,version)`; JSONB stores the whole validated graph. The application never edits a published version.
- `runs`: input, definition ID, lifecycle timestamps, status and unique `(consumer,token)` when supplied. The request digest detects mismatched submissions.
- `tasks`: unique `(run,key)`, JSONB config, output, retry due time, attempt counter, worker and lease. Dependency keys are validated in Java. The GIN index supports JSON containment queries; partial B-tree indexes select eligible and expired work.
- `attempts`: composite `(task,number)`; each claim opens a row which closes once, including failures, cancellation and expiry.
- `workers`, `destinations`, `credentials`: liveness observations, approved endpoint bindings and key digests. Workers are referenced by identity text so history survives graceful deregistration.
- `history`: view over runs and definition metadata with completed and retry counts. Computed at read time; large installations should measure before adding summary tables.

Persistent records use `timestamptz`. Scheduling compares database time. Tasks transition `PENDING → READY → RUNNING → SUCCEEDED`, retry via READY, or terminate as FAILED, SKIPPED or CANCELLED. Run states are RUNNING, COMPLETED, FAILED and CANCELLED. Creation, claiming and outcome publication are separate atomic transactions. There is no transaction around external I/O.
