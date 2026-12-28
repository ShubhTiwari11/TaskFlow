import {
  boot,
  stop,
  cleanup,
  schema,
  sha256,
  register,
  execute,
} from "./runtime.mjs";
import { serve } from "../integrations/briefing/service.mjs";
import { cpus, totalmem, arch, release, platform } from "node:os";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const service = await serve();
const warmups = 5,
  rounds = 30;
const environment = {
  cpu: cpus()[0].model,
  logicalCPUs: cpus().length,
  ram: totalmem(),
  arch: arch(),
  platform: platform(),
  kernel: release(),
  node: process.version,
  java: execFileSync(`${process.env.JAVA_HOME}/bin/java`, ["--version"], {
    encoding: "utf8",
  }).trim(),
};
const data = {
  schema,
  sha256,
  environment,
  warmups,
  rounds,
  started: new Date(),
  results: [],
};
const input = { text: "Incident review and mitigation summary.\n".repeat(750) };
const jobs = ["delay", "http"].map((kind) => ({
  name: kind,
  tasks: Array.from({ length: 4 }, (_, i) => ({
    key: `unit-${i}`,
    ...(kind === "delay"
      ? { type: "DELAY", delayMs: 240 }
      : { type: "HTTP_REQUEST", integration: "digest" }),
  })),
}));
const micros = (value) =>
  Date.parse(value) * 1000 +
  Number(
    value
      .match(/\.(\d+)/)?.[1]
      .padEnd(6, "0")
      .slice(3, 6) ?? 0,
  );
try {
  const machines = [];
  for (const slots of [1, 4]) {
    const worker = await boot(18200 + slots, slots, `${schema}_${slots}`);
    await register(worker.api, "digest", "digest");
    const workflows = {};
    for (const spec of jobs)
      workflows[spec.name] = (await worker.api("/workflows", spec)).id;
    machines.push({ worker, slots, workflows });
  }
  for (const spec of jobs) {
    const payload = spec.name === "http" ? input : {};
    const samples = [];
    for (let i = -warmups; i < rounds; i++) {
      for (const { worker, slots, workflows } of i % 2
        ? machines.toReversed()
        : machines) {
        const start = performance.now();
        const run = await execute(worker.api, workflows[spec.name], payload);
        const wallMs = performance.now() - start;
        assert.equal(run.status, "COMPLETED");
        assert.equal(run.completed, 4);
        assert.equal(run.retries, 0);
        if (spec.name === "http")
          for (const t of run.tasks) assert.equal(t.output.words, 3750);
        const overlap = run.tasks.some((t) =>
          run.tasks.some(
            (u) =>
              t.id !== u.id &&
              micros(t.started) < micros(u.finished) &&
              micros(u.started) < micros(t.finished),
          ),
        );
        if (slots === 1) assert(!overlap);
        if (spec.name === "delay" && slots === 4) assert(overlap);
        samples.push({
          iteration: i,
          slots,
          id: run.id,
          started: run.started,
          finished: run.finished,
          ms: (micros(run.finished) - micros(run.started)) / 1000,
          wallMs,
          overlap,
        });
      }
    }
    data.results.push({
      spec,
      inputBytes: Buffer.byteLength(JSON.stringify(payload)),
      samples,
    });
  }
  data.httpRequests = service.calls.length;
  assert.equal(data.httpRequests, 2 * (rounds + warmups) * 4);
  data.finished = new Date();
  for (const { worker } of machines) await stop(worker);
  console.log(JSON.stringify(data, null, 2));
} finally {
  await cleanup();
  await service.close();
}
