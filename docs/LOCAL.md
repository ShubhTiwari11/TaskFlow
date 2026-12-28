# Native development and verification

Use a JDK 21 `JAVA_HOME`, Node 24+, npm and PostgreSQL 17. Create a local database owned by `taskflow` with schema creation privileges. The following example assumes a database called `taskflow` on port 5432. Adjust the URL to your installation. Export `DB_PASSWORD` securely in each shell that connects to PostgreSQL. The backend reads process environment variables, not Compose’s `.env` file.

From the repository root in separate terminals:

```sh
# 1. Demo HTTP destinations
node examples/demo.mjs
```

```sh
# 2. API and workers. Keep the generated token private for dashboard sign-in.
export DB_URL=jdbc:postgresql://127.0.0.1:5432/taskflow
export ADMIN_TOKEN="$(openssl rand -hex 32)"
export SPRING_PROFILES_ACTIVE=dev
(cd backend && ./mvnw spring-boot:run)
```

```sh
# 3. Dashboard
(cd frontend && npm ci && npm run dev)
```

Open `http://127.0.0.1:5173` and enter the token from terminal 2. Vite proxies `/api` to `127.0.0.1:8080`. The demo service listens on loopback port 9090. To run the example client in another shell, securely supply the same `ADMIN_TOKEN` and run `TOKEN="$ADMIN_TOKEN" node examples/client.mjs --register`.

## Tests without Docker

Set `TEST_DB` to a **dedicated** local JDBC database without URL parameters. Tests create fresh schemas and leave them for inspection. Do not point these commands at production.

```sh
export TEST_DB=jdbc:postgresql://127.0.0.1:5432/taskflow_test
(cd backend && ./mvnw clean verify)
(cd frontend && npm ci && npm run lint && npm test && npm run build)
node audit/ui.mjs
```

`audit/ui.mjs` requires Chrome. It starts an isolated JVM on port 18400, serves the compiled dashboard and runs Playwright. To use an already running **packaged** app instead, supply its admin token and run `(cd frontend && UI_URL=http://127.0.0.1:8088 ADMIN_TOKEN="$ADMIN_TOKEN" npm run e2e)`. This creates a definition and an execution on that instance.

The [engineering audit](../ENGINEERING_AUDIT.md) describes the two-JVM fault tests and standalone integration. Use [the controlled benchmark](../BENCHMARKS.md) for performance comparisons. `examples/benchmark.mjs` and `examples/recovery.mjs` are separate development smoke tests.
