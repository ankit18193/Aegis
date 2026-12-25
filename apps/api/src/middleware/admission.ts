import { createApiError } from "@aegis/contracts";
import type { FastifyInstance } from "fastify";

export function readLimit(name: string, fallback: number): number {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < 1)
    throw new Error(name + " must be a positive integer");
  return value;
}

const submissions = new Set([
  "/runs",
  "/evaluations/suites",
  "/evaluations/runs",
  "/evaluations/scenarios",
]);

export function registerAdmission(app: FastifyInstance, limit: number, now = Date.now): void {
  let reset = now() + 60000;
  const clients = new Map<string, number>();
  app.addHook("onRequest", async (req, reply) => {
    if (req.method !== "POST" || !submissions.has(req.routeOptions.url ?? "")) return;
    const time = now();
    if (time >= reset) {
      clients.clear();
      reset = time + 60000;
    }
    const count = clients.get(req.ip) ?? 0;
    if (count >= limit || (!count && clients.size >= 4096)) {
      void reply
        .header("Retry-After", Math.ceil((reset - time) / 1000))
        .code(429)
        .send(
          createApiError("RATE_LIMITED", "Submission limit reached.", undefined, req.requestId),
        );
      return;
    }
    clients.set(req.ip, count + 1);
  });
}
