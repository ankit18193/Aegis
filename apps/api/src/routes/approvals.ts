import { timingSafeEqual } from "node:crypto";

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import type { ToolApprovals } from "../tools/approvals.js";

export function registerApprovalRoutes(
  app: FastifyInstance,
  approvals: ToolApprovals,
  token: string,
): void {
  const expected = Buffer.from("Bearer " + token);
  const authenticate = async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    void reply.header("Cache-Control", "no-store");
    const supplied = Buffer.from(req.headers.authorization ?? "");
    if (supplied.length !== expected.length || !timingSafeEqual(expected, supplied)) {
      void reply.code(401).send({ error: "Operator authorization required" });
    }
  };
  app.get("/security/approvals", { onRequest: authenticate }, () => ({ items: approvals.list() }));
  app.post<{ Params: { id: string } }>(
    "/security/approvals/:id",
    { onRequest: authenticate },
    (req, reply) => {
      const body = z
        .object({ decision: z.enum(["approve", "reject"]) })
        .strict()
        .safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: "Expected approve or reject" });
      if (!approvals.decide(req.params.id, body.data.decision === "approve"))
        return reply.code(404).send({ error: "No pending request" });
      return reply.code(204).send();
    },
  );
}
