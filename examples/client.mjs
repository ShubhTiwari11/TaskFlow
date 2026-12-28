import { readFileSync } from "node:fs";
const base = process.env.API ?? "http://127.0.0.1:8080/api/v1";
export async function api(path, body, headers = {}) {
  const res = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${process.env.TOKEN}`,
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status}: ${text}`);
  return text && JSON.parse(text);
}
export async function run(workflow, input = {}) {
  const { id } = await api(
    "/executions",
    { workflow, input },
    { "Idempotency-Key": crypto.randomUUID() },
  );
  for (let i = 0; i < 120; i++) {
    const state = await api("/executions/" + id);
    if (state.status !== "RUNNING") return state;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw Error("Run still active: " + id);
}
if (import.meta.main) {
  if (process.argv.includes("--register")) {
    const { allowed, destinations } = await api("/admin/settings");
    for (const endpoint of allowed.filter((x) => x.startsWith("http://"))) {
      const name = endpoint.split("/").at(-1);
      if (!destinations.some((d) => d.name === name))
        await api("/admin/destinations", { name, endpoint });
    }
  }
  for (const file of ["document", "meeting"]) {
    const spec = JSON.parse(
      readFileSync(new URL(`./${file}.json`, import.meta.url)),
    );
    const { id } = await api("/workflows", spec);
    const state = await run(id, {
      text: "TaskFlow engineering review\nTODO: Verify delivery",
    });
    console.log(
      state.id,
      state.status,
      state.tasks.map((t) => [t.key, t.attempt, t.output, t.error]),
    );
  }
}
