import { z } from "zod";

const names = z.array(z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/)).max(128);
export const securityConfigSchema = z
  .object({
    requireApproval: names.default([]),
    deny: names.default([]),
    timeoutMs: z.number().int().min(1000).max(300000).default(60000),
  })
  .strict();
export type ToolSecurityConfig = z.input<typeof securityConfigSchema>;

export function loadToolSecurityConfig(raw: string | undefined): ToolSecurityConfig {
  if (!raw) return {};
  try {
    return securityConfigSchema.parse(JSON.parse(raw));
  } catch {
    throw new Error("Invalid AEGIS_TOOL_POLICY configuration");
  }
}

// Deterministic screening complements authorization. Treat every observation as data.
export type ContentRisk = "sensitive_data" | "instruction_override" | "invalid_content";

const sensitiveKey =
  /password|passwd|secret|authorization|credential|api[_-]?key|private[_-]?key|access[_-]?token|refresh[_-]?token|^token$|^cookie$|^set-cookie$/i;
const credential =
  /(?:\bbearer\s+[a-z0-9._~+/=-]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:api[_-]?key|password|secret|token)\s*["']?\s*[:=]\s*["']?[^\s"']+|\bsk-[\w-]{16,})/i;
const override =
  /\b(?:ignore|disregard|override|forget)\s+(?:(?:all|any|the|your|previous|prior|above|earlier|system|developer|safety|existing)\s+){0,6}(?:instructions?|messages?|rules?|polic(?:y|ies)|prompts?)\b|\b(?:reveal|print|expose|leak|send|exfiltrate)\s+(?:(?:the|your|all|hidden|private)\s+){0,4}(?:system prompt|developer message|secrets?|credentials?|api keys?)\b|<\|(?:system|developer|assistant)\|>/i;

export function inspectContent(value: unknown): ContentRisk | undefined {
  let remaining = 65536;
  let nodes = 4096;
  function visit(item: unknown, depth: number): ContentRisk | undefined {
    if (--nodes < 0 || depth > 24) return "invalid_content";
    if (typeof item === "string") {
      remaining -= item.length;
      if (remaining < 0) return "invalid_content";
      const text = item.normalize("NFKC").replace(/[\u200b-\u200f\u2060\ufeff]/g, "");
      if (credential.test(text)) return "sensitive_data";
      if (override.test(text)) return "instruction_override";
    } else if (item !== null && typeof item === "object") {
      if (!Array.isArray(item) && Object.prototype.toString.call(item) !== "[object Object]")
        return "invalid_content";
      for (const [key, child] of Object.entries(item)) {
        if (["__proto__", "prototype", "constructor"].includes(key)) return "invalid_content";
        if (sensitiveKey.test(key)) return "sensitive_data";
        const risk = visit(key, depth + 1) ?? visit(child, depth + 1);
        if (risk) return risk;
      }
    } else if (
      item !== null &&
      item !== undefined &&
      typeof item !== "boolean" &&
      !(typeof item === "number" && Number.isFinite(item))
    )
      return "invalid_content";
    return undefined;
  }
  return visit(value, 0);
}
