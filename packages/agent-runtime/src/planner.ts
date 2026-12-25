/**
 * Planner abstractions for the Aegis Agent Runtime.
 * Decouples action decision logic from the runtime loop and infrastructure.
 */

import { observe } from "@aegis/logger";
import type { Result } from "@aegis/types";
import { err, ok } from "@aegis/types";

import type { AgentAction } from "./action.js";
import type { IModelProvider, ModelResponse, ModelError, ModelPrompt } from "./model.js";
import type { AgentState } from "./state.js";

export type ActionDecision =
  | {
      readonly type: "execute";
      readonly action: AgentAction;
      readonly rationale?: string | undefined;
    }
  | {
      readonly type: "complete";
      readonly summary: string;
      readonly output?: string | undefined;
    }
  | {
      readonly type: "fail";
      readonly reason: string;
    };

export interface PlannerError {
  readonly code: "PLANNER_ERROR" | "PARSE_ERROR" | "MODEL_ERROR";
  readonly message: string;
}

export interface IPlanner {
  plan(state: AgentState, signal?: AbortSignal): Promise<Result<ActionDecision, PlannerError>>;
}

/**
 * Deterministic test planner.
 * Yields a pre-configured sequence of decisions or delegates to a custom rule.
 */
export class DeterministicPlanner implements IPlanner {
  private readonly decisions: ActionDecision[];
  private readonly customHandler?:
    ((state: AgentState) => Result<ActionDecision, PlannerError>) | undefined;
  private stepIndex = 0;

  constructor(
    decisions:
      ActionDecision[] | ((state: AgentState) => Result<ActionDecision, PlannerError>) = [],
  ) {
    if (typeof decisions === "function") {
      this.decisions = [];
      this.customHandler = decisions;
    } else {
      this.decisions = [...decisions];
    }
  }

  async plan(state: AgentState): Promise<Result<ActionDecision, PlannerError>> {
    await Promise.resolve();

    if (this.customHandler) {
      return this.customHandler(state);
    }

    if (this.stepIndex >= this.decisions.length) {
      return err({
        code: "PLANNER_ERROR",
        message: `DeterministicPlanner exhausted all ${this.decisions.length.toString()} planned decisions for iteration ${state.iteration.toString()}.`,
      });
    }

    const decision = this.decisions[this.stepIndex];
    this.stepIndex += 1;

    if (!decision) {
      return err({
        code: "PLANNER_ERROR",
        message: "Encountered undefined decision in DeterministicPlanner sequence.",
      });
    }

    return ok(decision);
  }

  getStepIndex(): number {
    return this.stepIndex;
  }

  reset(): void {
    this.stepIndex = 0;
  }
}

/**
 * Model-driven planner that bridges IPlanner to IModelProvider.
 * Prompts the model with current goal, context, and turn history, and parses structured ActionDecision JSON.
 */
export interface ModelLimits {
  maxAttempts: 1 | 2;
  timeoutMs: number;
  maxCalls: number;
  maxPromptBytes: number;
}

export class ModelPlanner implements IPlanner {
  private readonly calls = new WeakMap<AgentState, number>();
  private readonly limits: ModelLimits;
  constructor(
    private readonly modelProvider: IModelProvider,
    private readonly systemPrompt = "You are an autonomous agent planner. Respond with valid JSON representing an ActionDecision (type: 'execute' | 'complete' | 'fail').",
    limits: Partial<ModelLimits> = {},
  ) {
    this.limits = {
      maxAttempts: 2,
      timeoutMs: 15000,
      maxCalls: 24,
      maxPromptBytes: 65536,
      ...limits,
    };
    if (this.limits.maxAttempts > 2) throw new Error("Invalid attempt limit");
    for (const limit of Object.values(this.limits)) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 2147483647)
        throw new Error("Invalid model limit");
    }
  }

  private async generate(
    state: AgentState,
    prompt: ModelPrompt,
    signal?: AbortSignal,
  ): Promise<Result<ModelResponse, ModelError>> {
    if (new TextEncoder().encode(JSON.stringify(prompt)).length > this.limits.maxPromptBytes)
      return err({ code: "INVALID_RESPONSE", message: "Model prompt budget exceeded" });
    const cancelled: ModelError = { code: "PROVIDER_ERROR", message: "Model request cancelled" };
    for (let attempt = 1; ; attempt++) {
      if (signal?.aborted) return err(cancelled);
      const used = this.calls.get(state) ?? 0;
      if (used >= this.limits.maxCalls)
        return err({ code: "PROVIDER_ERROR", message: "Model call budget exhausted" });
      this.calls.set(state, used + 1);
      const controller = new AbortController();
      const cancel = (): void => {
        controller.abort();
      };
      signal?.addEventListener("abort", cancel, { once: true });
      const timer = setTimeout(cancel, this.limits.timeoutMs);
      try {
        const interrupted = new Promise<Result<ModelResponse, ModelError>>((resolve) => {
          controller.signal.addEventListener(
            "abort",
            () => {
              resolve(
                err(
                  signal?.aborted
                    ? cancelled
                    : { code: "TIMEOUT", message: "Model deadline exceeded" },
                ),
              );
            },
            { once: true },
          );
        });
        const result = await observe(
          "llm",
          {
            "run.id": state.runId,
            "model.provider": this.modelProvider.name,
            "model.attempt": attempt,
          },
          () => Promise.race([this.modelProvider.generate(prompt, controller.signal), interrupted]),
          (response) => !response.ok,
        );
        if (result.ok || result.error.code !== "TIMEOUT" || attempt >= this.limits.maxAttempts)
          return result;
        // A non-cooperative provider may still be billing after our local deadline.
        // Only retry a timeout acknowledged by the provider.
        if (controller.signal.aborted) return result;
      } catch {
        return err(
          signal?.aborted ? cancelled : { code: "PROVIDER_ERROR", message: "Model request failed" },
        );
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
      }
    }
  }

  async plan(
    state: AgentState,
    signal?: AbortSignal,
  ): Promise<Result<ActionDecision, PlannerError>> {
    const userPrompt = JSON.stringify({
      goal: state.goal,
      iteration: state.iteration,
      context: state.context,
      history: state.history.slice(-5).map((turn) => ({
        iteration: turn.iteration,
        action: turn.action,
        observation: {
          success: turn.observation.success,
          data: turn.observation.data,
          error: turn.observation.error,
        },
      })),
    });

    const modelResult = await this.generate(
      state,
      {
        systemPrompt: this.systemPrompt,
        userPrompt,
        context: state.context,
      },
      signal,
    );

    if (!modelResult.ok) {
      return err({
        code: "MODEL_ERROR",
        message: modelResult.error.message,
      });
    }

    try {
      const parsed = JSON.parse(modelResult.value.content) as Record<string, unknown>;

      if (parsed["type"] === "execute") {
        const actionObj = parsed["action"] as Record<string, unknown> | undefined;
        if (!actionObj || typeof actionObj["name"] !== "string") {
          return err({
            code: "PARSE_ERROR",
            message:
              "ActionDecision of type 'execute' must contain an action object with a string 'name'.",
          });
        }
        const payload =
          typeof actionObj["payload"] === "object" && actionObj["payload"] !== null
            ? (actionObj["payload"] as Record<string, unknown>)
            : {};
        return ok({
          type: "execute",
          action: {
            name: actionObj["name"],
            payload,
          },
          rationale: typeof parsed["rationale"] === "string" ? parsed["rationale"] : undefined,
        });
      }

      if (parsed["type"] === "complete") {
        if (typeof parsed["summary"] !== "string") {
          return err({
            code: "PARSE_ERROR",
            message: "ActionDecision of type 'complete' must contain a string 'summary'.",
          });
        }
        return ok({
          type: "complete",
          summary: parsed["summary"],
          output: typeof parsed["output"] === "string" ? parsed["output"] : undefined,
        });
      }

      if (parsed["type"] === "fail") {
        if (typeof parsed["reason"] !== "string") {
          return err({
            code: "PARSE_ERROR",
            message: "ActionDecision of type 'fail' must contain a string 'reason'.",
          });
        }
        return ok({
          type: "fail",
          reason: parsed["reason"],
        });
      }

      return err({
        code: "PARSE_ERROR",
        message: `Unrecognized ActionDecision type: '${String(parsed["type"])}'. Expected 'execute', 'complete', or 'fail'.`,
      });
    } catch (parseError) {
      return err({
        code: "PARSE_ERROR",
        message: `Failed to parse model response as ActionDecision JSON: ${parseError instanceof Error ? parseError.message : String(parseError)}`,
      });
    }
  }
}
