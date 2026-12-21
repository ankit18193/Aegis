import type { IEvaluator, EvaluatorInput, EvaluatorOutput } from "@aegis/contracts";
import { evaluatorId, ok, type Result } from "@aegis/types";
import { z } from "zod";

export const groundingConfigSchema = z.object({
  facts: z.array(z.string().trim().min(1).max(500)).min(1).max(20),
  toolName: z.string().trim().min(1).optional(),
});

// Check literal support in successful observations, without retaining tool payloads.
export class GroundingEvaluator implements IEvaluator {
  readonly id = evaluatorId("grounding");
  readonly version = "1.0.0";
  readonly kind = "deterministic";
  readonly metricType = "binary";

  evaluate(input: EvaluatorInput): Promise<Result<EvaluatorOutput, never>> {
    return Promise.resolve(this.check(input));
  }

  private check(input: EvaluatorInput): Result<EvaluatorOutput, never> {
    const config = groundingConfigSchema.safeParse(input.config);
    if (!config.success)
      return ok({
        verdict: "error",
        score: null,
        failureClassification: "evaluator_error",
        reason: "Provide one or more facts to verify.",
        assertions: [],
      });
    const { run, events } = input.executionEvidence;
    const { taskId } = input.target;
    const output = taskId ? run.tasks.find((t) => t.id === taskId)?.output : run.result?.summary;
    const { facts, toolName } = config.data;
    const sources = events
      ?.filter(
        (e) =>
          e.type === "tool_invoked" &&
          (!taskId || e.taskId === taskId) &&
          e.severity === "info" &&
          !e.metadata?.["error"] &&
          (!toolName || (e.metadata?.["actionName"] ?? e.metadata?.["toolName"]) === toolName),
      )
      .map((e) => e.metadata?.["output"])
      .filter((value) => value != null);
    if (!output || !sources?.length)
      return ok({
        verdict: "error",
        score: null,
        failureClassification: "missing_evidence",
        reason: "Need output and successful tool observations.",
        assertions: [],
      });
    const assertions = facts.map((fact, i) => ({
      name: "Grounded fact " + String(i + 1),
      passed: output.includes(fact) && sources.some((source) => containsValue(source, fact)),
    }));
    const passed = assertions.every((a) => a.passed);
    return ok({
      verdict: passed ? "pass" : "fail",
      score: passed ? 1 : 0,
      ...(!passed ? { failureClassification: "assertion_failed" as const } : {}),
      reason: passed
        ? "All facts appear in the answer and tool evidence."
        : "Some facts are absent from the answer or tool evidence.",
      assertions,
    });
  }
}

function containsValue(value: unknown, fact: string): boolean {
  if (value == null) return false;
  if (typeof value === "object") return Object.values(value).some((v) => containsValue(v, fact));
  return typeof value === "string"
    ? value.includes(fact)
    : (typeof value === "number" || typeof value === "boolean") && String(value) === fact;
}
