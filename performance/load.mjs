import assert from "node:assert/strict";
import { setImmediate as yieldTurn, setTimeout as sleep } from "node:timers/promises";

import { buildTaskAssignment } from "../apps/api/dist/dispatch/assignmentBuilder.js";
import { InMemoryRunRepository } from "../apps/api/dist/repositories/inMemoryRunRepository.js";
import { AgentRunService } from "../apps/api/dist/services/agentRunService.js";
import { WorkflowEngine } from "../apps/api/dist/workflow/engine.js";
import { WorkflowScheduler } from "../apps/api/dist/workflow/scheduler.js";
import { TaskExecutionService } from "../apps/worker/dist/execution/executionService.js";
import { TaskExecutor } from "../apps/worker/dist/execution/taskExecutor.js";
import { InMemoryTaskResultPublisher } from "../apps/worker/dist/results/inMemoryPublisher.js";
import { ModelPlanner } from "../packages/agent-runtime/dist/planner.js";

const now = () => performance.now();
const round = (n) => Number(n.toFixed(4));

export function distribution(samples) {
  assert.ok(samples.length, "No timing samples");
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = (p) => round(sorted[Math.ceil(p * sorted.length) - 1]);
  return {
    count: sorted.length,
    p50: percentile(0.5),
    p95: percentile(0.95),
    p99: percentile(0.99),
    max: percentile(1),
  };
}

class MeasuredScheduler extends WorkflowScheduler {
  reports = 0;
  elapsedMs = 0;
  getReadinessReport(tasks) {
    const start = now();
    const report = super.getReadinessReport(tasks);
    this.elapsedMs += now() - start;
    this.reports++;
    return report;
  }
}

// Only the external model is scripted. The planner parses the response and the worker
// invokes the built-in echo action before requesting a completion decision.
function localModel(times, delayMs) {
  return {
    name: "local-load-fixture",
    async generate({ userPrompt, context }) {
      const start = now();
      try {
        if (delayMs) await sleep(delayMs);
        else await yieldTurn();
        if (context.injectTimeout) {
          return { ok: false, error: { code: "TIMEOUT", message: "Injected model timeout" } };
        }
        const { iteration, history } = JSON.parse(userPrompt);
        if (iteration === 0) {
          return {
            ok: true,
            value: {
              content: JSON.stringify({
                type: "execute",
                action: { name: "echo", payload: { text: context.taskId } },
              }),
            },
          };
        }
        const echo = history[0]?.observation?.data?.echoed;
        if (echo !== context.taskId) throw new Error("Unexpected worker tool output");
        return {
          ok: true,
          value: {
            content: JSON.stringify({ type: "complete", summary: "Verified", output: echo }),
          },
        };
      } finally {
        times.push(now() - start);
      }
    },
  };
}

function createPool(size, delayMs, timings) {
  const waiting = new Map();
  const publisher = new InMemoryTaskResultPublisher();
  // The benchmark injects faults at task level and already schedules its own retry.
  const planner = new ModelPlanner(localModel(timings.model, delayMs), undefined, {
    maxAttempts: 1,
  });
  const workers = Array.from({ length: size }, (_, index) => {
    const workerId = "worker-load-" + index;
    const executor = new TaskExecutor({ planner });
    const worker = { workerId, busyMs: 0, attempts: 0 };
    const service = new TaskExecutionService({
      workerId,
      maxConcurrentTasks: 1,
      publisher,
      executor: {
        async execute(assignment, context) {
          const started = now();
          const queued = waiting.get(assignment.assignmentId);
          assert.ok(queued !== undefined, "Assignment entered the worker twice");
          waiting.delete(assignment.assignmentId);
          timings.queue.push(started - queued);
          worker.attempts++;
          try {
            return await executor.execute(assignment, context);
          } finally {
            worker.busyMs += now() - started;
          }
        },
      },
    });
    return { workerId, stats: worker, service };
  });
  let cursor = 0;
  let retries = 0;
  let failedAttempts = 0;
  const taskExecutor = {
    async execute(input) {
      const started = now();
      const fault = input.staticInput.fault;
      for (const [id, value] of Object.entries(input.dependencyOutputs)) assert.equal(value, id);
      // Retry exactly one deliberately injected timeout. Any other failure invalidates the run.
      for (let attempt = 1; attempt <= 2; attempt++) {
        const injectTimeout = fault === "persistent" || (fault === "transient" && attempt === 1);
        const worker = workers[cursor++ % size];
        const { assignment, envelope } = buildTaskAssignment({
          runId: input.runId,
          workerId: worker.workerId,
          task: {
            id: input.taskId,
            name: input.name,
            description: input.description,
            status: "queued",
            version: 1,
            attemptCount: attempt,
            input: { injectTimeout },
          },
        });
        waiting.set(assignment.assignmentId, now());
        const reply = await worker.service.executeAndReport(assignment, {
          correlationId: envelope.correlationId,
          causationId: envelope.id,
        });
        if (!reply.ok) throw new Error(reply.error.message);
        const result = reply.value;
        assert.equal(result.assignmentId, assignment.assignmentId);
        assert.equal(result.status, injectTimeout ? "FAILED" : "SUCCEEDED");
        if (injectTimeout) {
          assert.match(result.error.message, /Injected model timeout/);
          failedAttempts++;
          if (attempt === 1) {
            retries++;
            continue;
          }
        } else assert.equal(result.output, input.taskId);
        const durationMs = now() - started;
        timings.task.push(durationMs);
        return {
          taskId: input.taskId,
          success: !injectTimeout,
          output: result.output,
          error: result.error?.message,
          durationMs,
        };
      }
    },
  };
  return {
    taskExecutor,
    finish(elapsedMs) {
      assert.equal(waiting.size, 0);
      assert.ok(workers.every((w) => w.service.activeExecutionCount === 0));
      const results = publisher.getPublishedEnvelopes();
      assert.equal(results.length, timings.task.length + retries);
      assert.equal(new Set(results.map((e) => e.data.assignmentId)).size, results.length);
      const utilization = workers.map(({ stats }) => ({
        id: stats.workerId,
        attempts: stats.attempts,
        busyPct: round((100 * stats.busyMs) / elapsedMs),
      }));
      return {
        attempts: results.length,
        failedAttempts,
        retries,
        workers: utilization,
        workerUtilizationPct: round(
          (100 * workers.reduce((sum, w) => sum + w.stats.busyMs, 0)) / (size * elapsedMs),
        ),
      };
    },
  };
}

export async function runLoad({
  workflows,
  tasksPerRun = 10,
  clients = 32,
  workers = 8,
  scenario = "baseline",
  delayMs = 0,
}) {
  for (const [name, value, max] of [
    ["workflows", workflows, 1000],
    ["tasksPerRun", tasksPerRun, 100],
    ["clients", clients, 128],
    ["workers", workers, 32],
    ["delayMs", delayMs, 100],
  ]) {
    assert.ok(
      Number.isInteger(value) && value >= (name === "delayMs" ? 0 : 1) && value <= max,
      "Invalid " + name,
    );
  }
  assert.ok(workflows * tasksPerRun <= 10000, "Limit each run to 10,000 tasks");
  assert.ok(["baseline", "faults", "slow-model"].includes(scenario), "Unknown scenario");
  const timings = { workflow: [], task: [], queue: [], model: [] };
  const scheduler = new MeasuredScheduler();
  const pool = createPool(workers, delayMs, timings);
  let saves = 0;
  let saveMs = 0;
  class MeasuredRepository extends InMemoryRunRepository {
    save(run, events) {
      const start = now();
      const saved = super.save(run, events);
      saveMs += now() - start;
      saves++;
      return saved;
    }
  }
  const repository = new MeasuredRepository(false);
  const service = new AgentRunService(repository, undefined, {
    autoExecute: false,
    stepDelayMs: 0,
    workflowEngine: new WorkflowEngine({ scheduler, taskExecutor: pool.taskExecutor }),
  });
  let failedWorkflows = 0;
  let index = 0;
  async function client() {
    while (index < workflows) {
      const ordinal = ++index;
      const fault =
        scenario !== "faults"
          ? "none"
          : ordinal % 20 === 0
            ? "persistent"
            : ordinal % 5 === 0
              ? "transient"
              : "none";
      const started = now();
      const id = (n) => "task-" + ordinal + "-" + n;
      const tasks = Array.from({ length: tasksPerRun }, (_, i) => ({
        id: id(i),
        name: "Echo " + i,
        description: "Check upstream output",
        dependencies: i ? [id(i - 1)] : [],
        input: { fault: i === tasksPerRun - 1 ? fault : "none" },
      }));
      const created = await service.createRun({ goal: "Verify workflow " + ordinal, tasks });
      if (!created.ok) throw new Error(created.error.error.message);
      const runId = created.value.run.id;
      await service.executeRun(runId);
      const run = await repository.findById(runId);
      timings.workflow.push(now() - started);
      const failed = fault === "persistent";
      assert.equal(run.status, failed ? "failed" : "completed");
      assert.equal(run.tasks.length, tasksPerRun);
      for (const task of run.tasks)
        assert.equal(
          task.status,
          failed && task.id === id(tasksPerRun - 1) ? "failed" : "completed",
        );
      if (failed) failedWorkflows++;
    }
  }
  const start = now();
  await Promise.all(Array.from({ length: Math.min(workflows, clients) }, client));
  const elapsedMs = now() - start;
  const stats = pool.finish(elapsedMs);
  const tasks = workflows * tasksPerRun;
  assert.equal(timings.workflow.length, workflows);
  assert.equal(timings.task.length, tasks);
  assert.equal(timings.queue.length, stats.attempts);
  assert.equal(stats.retries, scenario === "faults" ? Math.floor(workflows / 5) : 0);
  assert.equal(failedWorkflows, scenario === "faults" ? Math.floor(workflows / 20) : 0);
  assert.equal(timings.model.length, 2 * (tasks - failedWorkflows) + stats.failedAttempts);
  return {
    scenario,
    workflows,
    tasks,
    clients: Math.min(workflows, clients),
    delayMs,
    elapsedMs: round(elapsedMs),
    workflowsPerSecond: round((1000 * workflows) / elapsedMs),
    tasksPerSecond: round((1000 * tasks) / elapsedMs),
    failedWorkflows,
    workflowFailurePct: round((100 * failedWorkflows) / workflows),
    taskFailurePct: round((100 * failedWorkflows) / tasks),
    taskRetryPct: round((100 * stats.retries) / tasks),
    ...stats,
    scheduler: { reports: scheduler.reports, elapsedMs: round(scheduler.elapsedMs) },
    persistence: { saves, elapsedMs: round(saveMs) },
    latencyMs: Object.fromEntries(
      Object.entries(timings).map(([name, samples]) => [name, distribution(samples)]),
    ),
  };
}
