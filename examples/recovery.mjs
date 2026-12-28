import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";

// Only interrupt JVMs started here. Use a fresh schema so no other runs are affected.
if (
  !process.env.TEST_DB?.startsWith("jdbc:postgresql://127.0.0.1:") ||
  process.env.TEST_DB.includes("?")
)
  throw Error("Set TEST_DB to a loopback JDBC URL without parameters");
const schema = "recovery_" + randomUUID().replaceAll("-", "");
process.env.TOKEN = randomUUID();
const children = [];
async function boot(port) {
  const child = spawn(
    process.env.JAVA_HOME ? `${process.env.JAVA_HOME}/bin/java` : "java",
    ["-Xmx220m", "-jar", "backend/target/taskflow-1.0.0.jar"],
    {
      stdio: ["ignore", "ignore", "inherit"],
      env: {
        ...process.env,
        DB_URL: process.env.TEST_DB + "?currentSchema=" + schema,
        SPRING_FLYWAY_SCHEMAS: schema,
        ADMIN_TOKEN: process.env.TOKEN,
        SERVER_PORT: String(port),
        WORKERS: "1",
        BIND_ADDRESS: "127.0.0.1",
      },
    },
  );
  children.push(child);
  const url = `http://127.0.0.1:${port}/api/v1`;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw Error("Worker failed to start");
    const ready = await fetch(url + "/overview", {
      headers: { Authorization: "Bearer " + process.env.TOKEN },
    }).then(
      (r) => r.ok,
      () => false,
    );
    if (ready) return { child, url };
    await wait(300);
  }
  throw Error("Worker startup timeout");
}
try {
  const first = await boot(18081);
  const second = await boot(18082);
  const request = async (path, body) => {
    const response = await fetch(second.url + path, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + process.env.TOKEN,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    assert(response.ok);
    return response.json();
  };
  const { id: workflow } = await request("/workflows", {
    name: "Interruption test",
    tasks: ["a", "b"].map((key) => ({
      key,
      type: "DELAY",
      delayMs: 4000,
      retries: 1,
    })),
  });
  const { id } = await request("/executions", { workflow });
  const path = "/executions/" + id;
  for (let i = 0; i < 30; i++) {
    if ((await request(path)).tasks.every((t) => t.status === "RUNNING")) break;
    await wait(100);
  }
  const active = (await request("/overview")).workers;
  assert.equal(active.filter((w) => w.active === 1).length, 2);
  first.child.kill("SIGKILL");
  const start = Date.now();
  for (let i = 0; i < 90; i++) {
    const run = await request(path);
    if (run.status === "COMPLETED") {
      assert.equal(run.retries, 1);
      const attempts = await request(
        `/tasks/${run.tasks.find((t) => t.attempt === 2).id}/attempts`,
      );
      assert.deepEqual(
        attempts.map((a) => a.status),
        ["SUCCEEDED", "LEASE_EXPIRED"],
      );
      assert.notEqual(attempts[0].worker, attempts[1].worker);
      console.log({
        schema,
        recoveryMs: Date.now() - start,
        attempts: attempts.map((a) => a.status),
      });
      break;
    }
    assert.equal(run.status, "RUNNING");
    if (i === 89) throw Error("Recovery timeout");
    await wait(500);
  }
} finally {
  for (const child of children) if (!child.killed) child.kill("SIGTERM");
}
