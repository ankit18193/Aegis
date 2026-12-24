import Fastify from "fastify";
import { expect, it } from "vitest";

import { registerHealthRoutes } from "./health.js";

it("keeps liveness separate from database availability and recovers readiness", async () => {
  const app = Fastify();
  let online = false;
  registerHealthRoutes(app, () =>
    online ? Promise.resolve() : Promise.reject(new Error("private database details")),
  );
  try {
    const down = await app.inject("/ready");
    expect(down.statusCode).toBe(503);
    expect(down.body).not.toContain("private database details");
    expect((await app.inject("/health")).statusCode).toBe(200);
    online = true;
    expect((await app.inject("/ready")).statusCode).toBe(200);
  } finally {
    await app.close();
  }
});
