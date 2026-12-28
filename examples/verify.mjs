import assert from "node:assert/strict";
import { api, run } from "./client.mjs";
import { readFileSync } from "node:fs";
const parallel = JSON.parse(
  readFileSync(new URL("./parallel.json", import.meta.url)),
);
const specs = [
  parallel,
  {
    name: "Response timeout",
    tasks: [
      { key: "wait", type: "DELAY", delayMs: 900, timeoutMs: 300, retries: 1 },
    ],
  },
  {
    name: "Payload transformation",
    tasks: [{ key: "parse", type: "JSON_TRANSFORM", operation: "KEYS" }],
  },
  {
    name: "Service delivery",
    tasks: [
      { key: "send", type: "HTTP_REQUEST", integration: "retry", retries: 2 },
    ],
  },
  {
    name: "Delivery without retries",
    tasks: [{ key: "send", type: "HTTP_REQUEST", integration: "retry" }],
  },
];
const ids = [];
for (const spec of specs) {
  await api("/validate", spec);
  ids.push((await api("/workflows", spec)).id);
}
for (let round = 0; round < Number(process.env.ROUNDS ?? 1); round++) {
  const states = await Promise.all(ids.map((id) => run(id, { round })));
  assert.deepEqual(
    states.map((r) => r.status),
    ["COMPLETED", "FAILED", "COMPLETED", "COMPLETED", "FAILED"],
  );
  assert.equal(states[3].retries, 1);
  assert.equal(states[1].retries, 1);
  const [, a, b, c] = states[0].tasks;
  assert(
    Date.parse(a.started) < Date.parse(b.finished) &&
      Date.parse(b.started) < Date.parse(a.finished),
  );
  assert(
    Date.parse(c.started) >=
      Math.max(Date.parse(a.finished), Date.parse(b.finished)),
  );
  console.log(
    "Verified runs",
    states.map((r) => r.id),
  );
}
