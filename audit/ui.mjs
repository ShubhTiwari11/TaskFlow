import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { boot, schema, stop, cleanup } from "./runtime.mjs";
try {
  const app = await boot(18400, 4, schema, true);
  const { stdout } = await promisify(execFile)("npm", ["run", "e2e"], {
    cwd: "frontend",
    env: {
      ...process.env,
      ADMIN_TOKEN: app.admin,
      UI_URL: new URL(app.url).origin + "/",
    },
  });
  console.log(stdout);
  await stop(app);
} catch (e) {
  console.error(e.stdout ?? e.message);
  process.exitCode = 1;
} finally {
  await cleanup();
}
