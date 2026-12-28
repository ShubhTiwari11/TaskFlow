// Standalone Node application. Only its operator provisions destinations and a key.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";

const { API, TASKFLOW_KEY } = process.env;
if (!TASKFLOW_KEY || !API) throw Error("Set API and TASKFLOW_KEY");
async function request(path, body, headers = {}) {
  const response = await fetch(API + path, {
    method: body ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(5000),
    headers: {
      Authorization: `Bearer ${TASKFLOW_KEY}`,
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw Error(`${path}: HTTP ${response.status}`);
  return response.json();
}

const spec = {
  name: "Incident handoff briefing",
  tasks: [
    { key: "summary", type: "HTTP_REQUEST", integration: "summarize" },
    { key: "actions", type: "HTTP_REQUEST", integration: "extract-actions" },
    {
      key: "package",
      type: "JSON_TRANSFORM",
      operation: "WRAP",
      source: "actions",
      dependsOn: ["summary", "actions"],
    },
    {
      key: "notify",
      type: "HTTP_REQUEST",
      integration: "handoff",
      source: "package",
      dependsOn: ["package"],
      retries: 2,
    },
  ],
};
const input = {
  text: "Incident resolved after rolling back the cache configuration.\nTODO: Add deployment guardrails\nTODO: Review alert thresholds",
};
assert.deepEqual((await request("/validate", spec)).roots, [
  "summary",
  "actions",
]);
const { id: workflow, version } = await request("/workflows", spec);
const body = { workflow, version, input };
const headers = { "Idempotency-Key": randomUUID() };
const { id } = await request("/executions", body, headers);
assert.equal((await request("/executions", body, headers)).id, id);
const deadline = Date.now() + 30000;
let run;
do {
  if (Date.now() > deadline) throw Error("Run deadline exceeded");
  await wait(100);
  run = await request("/executions/" + id);
} while (run.status === "RUNNING");
assert.equal(run.status, "COMPLETED");
const tasks = Object.fromEntries(run.tasks.map((t) => [t.key, t]));
const { summary, actions, notify } = tasks;
assert.deepEqual(actions.output.actions, input.text.split("\n").slice(1));
assert.equal(summary.output.words, input.text.split(/\s+/).length);
assert.deepEqual(tasks.package.output, { value: actions.output });
assert.equal(notify.output.accepted, true);
assert.equal(notify.output.correlation, `run-${id}`);
const attempts = (await request(`/tasks/${notify.id}/attempts`)).reverse();
assert.deepEqual(
  attempts.map((a) => a.status),
  ["FAILED", "SUCCEEDED"],
);
assert.equal(attempts[0].error, "HTTP 503");
console.log(
  JSON.stringify(
    {
      workflow,
      id,
      status: run.status,
      briefing: { summary: summary.output, ...tasks.package.output.value },
      tasks: run.tasks.map(({ key, started, finished, output, config }) => ({
        key,
        started,
        finished,
        output,
        source: config.source,
        dependsOn: config.dependsOn,
      })),
      attempts,
    },
    null,
    2,
  ),
);
