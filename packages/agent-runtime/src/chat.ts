import { err, ok } from "@aegis/types";
import { z } from "zod";

import type { IModelProvider } from "./model.js";
import { ModelPlanner } from "./planner.js";

const completion = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string().trim().min(1).max(65536) }),
        finish_reason: z.string().nullish(),
      }),
    )
    .nonempty(),
});

const system =
  "Answer the user's request directly in plain text. You cannot invoke tools or perform external actions.";

export function configuredPlanner(env: NodeJS.ProcessEnv): ModelPlanner | undefined {
  const name = env["AEGIS_MODEL_PROVIDER"] ?? "deterministic";
  if (name === "deterministic") return undefined;
  const required = (key: string): string => {
    const value = env[key]?.trim();
    if (!value) throw new Error(key + " is required for " + name);
    return value;
  };
  let url: string;
  let model: string;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  switch (name) {
    case "grok":
      url = "https://api.grok.com/v1/chat/completions";
      model = env["XAI_MODEL"]?.trim() ?? "grok-4.7";
      if (!model) throw new Error("XAI_MODEL cannot be empty");
      headers["Authorization"] = "Bearer " + required("XAI_API_KEY");
      break;
    case "huggingface":
      url = "https://router.huggingface.co/v1/chat/completions";
      model = required("HF_MODEL");
      headers["Authorization"] = "Bearer " + required("HF_TOKEN");
      break;
    case "huggingface-local": {
      const port = Number(env["OLLAMA_PORT"] ?? 11434);
      if (!Number.isInteger(port) || port < 1 || port > 65535)
        throw new Error("Invalid OLLAMA_PORT");
      url = "http://127.0.0.1:" + String(port) + "/v1/chat/completions";
      model = env["HF_LOCAL_MODEL"]?.trim() ?? "hf.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF:Q4_K_M";
      if (!/^hf\.co\/[\w.-]+\/[\w.-]+(?::[\w.-]+)?$/.test(model) || /:cloud$/i.test(model))
        throw new Error("Expected an hf.co GGUF model for local inference");
      break;
    }
    default:
      throw new Error("Invalid AEGIS_MODEL_PROVIDER");
  }

  const provider: IModelProvider = {
    name,
    async generate(prompt, signal) {
      // Only the requested task and its upstream outputs belong in a chat request.
      const { goal } = z.object({ goal: z.string() }).parse(JSON.parse(prompt.userPrompt));
      const deps = prompt.context?.["dependencyOutputs"];
      const content =
        deps && typeof deps === "object" && Object.keys(deps).length
          ? goal + "\n\nPrior task outputs:\n" + JSON.stringify(deps)
          : goal;
      const response = await fetch(url, {
        method: "POST",
        headers,
        redirect: "error",
        signal: signal ?? null,
        body: JSON.stringify({
          model,
          stream: false,
          max_tokens: 1024,
          messages: [
            { role: "system", content: system },
            { role: "user", content },
          ],
        }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        return err({
          code: "PROVIDER_ERROR",
          message: name + " returned HTTP " + String(response.status),
        });
      }
      const parsed = completion.safeParse(await response.json());
      const choice = parsed.data?.choices[0];
      if (!choice || (choice.finish_reason && choice.finish_reason !== "stop"))
        return err({ code: "INVALID_RESPONSE", message: "Incomplete or invalid chat completion" });
      // Treat generated text as data, even when it looks like an executor command.
      return ok({ content: JSON.stringify({ type: "complete", summary: choice.message.content }) });
    },
  };
  return new ModelPlanner(provider, system, {
    maxAttempts: 1,
    maxCalls: 1,
    timeoutMs: name === "huggingface-local" ? 120000 : 60000,
  });
}
