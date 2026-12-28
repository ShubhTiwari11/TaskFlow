import { createServer } from "node:http";
import { once } from "node:events";

// Development-only incident processor. No TaskFlow libraries or database access.
export async function serve(port = 19090) {
  const calls = [];
  const inbox = new Map();
  const server = createServer(async (req, res) => {
    const reply = (code, body = {}) =>
      res
        .writeHead(code, { "Content-Type": "application/json" })
        .end(JSON.stringify(body));
    try {
      if (req.method !== "POST") return reply(405);
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 65536) return reply(413);
        chunks.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString());
      const key = req.headers["idempotency-key"],
        correlation = req.headers["x-correlation-id"];
      if (!key || !correlation) return reply(400);
      if (calls.length >= 1024) calls.shift();
      calls.push({ path: req.url, key, correlation });
      switch (req.url) {
        case "/digest": {
          const words = body.text.trim().split(/\s+/);
          return reply(200, {
            words: words.length,
            preview: words.slice(0, 10).join(" "),
          });
        }
        case "/actions":
          return reply(200, {
            actions: body.text
              .split("\n")
              .filter((line) => line.startsWith("TODO:")),
          });
        case "/handoff": {
          if (!Array.isArray(body.value?.actions)) return reply(422);
          // Deliberate first-delivery outage. Deduplicate successful replays in this process.
          if (!inbox.has(key)) {
            if (inbox.size >= 1024) inbox.delete(inbox.keys().next().value);
            inbox.set(key, null);
            return reply(503);
          }
          if (!inbox.get(key)) inbox.set(key, body.value.actions);
          return reply(200, { accepted: true, correlation });
        }
        default:
          return reply(404);
      }
    } catch {
      return reply(400);
    }
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return {
    calls,
    inbox,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
if (import.meta.main) await serve();
