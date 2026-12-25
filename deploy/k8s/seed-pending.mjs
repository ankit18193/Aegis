// Exercise the durable boundary between saving a run and dispatching its first task.
// Run only inside the disposable cluster's API image while the API is offline.
import { createDatabaseContext } from "./dist/db/client.js";
import { PostgresRunRepository } from "./dist/repositories/postgresRunRepository.js";
import { AgentRunService } from "./dist/services/agentRunService.js";

const database = createDatabaseContext();
try {
  const service = new AgentRunService(new PostgresRunRepository(database), undefined, {
    autoExecute: false,
  });
  const result = await service.createRun({ goal: "Resume pending work after API replacement" });
  if (!result.ok || result.value.run.status !== "pending")
    throw new Error("Could not create pending run");
  console.log(result.value.run.id);
} finally {
  await database.close();
}
