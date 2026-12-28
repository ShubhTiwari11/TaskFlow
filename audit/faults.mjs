import assert from "node:assert/strict";
import { boot, stop, cleanup, schema, sha256, until } from "./runtime.mjs";

const evidence = { schema, sha256, events: [], fanIn: [] };
const mark = (name, details = {}) =>
  evidence.events.push({ name, time: new Date(), ...details });
const compare = (a, b) => Date.parse(a) - Date.parse(b);
let first, second;
async function pair() {
  first = await boot(18301);
  const owner = await until(async () =>
    (await first.api("/overview")).workers.find((w) => w.healthy),
  );
  second = await boot(18302);
  const workers = await until(async () => {
    const workers = (await second.api("/overview")).workers.filter(
      (w) => w.healthy,
    );
    return workers.length === 2 && workers;
  });
  mark("boot", {
    first: owner.id,
    workers: workers.map((w) => w.id),
    pids: [first.child.pid, second.child.pid],
  });
  return owner.id;
}
const api = (...args) => second.api(...args);
const snapshot = (id) => api(`/executions/${id}`);
const history = (t) => api(`/tasks/${t.id}/attempts`);
const define = async (name, tasks) =>
  (await api("/workflows", { name, tasks })).id;
const start = async (workflow) => (await api("/executions", { workflow })).id;
const terminal = (id) =>
  until(async () => {
    const run = await snapshot(id);
    return run.status !== "RUNNING" && run;
  });
async function record(id) {
  const run = await terminal(id);
  const tasks = await Promise.all(
    run.tasks.map(async (t) => ({
      id: t.id,
      key: t.key,
      status: t.status,
      attempts: await history(t),
    })),
  );
  for (const task of tasks) {
    assert.equal(
      task.attempts.length,
      new Set(task.attempts.map((a) => a.number)).size,
    );
    assert(task.attempts.every((a) => a.finished));
  }
  return { id, status: run.status, tasks, retries: run.retries };
}
const diamond = (delayMs) => [
  ...["left", "right"].map((key) => ({
    key,
    type: "DELAY",
    delayMs,
    retries: 1,
  })),
  { key: "join", type: "NO_OP", dependsOn: ["left", "right"] },
];
function verifyJoin(run) {
  assert.equal(run.status, "COMPLETED");
  const [a, b, c] = run.tasks;
  assert.equal(c.attempts.length, 1);
  for (const p of [a, b]) {
    assert.equal(p.attempts[0].status, "SUCCEEDED");
    assert(compare(c.attempts[0].started, p.attempts[0].finished) >= 0);
  }
}
async function bothRunning(workflow, owner) {
  const id = await start(workflow);
  const roots = await until(async () => {
    const roots = (await snapshot(id)).tasks.slice(0, 2);
    return roots.every((t) => t.status === "RUNNING") && roots;
  }, 4000);
  const running = await Promise.all(
    roots.map(async (t) => (await history(t))[0]),
  );
  assert.equal(new Set(running.map((a) => a.worker)).size, 2);
  const task = running.find((a) => a.worker === owner).task;
  mark("both claimed", { id, running });
  return { id, task };
}
function reclaimed(run, count) {
  verifyJoin(run);
  assert.equal(run.retries, count);
  const recovered = run.tasks.filter((t) => t.attempts.length === 2);
  assert.equal(recovered.length, count);
  for (const { attempts } of recovered) {
    assert.deepEqual(
      attempts.map((a) => a.status),
      ["SUCCEEDED", "LEASE_EXPIRED"],
    );
    assert.notEqual(attempts[0].worker, attempts[1].worker);
  }
}
try {
  let owner = await pair();
  const short = await define("Parallel join", diamond(350));
  for (let i = 0; i < 10; i++) {
    const run = await record(await start(short));
    verifyJoin(run);
    assert.equal(run.retries, 0);
    const [a, b] = run.tasks.map((t) => t.attempts[0]);
    assert.notEqual(a.worker, b.worker);
    assert(
      compare(a.started, b.finished) < 0 && compare(b.started, a.finished) < 0,
    );
    evidence.fanIn.push(run);
  }
  const timeout = await define("Exhaustion", [
    { key: "slow", type: "DELAY", delayMs: 200, timeoutMs: 60, retries: 2 },
    { key: "blocked", type: "NO_OP", dependsOn: ["slow"] },
  ]);
  const failed = (evidence.exhaustion = await record(await start(timeout)));
  assert.equal(failed.status, "FAILED");
  assert.equal(failed.retries, 2);
  assert.equal(failed.tasks[1].status, "SKIPPED");
  assert.equal(failed.tasks[1].attempts.length, 0);
  const tries = failed.tasks[0].attempts.toReversed();
  assert.equal(tries.length, 3);
  assert(tries.every((a) => a.status === "FAILED" && a.error === "Timeout"));
  for (let i = 1; i < 3; i++)
    assert(compare(tries[i].started, tries[i - 1].finished) >= 500 * i - 1);

  const long = await define("Recovery", diamond(3500));
  // Pause a live worker without allowing cleanup or lease renewal.
  const paused = await bothRunning(long, owner);
  assert(first.child.kill("SIGSTOP"));
  mark("SIGSTOP", paused);
  await until(async () => {
    const task = (await snapshot(paused.id)).tasks.find(
      (t) => t.id === paused.task,
    );
    return task.attempt === 2 && task.status === "RUNNING";
  });
  mark("attempt 2 running; SIGCONT", paused);
  assert(first.child.kill("SIGCONT"));
  const line = `Rejected stale result task=${paused.task} attempt=1 worker=${owner}`;
  await until(() => first.logs().includes(line), 10000);
  const state = await snapshot(paused.id);
  mark("stale result rejected", { line, status: state.status });
  evidence.fencing = await record(paused.id);
  reclaimed(evidence.fencing, 1);

  const crashed = await bothRunning(long, owner);
  await stop(first, "SIGKILL");
  mark("SIGKILL first", crashed);
  const killed = performance.now();
  evidence.crash = await record(crashed.id);
  evidence.crash.observedMs = performance.now() - killed;
  reclaimed(evidence.crash, 1);
  mark("survivor completed");
  await stop(second);

  owner = await pair();
  const interrupted = await bothRunning(long, owner);
  await Promise.all([stop(first, "SIGKILL"), stop(second, "SIGKILL")]);
  mark("both killed", interrupted);
  const startTime = performance.now();
  // Old worker identities remain in PostgreSQL until their heartbeat ages out.
  first = await boot(18301);
  second = await boot(18302);
  mark("restarted", { pids: [first.child.pid, second.child.pid] });
  evidence.restart = await record(interrupted.id);
  evidence.restart.observedMs = performance.now() - startTime;
  reclaimed(evidence.restart, 2);
  mark("restart completed");
  await Promise.all([stop(first), stop(second)]);
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  await cleanup();
}
