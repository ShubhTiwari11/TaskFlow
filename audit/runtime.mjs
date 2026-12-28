import { spawn } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";

const db = process.env.TEST_DB;
assert.match(
  db ?? "",
  /^jdbc:postgresql:\/\/127\.0\.0\.1:\d+\/\w+$/,
  "Specify a loopback TEST_DB",
);
const jar = "backend/target/taskflow-1.0.0.jar";
export const sha256 = createHash("sha256")
  .update(readFileSync(jar))
  .digest("hex");
export const schema = "audit_" + randomUUID().replaceAll("-", "");
const admin = randomUUID();
const children = new Set();
export function client(url, token) {
  return async (path, body, method = body ? "POST" : "GET", headers = {}) => {
    const response = await fetch(url + path, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(6000),
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) throw Error(`${path} HTTP ${response.status}`);
    return text && JSON.parse(text);
  };
}
export async function until(check, ms = 45000, interval = 50) {
  const stop = performance.now() + ms;
  do {
    const value = await check();
    if (value) return value;
    await wait(interval);
  } while (performance.now() < stop);
  throw Error(`Timeout: ${check}`);
}
export async function boot(port, slots = 1, namespace = schema, ui = false) {
  const url = `http://127.0.0.1:${port}/api/v1`;
  const child = spawn(
    process.env.JAVA_HOME + "/bin/java",
    ["-Xmx240m", "-jar", jar],
    {
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        DB_PASSWORD: process.env.DB_PASSWORD ?? "",
        DB_URL: `${db}?currentSchema=${namespace}`,
        SPRING_FLYWAY_SCHEMAS: namespace,
        ADMIN_TOKEN: admin,
        DEV_ENDPOINTS: ["digest", "actions", "handoff"].map(endpoint).join(","),
        SPRING_PROFILES_ACTIVE: "dev",
        SERVER_PORT: String(port),
        WORKERS: String(slots),
        BIND_ADDRESS: "127.0.0.1",
        ...(ui
          ? {
              SPRING_WEB_RESOURCES_STATIC_LOCATIONS: new URL(
                "../frontend/dist/",
                import.meta.url,
              ).href,
            }
          : {}),
      },
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  children.add(child);
  child.once("exit", () => children.delete(child));
  let logs = "";
  child.stdout.on("data", (chunk) => {
    logs = (logs + chunk).slice(-16000);
  });
  const api = client(url, admin);
  await until(
    async () => {
      if (!children.has(child))
        throw Error("Child failed to start: " + logs.slice(-1500));
      try {
        return await api("/overview");
      } catch (e) {
        if (e.cause?.code !== "ECONNREFUSED") throw e;
      }
    },
    30000,
    200,
  );
  return { url, api, child, logs: () => logs, ...(ui ? { admin } : {}) };
}
export async function stop({ child }, signal = "SIGTERM") {
  if (!children.has(child)) return;
  const exit = once(child, "exit");
  child.kill(signal);
  await exit;
}
export async function cleanup() {
  await Promise.all([...children].map((child) => stop({ child }, "SIGKILL")));
}
function endpoint(path) {
  return `http://127.0.0.1:19090/${path}`;
}
export async function register(api, name, path) {
  await api("/admin/destinations", { name, endpoint: endpoint(path) });
}
export async function execute(api, workflow, input = {}) {
  const { id } = await api("/executions", { workflow, input });
  return until(
    async () => {
      const run = await api("/executions/" + id);
      return run.status !== "RUNNING" && run;
    },
    45000,
    25,
  );
}
