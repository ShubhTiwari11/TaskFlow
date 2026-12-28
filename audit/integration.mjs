import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { boot, register, cleanup, schema, sha256, client } from "./runtime.mjs";
import assert from "node:assert/strict";
import { serve } from "../integrations/briefing/service.mjs";
const service = await serve();
try {
  const { url, api } = await boot(18100, 4);
  for (const [name, path] of [
    ["summarize", "digest"],
    ["extract-actions", "actions"],
    ["handoff", "handoff"],
  ])
    await register(api, name, path);
  const { secret } = await api("/admin/keys", { name: "briefing" });
  const key = (await api("/admin/settings")).keys[0];
  const app = client(url, secret);
  await assert.rejects(app("/admin/settings"), /403/);
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ["integrations/briefing/app.mjs"],
    {
      env: { API: url, TASKFLOW_KEY: secret },
      timeout: 40000,
    },
  );
  await api("/admin/keys/" + key.id, undefined, "DELETE");
  await assert.rejects(app("/overview"), /401/);
  const report = JSON.parse(stdout);
  const deliveries = service.calls.filter((c) => c.path === "/handoff");
  assert.equal(deliveries.length, 2);
  assert.deepEqual(deliveries[0], deliveries[1]);
  assert.deepEqual([...service.inbox.values()], [report.briefing.actions]);
  console.log(
    JSON.stringify(
      {
        schema,
        sha256,
        adminDenied: 403,
        revoked: 401,
        calls: service.calls,
        inbox: [...service.inbox.values()],
        ...report,
      },
      null,
      2,
    ),
  );
} finally {
  await cleanup();
  await service.close();
}
