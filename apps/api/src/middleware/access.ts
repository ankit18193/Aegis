import { timingSafeEqual } from "node:crypto";

import { createApiError } from "@aegis/contracts";
import type { FastifyInstance } from "fastify";

export function registerAccess(
  app: FastifyInstance,
  token: string | undefined,
  operator: string | undefined,
): void {
  if (token === undefined) return;
  if (!/^[!-~]{32,256}$/.test(token) || token === operator)
    throw new Error(
      "AEGIS_API_TOKEN must be 32–256 printable non-space ASCII characters and distinct from the approval token",
    );
  const expected = Buffer.from("Bearer " + token);
  app.addHook("onRequest", async (req, reply) => {
    const route = req.routeOptions.url;
    // Approval handlers enforce their own operator-only credential.
    if (
      route === "/health" ||
      route === "/ready" ||
      route === "/security/approvals" ||
      route === "/security/approvals/:id"
    )
      return;
    void reply.header("Cache-Control", "no-store");
    const supplied = Buffer.from(req.headers.authorization ?? "");
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      void reply
        .header("WWW-Authenticate", "Bearer")
        .code(401)
        .send(
          createApiError("UNAUTHORIZED", "API authorization required.", undefined, req.requestId),
        );
    }
  });
}
