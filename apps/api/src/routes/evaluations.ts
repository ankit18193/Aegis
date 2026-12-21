import { randomUUID } from "node:crypto";

import {
  exactMatchConfigSchema,
  groundingConfigSchema,
  jsonSchemaConfigSchema,
  runLifecycleConfigSchema,
  toolCallConfigSchema,
} from "@aegis/agent-runtime";
import {
  createEvaluationError,
  evaluationCaseDefinitionSchema,
  evaluationRunStatusSchema,
  evaluationRunSummarySchema,
  evaluationSuiteIdSchema,
  evaluationSuiteSchema,
  formatEvaluationZodError,
  type EvaluationErrorCode,
} from "@aegis/contracts";
import { evaluationCaseId, evaluationSuiteId, taskId } from "@aegis/types";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";

import { AgentRunService } from "../services/agentRunService.js";
import type { EvaluationService, ExecutionService } from "../services/evaluationService.js";

const page = z.object({
  limit: z.coerce.number().int().positive().max(100).default(50),
  cursor: z.string().min(1).optional(),
});
const list = page.extend({
  suiteId: evaluationSuiteIdSchema.optional(),
  status: evaluationRunStatusSchema.optional(),
});
const version = z.coerce.number().int().positive().max(2147483647).optional();
const submit = z
  .object({
    suiteId: evaluationSuiteIdSchema,
    suiteVersion: version,
    triggeredBy: z.string().max(100).optional(),
  })
  .strict();
const criterion = evaluationCaseDefinitionSchema.omit({ target: true }).extend({
  id: evaluationCaseDefinitionSchema.shape.id.default(() =>
    evaluationCaseId("case-" + randomUUID()),
  ),
});
const newSuite = evaluationSuiteSchema
  .omit({ createdAt: true, version: true })
  .extend({
    id: evaluationSuiteIdSchema.default(() => evaluationSuiteId("suite-" + randomUUID())),
    cases: z
      .array(criterion.extend({ target: evaluationCaseDefinitionSchema.shape.target }).strict())
      .min(1)
      .max(100),
  })
  .strict();
const scenario = z
  .object({
    goal: z.string().trim().min(3).max(1000),
    criteria: z.array(criterion.strict()).min(1).max(20),
    maxAttempts: z.number().int().min(1).max(3).default(1),
    revisedGoal: z.string().trim().min(3).max(1000).optional(),
  })
  .strict();

const configs = new Map<string, z.ZodTypeAny>([
  ["run_lifecycle", runLifecycleConfigSchema.strict()],
  [
    "exact_match",
    exactMatchConfigSchema.extend({ matchMode: z.enum(["exact", "contains"]).optional() }).strict(),
  ],
  ["json_schema", jsonSchemaConfigSchema.strict()],
  ["tool_call", toolCallConfigSchema.strict()],
  ["grounding", groundingConfigSchema.strict()],
]);

// Never run caller-supplied regular expressions on the HTTP event loop.
function unsafeSchema(value: unknown, depth = 0): boolean {
  if (depth > 24) return true;
  return (
    value !== null &&
    typeof value === "object" &&
    Object.entries(value).some(
      ([key, child]) => key === "pattern" || unsafeSchema(child, depth + 1),
    )
  );
}

function pin(
  criteria: z.infer<typeof criterion>[],
  service: EvaluationService,
): string | undefined {
  const ids = new Set<string>();
  for (const item of criteria) {
    if (ids.has(item.id)) return "Case IDs must be unique.";
    ids.add(item.id);
    const { evaluatorVersion, ...config } = item.evaluatorConfig ?? {};
    if (
      evaluatorVersion !== undefined &&
      (typeof evaluatorVersion !== "string" || !evaluatorVersion)
    )
      return "Invalid evaluator version.";
    const evaluator = service.registry.resolve(item.evaluatorId, evaluatorVersion);
    const schema = configs.get(item.evaluatorId);
    if (!evaluator || !schema) return "Unknown evaluator or version.";
    const expected = item.expectedOutcome;
    if (expected?.outputPattern !== undefined) config["expectedPattern"] ??= expected.outputPattern;
    if (expected?.requiredTools !== undefined) config["requiredTools"] ??= expected.requiredTools;
    if (expected?.maxDurationMs !== undefined) config["maxDurationMs"] ??= expected.maxDurationMs;
    if (unsafeSchema(config["schema"]) || !schema.safeParse(config).success)
      return "Invalid or unsupported configuration for " + item.evaluatorId;
    item.evaluatorConfig = { ...config, evaluatorVersion: evaluator.version };
  }
  return undefined;
}

function problem(
  reply: FastifyReply,
  status: number,
  code: EvaluationErrorCode,
  message: string,
): FastifyReply {
  return reply
    .code(status)
    .send(createEvaluationError(code, message, undefined, reply.request.requestId));
}

interface Params {
  Params: { id: string };
}

export function registerEvaluationRoutes(
  app: FastifyInstance,
  service: EvaluationService,
  execution: ExecutionService,
): void {
  const { store } = service;
  app.post("/evaluations/suites", async (req, reply) => {
    const parsed = newSuite.safeParse(req.body);
    if (!parsed.success)
      return reply.code(400).send(formatEvaluationZodError(parsed.error, req.requestId));
    const error = pin(parsed.data.cases, service);
    if (error) return problem(reply, 400, "VALIDATION_ERROR", error);
    const snapshot = await store.append({
      ...parsed.data,
      createdAt: new Date().toISOString(),
      version: 1,
    });
    return reply.code(201).send(snapshot);
  });

  app.get<Params>("/evaluations/suites/:id", async (req, reply) => {
    const parsed = z.object({ version }).safeParse(req.query);
    if (!parsed.success)
      return reply.code(400).send(formatEvaluationZodError(parsed.error, req.requestId));
    return (
      (await store.suite(req.params.id, parsed.data.version)) ??
      problem(reply, 404, "EVALUATION_SUITE_NOT_FOUND", "Suite version not found.")
    );
  });

  app.post("/evaluations/runs", async (req, reply) => {
    const parsed = submit.safeParse(req.body);
    if (!parsed.success)
      return reply.code(400).send(formatEvaluationZodError(parsed.error, req.requestId));
    const suite = await store.suite(parsed.data.suiteId, parsed.data.suiteVersion);
    if (!suite)
      return problem(reply, 404, "EVALUATION_SUITE_NOT_FOUND", "Suite version not found.");
    return reply.code(202).send(await service.submit(suite, parsed.data.triggeredBy));
  });

  app.get("/evaluations/runs", async (req, reply) => {
    const parsed = list.safeParse(req.query);
    if (!parsed.success)
      return reply.code(400).send(formatEvaluationZodError(parsed.error, req.requestId));
    const { limit, cursor, suiteId, status } = parsed.data;
    const runs = await store.list({
      limit,
      ...(cursor ? { cursor } : {}),
      ...(suiteId ? { suiteId } : {}),
      ...(status ? { status } : {}),
    });
    return runs.map((run) => evaluationRunSummarySchema.parse({ ...run, ...run.metrics }));
  });

  app.get<Params>("/evaluations/runs/:id", async (req, reply) => {
    return (
      (await store.get(req.params.id))?.run ??
      problem(reply, 404, "EVALUATION_RUN_NOT_FOUND", "Evaluation not found.")
    );
  });

  app.post<Params>("/evaluations/runs/:id/cancel", async (req, reply) => {
    const run = await service.cancel(req.params.id);
    if (run === null)
      return problem(
        reply,
        409,
        "ILLEGAL_EVALUATION_TRANSITION",
        "Evaluation is already terminal.",
      );
    return run ?? problem(reply, 404, "EVALUATION_RUN_NOT_FOUND", "Evaluation not found.");
  });

  app.get<Params>("/evaluations/runs/:id/results", async (req, reply) => {
    const parsed = page.safeParse(req.query);
    if (!parsed.success)
      return reply.code(400).send(formatEvaluationZodError(parsed.error, req.requestId));
    const record = await store.get(req.params.id);
    if (!record) return problem(reply, 404, "EVALUATION_RUN_NOT_FOUND", "Evaluation not found.");
    const { cursor, limit } = parsed.data;
    const start = cursor ? record.results.findIndex((r) => r.id === cursor) + 1 : 0;
    if (cursor && !start) return problem(reply, 400, "VALIDATION_ERROR", "Unknown result cursor.");
    return record.results.slice(start, start + limit);
  });

  app.post("/evaluations/scenarios", async (req, reply) => {
    const parsed = scenario.safeParse(req.body);
    if (!parsed.success)
      return reply.code(400).send(formatEvaluationZodError(parsed.error, req.requestId));
    const { goal, criteria, maxAttempts, revisedGoal } = parsed.data;
    const error = pin(criteria, service);
    if (error) return problem(reply, 400, "VALIDATION_ERROR", error);
    if (!(execution instanceof AgentRunService))
      return problem(reply, 503, "EVALUATOR_EXECUTION_FAILED", "Agent dispatcher unavailable.");
    const id = evaluationSuiteId("scenario-" + randomUUID());
    const attempts = [];
    for (let i = 0; i < maxAttempts; i++) {
      const instruction = i > 0 && revisedGoal ? revisedGoal : goal;
      const task = taskId("task-" + randomUUID());
      const created = await execution.createRun({
        goal: instruction,
        tasks: [{ id: task, name: "Distributed Action Execution", description: instruction }],
      });
      if (!created.ok)
        return problem(reply, 400, "INVALID_EVALUATION_TARGET", created.error.error.message);
      const runId = created.value.run.id;
      try {
        await execution.awaitRunCompletion(runId, 30000);
      } catch {
        await execution.cancelRun(runId, { reason: "Evaluation scenario timed out" });
        return problem(reply, 504, "EVALUATOR_EXECUTION_FAILED", "Scenario timed out for " + runId);
      }
      const target = await execution.getRun(runId);
      if (!target.ok || !["completed", "failed"].includes(target.value.run.status))
        return problem(reply, 409, "INVALID_EVALUATION_TARGET", "Scenario stopped for " + runId);
      const suite = await store.append({
        id,
        name: "Agent scenario",
        version: 1,
        createdAt: new Date().toISOString(),
        description: "",
        cases: criteria.map((c) => ({
          ...c,
          target: {
            type: "existing_run",
            runId,
            ...(c.evaluatorId === "run_lifecycle" ? {} : { taskId: task }),
          },
        })),
      });
      const evaluation = await service.submit(suite, "scenario");
      const record = await service.wait(evaluation.id);
      if (record?.run.status !== "completed")
        return problem(
          reply,
          500,
          "EVALUATOR_EXECUTION_FAILED",
          "Scenario evaluation interrupted.",
        );
      attempts.push({ runId, evaluation: record.run, results: record.results });
      const { failedCases, errorCases, skippedCases } = record.run.metrics;
      if (errorCases || skippedCases) return { verdict: "error", attempts };
      if (!failedCases) return { verdict: "pass", attempts };
      if (reply.raw.destroyed) break;
    }
    return { verdict: "fail", attempts };
  });
}
