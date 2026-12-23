import assert from "node:assert/strict";
import test from "node:test";

import { distribution, runLoad } from "./load.mjs";

test("nearest-rank percentiles preserve the sample order and include the tail", () => {
  const samples = [100, ...Array.from({ length: 99 }, (_, i) => i + 1)];
  assert.deepEqual(distribution(samples), { count: 100, p50: 50, p95: 95, p99: 99, max: 100 });
  assert.equal(samples[0], 100);
  assert.throws(() => distribution([]));
});

test("limited slots queue work and publish exactly one result per successful task", async () => {
  const result = await runLoad({ workflows: 10, workers: 2, clients: 10 });
  assert.equal(result.tasks, 100);
  // One readiness check per task plus a final completion check per run.
  assert.equal(result.scheduler.reports, 110);
  assert.equal(result.persistence.saves, 320);
  assert.equal(result.attempts, 100);
  assert.equal(result.latencyMs.model.count, 200);
  assert.equal(result.failedWorkflows, 0);
  assert.equal(result.retries, 0);
  assert.ok(result.latencyMs.queue.p95 > 0);
  assert.ok(result.tasksPerSecond > 0);
  assert.deepEqual(
    result.workers.map((worker) => worker.attempts),
    [50, 50],
  );
  for (const w of result.workers) assert.ok(w.busyPct > 0 && w.busyPct <= 100);
  for (const values of Object.values(result.latencyMs)) {
    assert.ok(values.p50 <= values.p95 && values.p95 <= values.p99 && values.p99 <= values.max);
  }
});

test("injected model timeouts recover on the second attempt or fail exactly once", async () => {
  const r = await runLoad({ workflows: 20, scenario: "faults", workers: 3 });
  assert.equal(r.tasks, 200);
  assert.equal(r.attempts, 204);
  assert.equal(r.failedAttempts, 5);
  assert.equal(r.retries, 4);
  assert.equal(r.failedWorkflows, 1);
  assert.equal(r.taskRetryPct, 2);
  assert.equal(r.taskFailurePct, 0.5);
  assert.equal(r.workflowFailurePct, 5);
  assert.equal(r.latencyMs.model.count, 403);
});

test("slow calls complete and produce per-attempt and per-task timings", async () => {
  const r = await runLoad({
    workflows: 3,
    tasksPerRun: 2,
    scenario: "slow-model",
    delayMs: 5,
    workers: 1,
  });
  assert.equal(r.latencyMs.queue.count, 6);
  assert.equal(r.latencyMs.task.count, 6);
  assert.ok(r.latencyMs.model.p50 >= 3);
  assert.equal(r.workers[0].attempts, 6);
});

test("rejects unbounded loads and invalid scenarios before scheduling", async () => {
  for (const options of [
    { workflows: 0 },
    { workflows: 1001 },
    { workflows: 101, tasksPerRun: 100 },
    { workflows: 1, clients: 0 },
    { workflows: 1, workers: 1.1 },
    { workflows: 1, scenario: "typo" },
  ]) {
    await assert.rejects(runLoad(options));
  }
});
