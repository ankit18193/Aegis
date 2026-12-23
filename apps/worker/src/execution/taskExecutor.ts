import type { ExecutionPolicy, IActionExecutor, IPlanner } from "@aegis/agent-runtime";
import {
  AgentRuntime,
  DEFAULT_EXECUTION_POLICY,
  DefaultActionExecutor,
  DeterministicPlanner,
  inspectContent,
  loadToolSecurityConfig,
} from "@aegis/agent-runtime";
import type {
  ITaskExecutor,
  TaskAssignment,
  TaskExecutionContext,
  TaskExecutionResult,
} from "@aegis/contracts";
import { ok } from "@aegis/types";

import {
  mapAgentOutcomeToResult,
  mapAssignmentToExecutionRequest,
  mapRequestToAgentState,
} from "./mapper.js";

export interface TaskExecutorOptions {
  readonly planner?: IPlanner | undefined;
  readonly executor?: IActionExecutor | undefined;
  readonly policy?: ExecutionPolicy | undefined;
  readonly runtimeFactory?:
    | ((planner: IPlanner, executor: IActionExecutor, policy: ExecutionPolicy) => AgentRuntime)
    | undefined;
}

/**
 * Worker-side task execution coordinator.
 * Implements ITaskExecutor by delegating to canonical AgentRuntime primitives.
 * Completely transport-agnostic: has zero knowledge of Kafka, partitions, or offsets.
 */
export class TaskExecutor implements ITaskExecutor {
  private readonly planner: IPlanner;
  private readonly executor: IActionExecutor;
  private readonly policy: ExecutionPolicy;
  private readonly runtime: AgentRuntime;

  constructor(options: TaskExecutorOptions = {}) {
    this.planner =
      options.planner ??
      new DeterministicPlanner([{ type: "complete", summary: "Default deterministic completion" }]);
    const delegate = options.executor ?? new DefaultActionExecutor();
    const security = loadToolSecurityConfig(process.env["AEGIS_TOOL_POLICY"]);
    const restricted = new Set([...(security.deny ?? []), ...(security.requireApproval ?? [])]);
    // Workers have no operator approval channel. External actions stay on the API.
    this.executor = {
      execute: async (action) => {
        if (
          ["echo", "noop", "calculate"].includes(action.name) &&
          !restricted.has(action.name) &&
          !inspectContent(action.payload)
        ) {
          const result = await delegate.execute(action);
          if (!inspectContent(result.ok ? result.value : result.error)) return result;
        }
        return ok({
          actionName: action.name,
          success: false,
          policyDenied: true,
          error: "Worker action blocked by policy",
          durationMs: 0,
          timestamp: new Date().toISOString(),
        });
      },
    };
    this.policy = options.policy ?? DEFAULT_EXECUTION_POLICY;

    if (options.runtimeFactory) {
      this.runtime = options.runtimeFactory(this.planner, this.executor, this.policy);
    } else {
      this.runtime = new AgentRuntime(this.planner, this.executor, this.policy);
    }
  }

  async execute(
    assignment: TaskAssignment,
    context: TaskExecutionContext,
    abortSignal?: AbortSignal,
  ): Promise<TaskExecutionResult> {
    const request = mapAssignmentToExecutionRequest(assignment, context);
    const state = mapRequestToAgentState(request);
    if (inspectContent(request.goal) || inspectContent(request.context)) {
      state.markFailed("Worker task input blocked by policy");
      return mapAgentOutcomeToResult(state, context);
    }

    try {
      const runResult = await this.runtime.run(state, abortSignal);

      if (!runResult.ok) {
        return mapAgentOutcomeToResult(state, context, new Error(runResult.error.message));
      }

      return mapAgentOutcomeToResult(state, context);
    } catch (err) {
      return mapAgentOutcomeToResult(state, context, err);
    }
  }
}
