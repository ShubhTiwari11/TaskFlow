# Incident briefing — independent Node 24+ client and receiver

`app.mjs` is a CLI application with no runtime dependencies other than Node. It knows the versioned HTTP contract, a service key and three integration names. It cannot register endpoints or read admin settings. `service.mjs` is the receiving application; it never connects to PostgreSQL. Both files can be copied outside this repository.

```text
incident text ──┬── summary ─┐
                └── actions ─┴── package(actions) ── notify
```

The summary and action list use the same input independently. Packaging waits for both and wraps the action output, then the notification POST sends that package. The receiver deliberately returns 503 once per new delivery key, checks the JSON shape and stores the action list in a bounded, in-memory inbox. This simulates a transient outage, not durable notification delivery. The CLI reads both branches back and assembles a handoff brief. It resubmits the same request key to check deduplication. 

## Run manually

1. In a separate terminal run `node integrations/briefing/service.mjs` (loopback port 19090).
2. Before starting a local development JVM, set:

```sh
export SPRING_PROFILES_ACTIVE=dev
export DEV_ENDPOINTS=http://127.0.0.1:19090/digest,http://127.0.0.1:19090/actions,http://127.0.0.1:19090/handoff
```

This **replaces** the default development destinations for that JVM. Use the same settings on every worker. Use a separate database/schema if you also run the original examples. Loopback refers to the receiver's machine; run the JVM natively for this example.

3. As an operator, register the endpoints in **Integrations** as `summarize`, `extract-actions` and `handoff`, respectively. Generate a dedicated key under **API keys**.
4. Set `TASKFLOW_KEY` privately in the client shell. Run:

```sh
API=http://127.0.0.1:8080/api/v1 node integrations/briefing/app.mjs
```

Expected: `COMPLETED`, two action items and two notification attempts. The client creates a definition per invocation. Revoke the key after testing. For an automated operator + client + receiver check, see [the audit](../../ENGINEERING_AUDIT.md). The audit runner hosts the receiver and spawns the client in a separate process with only `API` and `TASKFLOW_KEY` in its environment.
