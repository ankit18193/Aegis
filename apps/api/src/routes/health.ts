import {
  aggregatePlatformHealth,
  createComponentHealth,
  HealthStatus,
  type PlatformHealth,
} from "@aegis/foundation";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

export function registerHealthRoutes(
  app: FastifyInstance,
  checkDatabase?: () => Promise<unknown>,
): void {
  app.get("/health", (_request: FastifyRequest, reply: FastifyReply) => {
    const health: PlatformHealth = aggregatePlatformHealth([
      createComponentHealth("api", HealthStatus.Healthy, "API service operational"),
    ]);

    void reply.status(200).send(health);
  });

  app.get("/ready", async (_request: FastifyRequest, reply: FastifyReply) => {
    const components = [
      createComponentHealth("api", HealthStatus.Healthy, "API service ready to accept traffic"),
    ];
    if (checkDatabase) {
      try {
        await checkDatabase();
        components.push(createComponentHealth("database", HealthStatus.Healthy));
      } catch {
        components.push(createComponentHealth("database", HealthStatus.Unhealthy));
      }
    }
    const health = aggregatePlatformHealth(components);

    const statusCode = health.status === HealthStatus.Healthy ? 200 : 503;
    return reply.status(statusCode).send(health);
  });
}
