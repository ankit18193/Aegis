import { randomUUID } from "node:crypto";
import { setImmediate as yieldToIO } from "node:timers/promises";

import {
  DeterministicEvaluationEngine,
  EvaluatorRegistry,
  ExactMatchEvaluator,
  GroundingEvaluator,
  JsonSchemaEvaluator,
  RunLifecycleEvaluator,
  ToolCallEvaluator,
  type IEvidenceProvider,
  type ResolvedExecutionEvidence,
} from "@aegis/agent-runtime";
import {
  calculateEvaluationMetrics,
  type EvaluationRun,
  type EvaluationSuite,
  type RunEvent,
} from "@aegis/contracts";
import { observe, type Logger } from "@aegis/logger";
import { err, evaluationRunId, ok } from "@aegis/types";

import type { EvaluationRepository } from "../repositories/evaluationRepository.js";

import type { AgentRunService } from "./agentRunService.js";
import type { RunApplicationService } from "./runService.js";

export type ExecutionService = AgentRunService | RunApplicationService;

// Cache terminal evidence only for the lifetime of one suite invocation.
class ExecutionEvidence implements IEvidenceProvider {
  private readonly cache = new Map<string, ResolvedExecutionEvidence>();

  constructor(
    private readonly service: ExecutionService,
    private readonly signal: AbortSignal,
  ) {}

  async resolveEvidence(
    target: Parameters<IEvidenceProvider["resolveEvidence"]>[0],
  ): ReturnType<IEvidenceProvider["resolveEvidence"]> {
    await yieldToIO();
    const { runId, taskId } = target;
    let evidence = this.cache.get(runId);
    if (!evidence) {
      const result = await observe(
        "evaluation.evidence",
        { "run.id": runId },
        () => this.service.getRun(runId),
        (result) => !result.ok,
      );
      if (!result.ok || ["pending", "running"].includes(result.value.run.status)) {
        return err({
          code: "INVALID_EVALUATION_TARGET",
          message: "A terminal execution is required.",
        });
      }
      const events: RunEvent[] = [];
      let cursor: string | undefined;
      do {
        if (this.signal.aborted)
          return err({ code: "CANCELLED", message: "Evaluation cancelled." });
        const page = await this.service.getRunEvents(runId, { limit: 200, cursor });
        if (!page.ok || events.length + page.value.events.length > 10000) {
          return err({
            code: "MISSING_EVENTS",
            message: "Complete event history unavailable or over 10,000 events.",
          });
        }
        events.push(...page.value.events);
        cursor = page.value.nextCursor;
      } while (cursor);
      evidence = { run: result.value.run, events };
      this.cache.set(runId, evidence);
    }
    if (taskId && !evidence.run.tasks.some((task) => task.id === taskId)) {
      return err({
        code: "INVALID_EVALUATION_TARGET",
        message: "Task does not belong to the target run.",
      });
    }
    return ok(evidence);
  }
}

export class EvaluationService {
  readonly registry = new EvaluatorRegistry();
  private readonly jobs = new Map<string, { controller: AbortController; done: Promise<void> }>();

  constructor(
    readonly store: EvaluationRepository,
    private readonly executions: ExecutionService,
    private readonly logger: Logger,
  ) {
    for (const evaluator of [
      new ExactMatchEvaluator(),
      new JsonSchemaEvaluator(),
      new ToolCallEvaluator(),
      new RunLifecycleEvaluator(),
      new GroundingEvaluator(),
    ])
      this.registry.register(evaluator);
  }

  async submit(suite: EvaluationSuite, triggeredBy?: string): Promise<EvaluationRun> {
    const run: EvaluationRun = {
      id: evaluationRunId("eval-" + randomUUID()),
      suiteId: suite.id,
      suiteVersion: suite.version,
      createdAt: new Date().toISOString(),
      status: "pending",
      triggeredBy,
      metrics: calculateEvaluationMetrics({
        totalCases: suite.cases.length,
        passedCases: 0,
        failedCases: 0,
        skippedCases: 0,
        errorCases: 0,
        durationMs: 0,
      }),
    };
    await this.store.insert(run);
    const controller = new AbortController();
    const done = this.execute(run, suite, controller.signal)
      .catch((error: unknown) => {
        this.logger.error("Evaluation persistence failed", {
          evaluationRunId: run.id,
          error: String(error),
        });
      })
      .finally(() => this.jobs.delete(run.id));
    this.jobs.set(run.id, { controller, done });
    return run;
  }

  async wait(id: string): ReturnType<EvaluationRepository["get"]> {
    await this.jobs.get(id)?.done;
    return this.store.get(id);
  }

  private async execute(
    pending: EvaluationRun,
    suite: EvaluationSuite,
    signal: AbortSignal,
  ): Promise<void> {
    await yieldToIO();
    const running: EvaluationRun = {
      ...pending,
      status: "running",
      startedAt: new Date().toISOString(),
    };
    if (!(await this.store.update("pending", running))) return;
    try {
      const engine = new DeterministicEvaluationEngine(
        this.registry,
        new ExecutionEvidence(this.executions, signal),
      );
      const { run, results } = await observe(
        "evaluation",
        { "evaluation.id": running.id },
        () =>
          engine.evaluateSuite({
            suite,
            runId: running.id,
            triggeredBy: running.triggeredBy,
            abortSignal: signal,
          }),
        (result) => result.run.status === "failed",
      );
      const committed = await this.store.update(
        "running",
        { ...run, createdAt: pending.createdAt, startedAt: running.startedAt },
        results,
      );
      if (committed)
        this.logger.info("Evaluation finished", {
          evaluationRunId: run.id,
          status: run.status,
          ...run.metrics,
        });
    } catch (error) {
      this.logger.error("Evaluation execution failed", {
        evaluationRunId: running.id,
        error: String(error),
      });
      await this.store.update("running", {
        ...running,
        status: "failed",
        completedAt: new Date().toISOString(),
        failureReason: "Evaluation execution failed.",
      });
    }
  }

  async cancel(id: string): Promise<EvaluationRun | null | undefined> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const current = await this.store.get(id);
      if (!current) return undefined;
      const { run } = current;
      if (run.status !== "pending" && run.status !== "running") return null;
      const cancelled: EvaluationRun = {
        ...run,
        status: "cancelled",
        completedAt: new Date().toISOString(),
        failureReason: "Cancelled by operator",
      };
      if (await this.store.update(run.status, cancelled)) {
        this.jobs.get(id)?.controller.abort();
        return cancelled;
      }
    }
    return null;
  }

  async close(): Promise<void> {
    for (const job of this.jobs.values()) job.controller.abort();
    await Promise.all([...this.jobs.values()].map((job) => job.done));
  }
}
