import { err, ok, runId } from "@aegis/types";
import { expect, it, vi } from "vitest";

import { DefaultActionExecutor } from "./action.js";
import type { IModelProvider } from "./model.js";
import { ModelPlanner } from "./planner.js";
import { AgentRuntime } from "./runtime.js";
import { AgentState } from "./state.js";

const state = (): AgentState => AgentState.init(runId("run-chaos"), "Verify recovery");
const completed = ok({ content: JSON.stringify({ type: "complete", summary: "done" }) });

it("recovers a reported timeout once and charges both calls to this state", async () => {
  const generate = vi
    .fn<IModelProvider["generate"]>()
    .mockResolvedValueOnce(err({ code: "TIMEOUT", message: "busy" }))
    .mockResolvedValue(completed);
  const planner = new ModelPlanner({ name: "test", generate }, undefined, { maxCalls: 2 });
  const current = state();
  expect(await planner.plan(current)).toMatchObject({ ok: true });
  expect(await planner.plan(current)).toMatchObject({
    ok: false,
    error: { message: "Model call budget exhausted" },
  });
  expect(generate).toHaveBeenCalledTimes(2);
  expect((await planner.plan(state())).ok).toBe(true);
});

it("aborts a stalled call without overlapping retries", async () => {
  vi.useFakeTimers();
  try {
    const generate = vi.fn<IModelProvider["generate"]>(() => new Promise(() => undefined));
    const planner = new ModelPlanner({ name: "stalled", generate }, undefined, { timeoutMs: 25 });
    const decision = planner.plan(state());
    await vi.advanceTimersByTimeAsync(25);
    expect(await decision).toMatchObject({
      ok: false,
      error: { message: "Model deadline exceeded" },
    });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(generate.mock.calls[0]?.[1]?.aborted).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

it("stops planning on cancellation even if the provider never resolves", async () => {
  const controller = new AbortController();
  const planner = new ModelPlanner({
    name: "stalled",
    generate: () => new Promise(() => undefined),
  });
  const runtime = new AgentRuntime(planner, new DefaultActionExecutor(), { maxIterations: 2 });
  const pending = runtime.run(state(), controller.signal);
  controller.abort();
  expect(await pending).toMatchObject({ ok: true, value: { status: "cancelled" } });
});

it("rejects oversize prompts before billing and never retries other errors", async () => {
  const generate = vi.fn<IModelProvider["generate"]>().mockRejectedValue(new Error("sensitive"));
  const model = { name: "test", generate };
  const tiny = new ModelPlanner(model, undefined, { maxPromptBytes: 5 });
  expect((await tiny.plan(state())).ok).toBe(false);
  expect(generate).not.toHaveBeenCalled();
  expect(await new ModelPlanner(model).plan(state())).toMatchObject({
    ok: false,
    error: { message: "Model request failed" },
  });
  expect(generate).toHaveBeenCalledTimes(1);
});
