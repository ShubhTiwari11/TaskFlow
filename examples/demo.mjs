import { createServer } from "node:http";
const attempts = new Set();
createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > 100000) throw Error();
      chunks.push(chunk);
    }
    const input = JSON.parse(Buffer.concat(chunks).toString());
    const key = req.headers["idempotency-key"];
    if (req.url === "/retry" && !attempts.has(key)) {
      if (attempts.size >= 4096)
        attempts.delete(attempts.values().next().value);
      attempts.add(key);
      res.writeHead(503).end("{}");
      return;
    }
    const words = String(input.text ?? "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const result = {
      "/documents": {
        words: words.length,
        preview: words.slice(0, 10).join(" "),
      },
      "/meetings": {
        actions: String(input.text ?? "")
          .split("\n")
          .filter((line) => line.startsWith("TODO:")),
      },
      "/retry": {
        accepted: true,
        correlation: req.headers["x-correlation-id"],
      },
    }[req.url];
    res.writeHead(result ? 200 : 404).end(JSON.stringify(result ?? {}));
  } catch {
    res.writeHead(400).end("{}");
  }
}).listen(9090, process.env.BIND_ADDRESS ?? "127.0.0.1");
