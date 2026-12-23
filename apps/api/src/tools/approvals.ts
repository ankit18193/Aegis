import { randomUUID } from "node:crypto";

import type { ToolExecutionContext } from "./tool.js";

interface Approval {
  id: string;
  runId: string;
  taskId: string;
  toolName: string;
  input: unknown;
  expiresAt: string;
}
export type Decision = "approved" | "rejected" | "expired" | "cancelled" | "unavailable";

// One pending continuation owns each approval. No reusable grant is issued.
export class ToolApprovals {
  private readonly pending = new Map<
    string,
    { request: Approval; finish: (decision: Decision) => void }
  >();
  private closed = false;

  constructor(private readonly timeoutMs = 60000) {}

  list(): Approval[] {
    return [...this.pending.values()].map((entry) => structuredClone(entry.request));
  }

  request(context: ToolExecutionContext, input: unknown): Promise<Decision> {
    const { runId, taskId, toolName, abortSignal } = context;
    if (this.closed || !runId || !taskId || abortSignal?.aborted || this.pending.size >= 100)
      return Promise.resolve("unavailable");
    const id = randomUUID();
    const deadline = Date.now() + this.timeoutMs;
    const request = {
      id,
      runId,
      taskId,
      toolName,
      input: structuredClone(input),
      expiresAt: new Date(deadline).toISOString(),
    };
    return new Promise((resolve) => {
      const finish = (decision: Decision): void => {
        if (!this.pending.delete(id)) return;
        clearTimeout(timer);
        abortSignal?.removeEventListener("abort", cancel);
        resolve(Date.now() >= deadline ? "expired" : decision);
      };
      const cancel = (): void => {
        finish("cancelled");
      };
      const timer = setTimeout(() => {
        finish("expired");
      }, this.timeoutMs);
      timer.unref();
      this.pending.set(id, { request, finish });
      abortSignal?.addEventListener("abort", cancel, { once: true });
    });
  }

  decide(id: string, approved: boolean): boolean {
    const entry = this.pending.get(id);
    if (!entry) return false;
    if (Date.parse(entry.request.expiresAt) <= Date.now()) {
      entry.finish("expired");
      return false;
    }
    entry.finish(approved ? "approved" : "rejected");
    return true;
  }

  close(): void {
    this.closed = true;
    for (const entry of this.pending.values()) entry.finish("cancelled");
  }
}
