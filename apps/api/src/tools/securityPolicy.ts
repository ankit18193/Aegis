import { inspectContent, type ToolSecurityConfig } from "@aegis/agent-runtime";
import type { Logger } from "@aegis/logger";

import type { ToolApprovals } from "./approvals.js";
import type { IAuthorizationPolicy } from "./authorization.js";
import { calculateTool, echoTool, noopTool } from "./builtins/index.js";
import type { Tool, ToolExecutionContext } from "./tool.js";

export {
  loadToolSecurityConfig,
  securityConfigSchema,
  type ToolSecurityConfig,
} from "@aegis/agent-runtime";

const builtin = new Set<Tool>([calculateTool, echoTool, noopTool] as Tool[]);

export class ToolSecurityPolicy implements IAuthorizationPolicy {
  private readonly denied: Set<string>;
  private readonly review: Set<string>;

  constructor(
    options: ToolSecurityConfig = {},
    private readonly approvals?: ToolApprovals,
    private readonly logger?: Logger,
  ) {
    this.denied = new Set(options.deny);
    this.review = new Set(options.requireApproval);
  }

  private audit(context: ToolExecutionContext, decision: string): void {
    this.logger?.info("Tool policy decision", {
      toolName: context.toolName,
      runId: context.runId,
      taskId: context.taskId,
      decision,
    });
  }

  async canExecute(tool: Tool, context: ToolExecutionContext, input: unknown): Promise<boolean> {
    if (
      this.denied.has(tool.name) ||
      tool.name !== context.toolName ||
      (!builtin.has(tool) && !this.review.has(tool.name))
    ) {
      this.audit(context, "denied");
      return false;
    }
    const risk = inspectContent(input);
    if (risk) {
      this.audit(context, risk);
      return false;
    }
    if (this.review.has(tool.name)) {
      this.audit(context, "approval_required");
      const decision = (await this.approvals?.request(context, input)) ?? "unavailable";
      this.audit(context, decision);
      return decision === "approved";
    }
    this.audit(context, "allowed");
    return true;
  }

  allowOutput(context: ToolExecutionContext, output: unknown): boolean {
    const risk = inspectContent(output);
    if (risk) this.audit(context, "blocked_output_" + risk);
    return !risk;
  }

  isExternal(tool: Tool): boolean {
    return !builtin.has(tool);
  }
}
