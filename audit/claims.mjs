import assert from "node:assert/strict";
import { serve } from "../integrations/briefing/service.mjs";
import { boot, cleanup, register, until, schema, sha256 } from "./runtime.mjs";
const service = await serve();
try {
  const a = await boot(18501, 2);
  const b = await boot(18502, 2);
  await register(a.api, "digest", "digest");
  const tasks = Array.from({ length: 32 }, (_, i) => ({
    key: `digest-${i}`,
    type: "HTTP_REQUEST",
    integration: "digest",
  }));
  const { id: workflow } = await a.api("/workflows", {
    name: "Contended delivery",
    tasks,
  });
  const results = await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      (i % 2 ? a : b).api(
        "/executions",
        { workflow, input: { text: "one delivery" } },
        "POST",
        { "Idempotency-Key": "one-logical-run" },
      ),
    ),
  );
  const id = results[0].id;
  assert(results.every((r) => r.id === id));
  const run = await until(async () => {
    const state = await a.api("/executions/" + id);
    return state.status !== "RUNNING" && state;
  });
  assert.equal(run.status, "COMPLETED");
  assert.equal(run.retries, 0);
  assert.equal(run.completed, tasks.length);
  const claims = [];
  for (const task of run.tasks) {
    const attempts = await b.api(`/tasks/${task.id}/attempts`);
    assert.equal(attempts.length, 1);
    assert.equal(attempts[0].number, 1);
    assert.equal(attempts[0].status, "SUCCEEDED");
    assert.equal(task.output.words, 2);
    claims.push({ ...attempts[0], key: task.key });
  }
  assert.equal(new Set(claims.map((c) => c.worker)).size, 2);
  assert.deepEqual(
    service.calls.map((c) => c.key).sort(),
    tasks.map((t) => `${id}:${t.key}`).sort(),
  );
  console.log(
    JSON.stringify(
      {
        schema,
        sha256,
        pids: [a.child.pid, b.child.pid],
        results,
        claims,
        calls: service.calls,
      },
      null,
      2,
    ),
  );
} finally {
  await cleanup();
  await service.close();
}
