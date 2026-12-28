# Integration guide

All `/api/v1` requests use `Authorization: Bearer <token>`. Use the admin token for initial configuration and a generated API key for a trusted application. Newly issued secrets are returned once and stored as SHA-256 digests. Use a fresh key per consumer. Swagger: `/swagger-ui/index.html`, OpenAPI: `/v3/api-docs`.

```sh
BASE=http://127.0.0.1:8088/api/v1
# Set TOKEN from the dashboard's API keys page.
curl -fsS "$BASE/validate" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' --data-binary @examples/parallel.json

WORKFLOW=$(curl -fsS "$BASE/workflows" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' --data-binary @examples/parallel.json | jq -r .id)

RUN=$(curl -fsS "$BASE/executions" -H "Authorization: Bearer $TOKEN" \
  -H "Idempotency-Key: pipeline-$WORKFLOW-1" -H 'Content-Type: application/json' \
  -d "{\"workflow\":$WORKFLOW,\"version\":1,\"input\":{\"batch\":42}}" | jq -r .id)
curl -fsS "$BASE/executions/$RUN" -H "Authorization: Bearer $TOKEN"
```

The optional key is scoped to the authenticated consumer. Retry with the same body, including JSON field order, to recover the original run ID. Reusing a key with a different parsed request yields 409. Omitting `version` picks the most recent version on initial submission.

| Method and path | Purpose |
|---|---|
| POST `/validate`, `/workflows` | Validate or persist `{name,tasks}`. Validation returns roots, adjacency and traversal. |
| GET `/workflows?q=&page=0&status=ACTIVE` | Latest versions, 50 per page. `ARCHIVED` also supported. |
| GET `/workflows/{id}` | All versions newest first |
| POST `/workflows/{id}/versions` | Append a new definition |
| PUT `/workflows/{id}/archive?archived=true&revision=0` | Archive/restore using the listed revision |
| POST `/executions` | Submit, returns `{id}` |
| GET `/executions?q=&status=&page=0&size=15` | Search by name or numeric run ID; size 1–100 |
| GET `/executions/{id}` | Snapshot with tasks, configuration, redacted input and results |
| POST `/executions/{id}/cancel` | Cancel unfinished work |
| GET `/tasks/{id}/attempts` | Newest attempt first, worker, timing and error |
| GET `/overview?hours=0` | Global totals, workers and 24 volume buckets. Hours filters the chart only; 0 covers all runs. Success rate excludes running and cancelled runs. |
| GET `/admin/settings` | Allowed destinations, registrations and key metadata |
| POST `/admin/destinations` | `{name,endpoint}` from the server allowlist |
| POST `/admin/keys`, DELETE `/admin/keys/{id}` | Generate with `{name}` or revoke |

Validation errors use problem details with a `detail` field. Authentication failures return 401, insufficient privilege 403. Pages are zero-based.

## Handler contract

Task fields: `key`, `type`, optional `dependsOn` array, `retries` (0–8), `timeoutMs` (1–120000, default 30000), `source` (direct prerequisite key, otherwise workflow input). The graph is static. No expression evaluation or user code.

- `NO_OP`: pass through input.
- `DELAY`: wait `delayMs` (0–120000); times out when longer than `timeoutMs`.
- `JSON_TRANSFORM`: `operation` is `WRAP` (`{"value":input}`), `KEYS` (object field names) or `COUNT` (container size).
- `HTTP_REQUEST`: `integration` selects a registered POST destination. Input is the JSON body. Return 2xx JSON, maximum 65536 response bytes. HTTP 408/429/5xx and transport/timeouts are retryable. Redirects are never followed. Side effects must tolerate redelivery using `Idempotency-Key: <run>:<task-key>`; `X-Correlation-ID: run-<run>` is shared by all tasks.

Add exact HTTPS paths to comma-separated `APPROVED_URLS` and restart. No query strings, fragments or embedded credentials. TaskFlow checks IPv4 addresses at startup and supplies only validated addresses to the HTTP client at connection time. IPv6-only services are unsupported. Use network egress controls as a second boundary. In `dev`, three predefined HTTP paths on the demo host are added by default. Register an approved endpoint in **Integrations**; workflows refer only to the assigned name.

Input limit: 65536 serialized characters. Credential-like field names are recursively redacted **before** execution and storage; free text cannot be reliably scrubbed. Never send secrets in inputs, definitions or results. Use a trusted adapter if the destination needs its own credentials.

See [Node client](../examples/client.mjs), [demo service](../examples/demo.mjs), [document](../examples/document.json) and [meeting](../examples/meeting.json) examples. Meeting text uses one `TODO:` line per action.

For an independent receiver see the [incident briefing app](../integrations/briefing/README.md). In `dev`, operators may replace the three default destinations using `DEV_ENDPOINTS`, a comma-separated list of exact HTTP URLs with explicit ports on `127.0.0.1` (or `demo` when configured in Compose). This list is ignored outside `dev`. Destination registration still requires an admin token. The client uses only `POST /validate`, `POST /workflows`, `POST /executions`, `GET /executions/{id}` and `GET /tasks/{id}/attempts`.
