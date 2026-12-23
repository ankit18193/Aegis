# Phase 17 — Performance engineering

## Findings

Copying run snapshots was the largest cost in the in-process workload. In a profiled 10,000-task run, 32,000 in-memory saves took 1,264 ms of 2,470 ms total. Readiness evaluation took 32 ms. The snapshot optimization therefore came first.

For the canonical run shape, the repository copies scalar fields and dependency arrays directly, deep-clones task inputs together, and deep-clones the final result. Both views of a task still share one private task list. Independent workflow definitions use the full structured clone. The engine also indexes fixed task membership once and reuses the current readiness report until the next state transition. It still persists every transition.

Four paired trials compared `a1b9e3a` with `436e3e4` at 1,000 workflows × 10 tasks. These are medians of the four values for each version, with the middle pair averaged. Each optimized trial finished faster than its matched baseline.

| Metric                   |   Before |  After |
| ------------------------ | -------: | -----: |
| Tasks per second         |    1,773 |  4,628 |
| Workflow p95 (ms)        |   262.21 | 143.85 |
| Time spent in saves (ms) | 2,745.49 | 655.67 |
| Snapshot saves           |   32,000 | 32,000 |
| Readiness evaluations    |   21,000 | 11,000 |
| Failed workflows         |        0 |      0 |

Throughput ranged from 1,430 to 1,990 tasks/s before and 2,166 to 5,237 after. Host load affects these timings. For the paired comparison, use fresh Node processes, warm each version with 100 workflows, then time 1,000 workflows. Alternate the starting version on successive pairs. The measured trials loaded the three changed runtime modules from each revision with the same TypeScript compiler options and identical harness. See the [trial data](../benchmarks/phase17.json).

## Reproduce the load matrix

From the repository root with dependencies installed, run the following commands.

```sh
pnpm benchmark:test
pnpm benchmark
node performance/run.mjs --json > load-results.json
```

The pnpm commands compile both services. The last command reuses those builds. CI runs the same scenario tests and full matrix after building, then uploads `performance-results` for 14 days. The checks fail on wrong outputs, unexpected failures, missing or duplicate attempt results, dropped tasks, unbounded options and incorrect retry counts. They also check the number of saves and scheduler passes. Compare wall times on similar machines. CI uses correctness checks instead of a hardware-specific speed threshold.

The following results are medians of three separate full-matrix runs on Windows x64, Node 24.18.0, with 12 logical processors available. Each process warmed up with 10 workflows. Each row reports its own measured p95 in milliseconds. The paired comparison above used a separate warm-up and trial order.

| Scenario   | Workflows |  Tasks | Runs/s |  Tasks/s | Workflow p95 | Queue p95 | Task p95 | Model p95 |   Busy | Failed runs | Retried tasks |
| ---------- | --------: | -----: | -----: | -------: | -----------: | --------: | -------: | --------: | -----: | ----------: | ------------: |
| Baseline   |        10 |    100 | 333.99 | 3,339.87 |        28.54 |      0.77 |     4.15 |      2.13 | 83.92% |          0% |            0% |
| Baseline   |       100 |  1,000 | 419.47 | 4,194.72 |        87.41 |      9.75 |    12.51 |      2.21 | 92.00% |          0% |            0% |
| Baseline   |     1,000 | 10,000 | 484.37 | 4,843.66 |        86.90 |      9.47 |    12.23 |      2.09 | 97.88% |          0% |            0% |
| Slow model |       100 |  1,000 |  24.51 |   245.12 |     1,261.95 |     96.00 |   127.61 |     17.42 | 95.61% |          0% |            0% |
| Timeouts   |       100 |  1,000 | 252.30 | 2,523.00 |       144.99 |     14.63 |    20.83 |      2.89 | 94.22% |          5% |            2% |

## Workload and limits

The benchmark uses the API run service, workflow engine, assignment builder, worker execution service and concurrency gates, agent runtime, model planner, echo tool and result envelopes. Each task must return its own ID. The next task checks its upstream output. Up to 32 clients submit one workflow at a time, and assignments rotate across eight single-slot worker instances. There are ten sequential tasks per workflow. The harness rejects more than 10,000 logical tasks in one scenario.

All components run in one process with an in-memory repository and result publisher. The harness directly connects the engine to workers, disables the demo step delay and does not start HTTP, Kafka or PostgreSQL. Model calls yield to the event loop and use a local scripted provider. No API key or external provider is required. These figures describe the runtime under this workload. Network, database, distributed lease recovery and real LLM performance require separate measurements.

- **Throughput** counts terminal workflows and logical tasks per elapsed second, including controlled failures. Retries do not inflate it.
- **Workflow latency** starts before run creation and ends after reading the terminal snapshot. **Task latency** spans assignment, queueing, execution, publication and any retry.
- **Queue delay** measures each attempt from submission to entry into the worker executor. **Utilization** measures time inside that executor divided by available slot time. Busy time includes waiting on the model and does not measure CPU consumption.
- **Model latency** measures each simulated invocation, including event-loop delay. The slow scenario requests a 5 ms timer per call. Timer granularity and contention can increase the observed duration.
- **Failure and retry rates** use terminal failures or retried logical tasks divided by their respective totals. Every fifth workflow gets a timeout on its final task. The harness retries that task once with a new assignment. Every twentieth workflow times out again. The 100-workflow fault scenario must produce 20 retries, 15 recoveries, 5 failed runs and 1,020 published attempt results.
- The JSON output includes nearest-rank p50, p95, p99 and maximum latency, sample counts, per-worker utilization, scheduler work and synchronous save time. Timings overlap across workers and must not be added together.
