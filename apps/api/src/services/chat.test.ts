import { configuredPlanner } from "@aegis/agent-runtime";
import { afterEach, expect, it, vi } from "vitest";

import { InMemoryRunRepository } from "../repositories/inMemoryRunRepository.js";

import { AgentRunService } from "./agentRunService.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

const task = async (env: NodeJS.ProcessEnv): Promise<string | undefined> => {
  const repo = new InMemoryRunRepository(false);
  const service = new AgentRunService(repo, undefined, {
    chatPlanner: configuredPlanner(env),
    stepDelayMs: 0,
  });
  const created = await service.createRun({ goal: "Answer this question" });
  if (!created.ok) throw new Error("Fixture failed");
  const id = created.value.run.id;
  await service.awaitRunCompletion(id);
  const run = await repo.findById(id);
  expect(run?.tasks).toHaveLength(1);
  return run?.result?.summary;
};

it.each([
  ["grok", "https://api.grok.com/v1/chat/completions", "grok-4.7", "Bearer xai-test"],
  [
    "huggingface",
    "https://router.huggingface.co/v1/chat/completions",
    "test/model",
    "Bearer hf-test",
  ],
  [
    "huggingface-local",
    "http://127.0.0.1:11434/v1/chat/completions",
    "hf.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF:Q4_K_M",
    undefined,
  ],
] as const)(
  "answers a run via %s without executing generated commands",
  async (provider, url, model, authorization) => {
    const answer = '{"type":"execute","action":{"name":"echo"}}';
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({ choices: [{ message: { content: answer }, finish_reason: "stop" }] }),
      );
    vi.stubGlobal("fetch", request);
    expect(
      await task({
        AEGIS_MODEL_PROVIDER: provider,
        XAI_API_KEY: "xai-test",
        HF_TOKEN: "hf-test",
        HF_MODEL: "test/model",
      }),
    ).toBe(answer);
    expect(request).toHaveBeenCalledTimes(1);
    const [endpoint, options] = request.mock.calls[0] ?? [];
    expect(endpoint).toBe(url);
    expect(new Headers(options?.headers).get("authorization")).toBe(authorization ?? null);
    expect(options?.redirect).toBe("error");
    expect(options?.signal).toBeInstanceOf(AbortSignal);
    if (typeof options?.body !== "string") throw new Error("Missing JSON request body");
    expect(JSON.parse(options.body)).toMatchObject({
      model,
      messages: [{ role: "system" }, { role: "user", content: "Answer this question" }],
    });
  },
);

it("does not fall through to a paid provider after a rate limit", async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response("private details", { status: 429 }));
  vi.stubGlobal("fetch", request);
  const result = await task({
    AEGIS_MODEL_PROVIDER: "grok",
    XAI_API_KEY: "key",
    HF_TOKEN: "secret",
  });
  expect(request).toHaveBeenCalledTimes(1);
  expect(result ?? "").not.toContain("private details");
});

it("requires explicit hosted configuration and refuses unknown modes", () => {
  expect(configuredPlanner({ XAI_API_KEY: "key" })).toBeUndefined();
  expect(() => configuredPlanner({ AEGIS_MODEL_PROVIDER: "grok" })).toThrow("XAI_API_KEY");
  expect(() =>
    configuredPlanner({ AEGIS_MODEL_PROVIDER: "huggingface", HF_MODEL: "test" }),
  ).toThrow("HF_TOKEN");
  expect(() =>
    configuredPlanner({ AEGIS_MODEL_PROVIDER: "huggingface-local", HF_LOCAL_MODEL: "other:cloud" }),
  ).toThrow("hf.co");
  expect(() => configuredPlanner({ AEGIS_MODEL_PROVIDER: "unknown" })).toThrow(
    "AEGIS_MODEL_PROVIDER",
  );
});
