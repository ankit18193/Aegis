import Fastify from "fastify";
import { expect, it, vi } from "vitest";

import { InMemoryRunRepository } from "../repositories/inMemoryRunRepository.js";
import { AgentRunService } from "../services/agentRunService.js";

import { registerAdmission } from "./admission.js";

it("limits submissions before parsing, ignores spoofed forwarding and preserves cancellation", async () => {
  const app = Fastify();
  let time = 0;
  registerAdmission(app, 1, () => time);
  app.post("/runs", () => "ok");
  app.post("/runs/:id/cancel", () => "ok");
  try {
    const submit = { method: "POST" as const, url: "/runs" };
    expect((await app.inject(submit)).statusCode).toBe(200);
    const response = await app.inject({
      ...submit,
      headers: { "x-forwarded-for": "1.2.3.4", "content-type": "application/json" },
      payload: "{",
    });
    expect(response.statusCode).toBe(429);
    expect(response.headers["retry-after"]).toBe("60");
    expect((await app.inject({ ...submit, url: "/runs/id/cancel" })).statusCode).toBe(200);
    expect((await app.inject({ ...submit, remoteAddress: "192.0.2.3" })).statusCode).toBe(200);
    time = 60000;
    expect((await app.inject(submit)).statusCode).toBe(200);
  } finally {
    await app.close();
  }
});

it("reserves capacity during writes, releases failed writes and drains active runs", async () => {
  const repo = new InMemoryRunRepository(false);
  const service = new AgentRunService(repo, undefined, { maxActiveRuns: 1, stepDelayMs: 10 });
  const request = { goal: "Check availability" };
  const save = vi.spyOn(repo, "save").mockRejectedValueOnce(new Error("storage failed"));
  const failed = service.createRun(request);
  const refused = service.createRun(request);
  await expect(failed).rejects.toThrow("storage failed");
  expect(await refused).toMatchObject({
    ok: false,
    error: { error: { code: "SERVICE_UNAVAILABLE" } },
  });
  expect(save).toHaveBeenCalledTimes(1);
  const accepted = await service.createRun(request);
  if (!accepted.ok) throw new Error("Capacity not released");
  expect(accepted.value.run.id).toMatch(/^run-[a-f0-9-]{36}$/);
  expect((await service.createRun(request)).ok).toBe(false);
  await service.drain();
  expect(await service.getRun(accepted.value.run.id)).toMatchObject({
    ok: true,
    value: { run: { status: "completed" } },
  });
  expect((await service.createRun(request)).ok).toBe(false);
});
