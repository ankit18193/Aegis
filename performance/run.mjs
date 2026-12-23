import { availableParallelism } from "node:os";

import { runLoad } from "./load.mjs";

const scenarios = [
  { workflows: 10 },
  { workflows: 100 },
  { workflows: 1000 },
  { workflows: 100, scenario: "slow-model", delayMs: 5 },
  { workflows: 100, scenario: "faults" },
];

const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--json")) throw new Error("Expected only --json");
const environment = {
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  parallelism: availableParallelism(),
};
await runLoad({ workflows: 10 }); // warm-up is excluded from all reported samples
const results = [];
for (const scenario of scenarios) results.push(await runLoad(scenario));
if (args.includes("--json")) {
  console.log(JSON.stringify({ environment, results }, null, 2));
} else {
  console.log("Aegis in-process load test | local model simulator | milliseconds | p95");
  console.table(
    results.map((r) => ({
      scenario: r.scenario,
      workflows: r.workflows,
      tasks: r.tasks,
      "runs/s": r.workflowsPerSecond,
      "tasks/s": r.tasksPerSecond,
      workflow: r.latencyMs.workflow.p95,
      task: r.latencyMs.task.p95,
      queue: r.latencyMs.queue.p95,
      model: r.latencyMs.model.p95,
      "busy %": r.workerUtilizationPct,
      "failed %": r.workflowFailurePct,
      "retried tasks %": r.taskRetryPct,
    })),
  );
  console.log("Use --json for all percentiles, counts and per-worker utilization.");
}
