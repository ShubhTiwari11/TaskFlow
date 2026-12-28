# TaskFlow controlled benchmark

**Question:** With the same graph and payload, how does one executor slot compare with four? The controlled runs change `WORKERS`, not dependency edges. The separate `examples/benchmark.mjs` smoke test changes topology and is excluded.

## Results

Times are milliseconds from PostgreSQL `runs.started` to `runs.finished`. Throughput uses the client's submission-to-observed-completion wall time, including polling. Each row excludes 5 warm-ups and contains **30 successful workflows** (120 measured tasks). There were no retries. The public [timing samples](audit/samples.json) retain measured durations without absolute timestamps, identifiers, payloads or warm-up traces.

| Workload | Slots | Mean | Median | P95 | Mean reduction vs 1 | Workflows/s | Tasks/s | Runs with task overlap |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Synthetic delay | 1 | 1247.62 | 1238.30 | 1295.63 | baseline | 0.788 | 3.15 | 0/30 |
| Synthetic delay | 4 | 327.89 | 304.94 | 390.27 | 73.72% | 2.850 | 11.40 | 30/30 |
| Local HTTP digest | 1 | 573.21 | 595.89 | 615.17 | baseline | 1.674 | 6.69 | 0/30 |
| Local HTTP digest | 4 | 109.40 | 129.77 | 153.17 | 80.92% | 7.403 | 29.61 | 30/30 |

Median reductions were 75.37% for delays and 78.22% for HTTP. Overlap means intersecting database task intervals, not simultaneous CPU execution or proof that HTTP requests overlapped at the receiver.

## Why did four slots give a 5.24× HTTP latency ratio?

The one-slot baseline spends most of its time **between tasks**. [Dispatcher.dispatch](backend/src/main/java/io/taskflow/Dispatcher.java) takes a snapshot of free slots, submits at most that many claims, then waits 150 ms after the poll finishes. A fast completion does not immediately trigger another poll. Four ready roots can therefore take four polls with one slot but only one poll with four slots.

An independent Python calculation matched all 140 original start/end timestamp pairs to PostgreSQL and checked all 560 task rows for success on attempt one. It recomputed means, medians, nearest-rank P95s, overlap and throughput, using the client timer for throughput. The following breakdown uses only the 60 measured HTTP runs. Each row sums to the mean workflow time before rounding.

| Mean time (ms) | One slot | Four slots |
|---|---:|---:|
| Submission to first task start (`first`) | 101.23 | 97.45 |
| Gaps between active task intervals (`idle`) | 456.09 | 0.00 |
| Time with at least one active task (`union`) | 15.44 | 11.45 |
| Last task finish to run finish (`tail`) | 0.45 | 0.49 |
| **Workflow** | **573.21** | **109.40** |

The 456.09 ms difference in gaps accounts for **98.3%** of the 463.81 ms mean latency difference. Starts averaged 156.07 ms apart with one slot versus 2.07 ms with four. This supports the polling explanation. The gap includes database and scheduling overhead; it is not a direct trace of the scheduler. The 5.24× ratio describes **workflow latency**, not CPU scaling, HTTP service speed or a universal concurrency gain. A work-conserving sequential baseline could produce a much smaller difference.

To reproduce the breakdown after a new run, use the generated schema prefix plus `_1` or `_4` as the PostgreSQL search path. Match `id` to the harness results, excluding `iteration < 0`. The following read-only query yields the offsets used for each task:

```sql
SELECT r.id, 1000 * extract(epoch FROM r.finished - r.started) AS run_ms,
       1000 * extract(epoch FROM t.started - r.started) AS start_ms,
       1000 * extract(epoch FROM t.finished - r.started) AS end_ms
FROM runs r JOIN tasks t ON t.run = r.id
ORDER BY r.id, t.started;
```

For each run, merge overlapping intervals, sum their lengths for `union` and sum uncovered gaps from first start to last finish for `idle`. `starts` is the first-to-last start span divided by three. The statistics script verifies the phase totals for published samples. Fresh harness output contains run times only; recovering the phase breakdown requires the task rows.

## Workloads and controls

- Each graph contains four independent, identically configured tasks with distinct keys. No retry or join work is timed. Both configurations have exactly the same task definitions and input for a workload.
- **Synthetic:** four Java `DELAY` tasks, 240 ms each, `{}` input. Ideal delay-only critical paths are 960 and 240 ms; observed times include engine overhead.
- **External HTTP:** four `HTTP_REQUEST` tasks POST the same 30,761-byte JSON input to `/digest` on a Node service outside the JVM. The service splits text into words and constructs a preview; the harness checks every result for 3,750 words. It received 280 real HTTP requests including warm-ups. No sleeps, retry injection, internet service, TLS or WAN traffic in this measurement. Node runs in the benchmark driver process, separate from both Java processes.
- Two JVMs from the same JAR, identical 240 MiB maximum heaps, same PostgreSQL instance and separate fresh schemas and ports. One process has one slot and the other four. One workflow in flight across the experiment. Pair order alternates (15 measured pairs each way) to reduce order bias. Poll interval 25 ms. Five warm-ups per workload per configuration; 140 total workflows including 20 warm-ups. The two workloads were measured separately, delay first.
- Arithmetic mean; median averages sorted positions 15 and 16. Nearest-rank P95 is sorted position 29. Reduction = `100 × (1 − four-slot time / one-slot time)`. Throughput = `30 / sum(measured wall seconds)`; tasks/s = four times workflow throughput. Timestamps retain microseconds. No rejected samples or outlier trimming.
- **Limitations:** closed-loop throughput, not maximum capacity. One laptop, one session, no CPU isolation, small tail sample and no independent replication. Background desktop and local development processes shared hardware. Do not extrapolate to production load, CPU-bound work, public services or multi-host scaling.

## Environment and reproduction

2026-12-28. Apple M1 arm64, 8 logical CPUs, 8 GiB RAM, macOS 26.6.2 (Darwin 25.6.0), Corretto 21.0.13.1, Spring Boot 3.5.16, PostgreSQL 17.12 native and Node 26.15.0. The runner records the JAR SHA-256. New builds may differ in archive timestamps.

From the repository root, set `JAVA_HOME` to JDK 21 and use a dedicated local PostgreSQL database where `taskflow` can create schemas. Set `DB_PASSWORD` if required. Ports 18201, 18204 and 19090 must be free. Run separately from the integration harness.

```sh
export TEST_DB=jdbc:postgresql://127.0.0.1:55432/postgres
(cd backend && ./mvnw -ntp clean verify)
node audit/benchmark.mjs > .local-benchmark.json
node audit/statistics.mjs .local-benchmark.json
# Recompute the published table without starting any services:
node audit/statistics.mjs
```

The harness starts and stops its own processes and leaves unique schemas for inspection. [Runner](audit/benchmark.mjs) · [statistics](audit/statistics.mjs) · [service](integrations/briefing/service.mjs) · [engineering audit](ENGINEERING_AUDIT.md).
