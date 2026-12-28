import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const data = JSON.parse(
  readFileSync(process.argv[2] ?? "audit/samples.json"),
);
const sum = (values) => values.reduce((s, v) => s + v, 0);
for (const { spec, samples } of data.results) {
  const summary = [1, 4].map((slots) => {
    const runs = samples.filter((s) => s.slots === slots && s.iteration >= 0);
    const n = runs.length;
    assert(n >= 30 && n === data.rounds);
    const times = runs.map((s) => s.ms).sort((a, b) => a - b);
    if (runs.every((s) => s.idle !== undefined)) {
      for (const s of runs) {
        assert(Math.abs(s.first + s.idle + s.union + s.tail - s.ms) < 0.001);
      }
      console.log(spec.name, slots, "mean ms by phase", Object.fromEntries(
        ["first", "idle", "union", "tail", "starts"].map(k => [k, sum(runs.map(s => s[k])) / n])
      ));
    }
    const rate = (1000 * n) / sum(runs.map((s) => s.wallMs));
    return {
      slots,
      n,
      mean: sum(times) / n,
      median: (times[Math.floor((n - 1) / 2)] + times[Math.floor(n / 2)]) / 2,
      p95: times[Math.ceil(n * 0.95) - 1],
      workflowsPerSec: rate,
      tasksPerSec: rate * spec.tasks.length,
      overlap: runs.filter((r) => r.overlap).length,
    };
  });
  const [a, b] = summary;
  console.log(spec.name, summary, {
    meanTimeRatio: a.mean / b.mean,
    meanReductionPercent: 100 * (1 - b.mean / a.mean),
    medianReductionPercent: 100 * (1 - b.median / a.median),
  });
}
