import { api, run } from "./client.mjs";
import assert from "node:assert/strict";
import { cpus, totalmem } from "node:os";
const rounds = Number(process.env.ROUNDS ?? 5),
  concurrency = Number(process.env.CONCURRENCY ?? 4);
const summary = (values) => {
  const sorted = values.toSorted((a, b) => a - b);
  return Object.fromEntries(
    [0.5, 0.95, 0.99].map((p) => [
      `p${p * 100}`,
      sorted[Math.ceil(p * sorted.length) - 1],
    ]),
  );
};
console.log({
  rounds,
  concurrency,
  warmup: 1,
  cpu: cpus()[0].model,
  memory: totalmem(),
  node: process.version,
});
const create = async (name, tasks) =>
  (await api("/workflows", { name, tasks })).id;
const tasks = Array.from({ length: 4 }, (_, i) => ({
  key: `stage-${i}`,
  type: "DELAY",
  delayMs: 400,
}));
const par = await create("Concurrent stages", tasks);
const seq = await create(
  "Sequential stages",
  tasks.map((t, i) => ({ ...t, dependsOn: i ? [tasks[i - 1].key] : [] })),
);
const fast = await create("Metadata ingestion", [
  { key: "fields", type: "JSON_TRANSFORM", operation: "KEYS" },
]);
const large = {
  name: "Large graph",
  tasks: Array.from({ length: 10000 }, (_, i) => ({
    key: `n${i}`,
    type: "NO_OP",
    dependsOn: i ? [`n${i - 1}`] : [],
  })),
};
const parallel = [],
  sequential = [],
  validation = [],
  latency = [];
let submissionMs = 0,
  wall = 0;
for (let r = 0; r <= rounds; r++) {
  for (const [id, samples] of [
    [par, parallel],
    [seq, sequential],
  ]) {
    const state = await run(id);
    assert.equal(state.status, "COMPLETED");
    if (r) samples.push(Date.parse(state.finished) - Date.parse(state.started));
  }
  const start = performance.now();
  await api("/validate", large);
  if (r) validation.push(performance.now() - start);
  const stamp = performance.now();
  const runs = await Promise.all(
    Array.from({ length: concurrency }, async () => {
      const now = performance.now();
      const run = await api("/executions", {
        workflow: fast,
        input: { round: r },
      });
      if (r) latency.push(performance.now() - now);
      return run.id;
    }),
  );
  if (r) submissionMs += performance.now() - stamp;
  for (const id of runs) {
    let status;
    do {
      if (performance.now() - stamp > 60000) throw Error("Timed out");
      await new Promise((resolve) => setTimeout(resolve, 30));
      status = (await api("/executions/" + id)).status;
    } while (status === "RUNNING");
    assert.equal(status, "COMPLETED");
  }
  if (r) wall += performance.now() - stamp;
}
console.log({
  parallelMs: summary(parallel),
  sequentialMs: summary(sequential),
  validationMs: summary(validation),
  submissionMs: summary(latency),
  submissionsPerSecond: (latency.length * 1000) / submissionMs,
  observedTasksPerSecond: (latency.length * 1000) / wall,
});
