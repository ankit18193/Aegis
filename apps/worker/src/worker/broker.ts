import { createServer } from "node:http";

import { configuredPlanner } from "@aegis/agent-runtime";
import type { WorkerConfig } from "@aegis/config";
import { resolveWorkerAssignmentTopic } from "@aegis/contracts";
import type { Logger } from "@aegis/logger";

import { TaskAssignmentHandler } from "../assignment/handler.js";
import { AssignmentTracker } from "../assignment/tracker.js";
import { TaskAssignmentValidator } from "../assignment/validator.js";
import { TaskExecutionService } from "../execution/executionService.js";
import { TaskExecutor } from "../execution/taskExecutor.js";
import { createWorkerKafkaConsumer, createWorkerKafkaProducer } from "../kafka/client.js";
import { WorkerTaskConsumer } from "../kafka/taskConsumer.js";
import { KafkaTaskResultPublisher } from "../results/kafkaPublisher.js";

export function brokerHooks(
  config: WorkerConfig,
  logger: Logger,
  env: NodeJS.ProcessEnv = process.env,
): {
  onStart: () => Promise<void>;
  onStop: () => Promise<void>;
} {
  const workerId = config.workerId;
  if (!workerId) throw new Error("Kafka workers require a stable WORKER_ID");
  const topic = resolveWorkerAssignmentTopic(config.taskAssignmentTopic, workerId);
  const consumer = createWorkerKafkaConsumer({
    config: { ...config, workerConsumerGroupId: config.workerConsumerGroupId + "-" + workerId },
  });
  const publisher = new KafkaTaskResultPublisher({
    producer: createWorkerKafkaProducer({ config }),
    topic: config.taskResultTopic,
    logger,
  });
  const planner = configuredPlanner(env);
  const executionService = new TaskExecutionService({
    workerId,
    publisher,
    maxConcurrentTasks: config.maxConcurrentTasks,
    logger,
    // Each assignment needs a fresh planner cursor.
    executor: {
      execute: (assignment, context) => new TaskExecutor({ planner }).execute(assignment, context),
    },
  });
  const handler = new TaskAssignmentHandler({
    validator: new TaskAssignmentValidator({
      workerId,
      capabilities: {
        taskTypes: [...config.taskTypes],
        tools: [...config.tools],
        maxConcurrency: config.maxConcurrency,
      },
    }),
    tracker: new AssignmentTracker(),
    logger,
  });
  const tasks = new WorkerTaskConsumer({
    consumer,
    topic,
    executionService,
    handler,
    logger,
    fromBeginning: true,
  });
  let joined = false;
  let fatal = false;
  let draining = false;
  consumer.on(consumer.events.GROUP_JOIN, () => {
    joined = true;
  });
  consumer.on(consumer.events.REBALANCING, () => {
    joined = false;
  });
  consumer.on(consumer.events.DISCONNECT, () => {
    joined = false;
  });
  consumer.on(consumer.events.CRASH, ({ payload }) => {
    joined = false;
    fatal = !payload.restart;
  });
  const server = createServer((request, response) => {
    const ready = joined && tasks.isRunning && !draining && !fatal;
    if (request.url === "/ready") response.writeHead(ready ? 200 : 503).end();
    else if (request.url === "/health") response.writeHead(fatal ? 503 : 200).end();
    else response.writeHead(404).end();
  });
  return {
    async onStart() {
      await publisher.start();
      const started = await tasks.start();
      if (!started.ok) throw new Error(started.error.message);
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(8080, "0.0.0.0", resolve);
      });
    },
    async onStop() {
      draining = true;
      try {
        const stopped = await tasks.stop();
        if (!stopped.ok) throw new Error(stopped.error.message);
      } finally {
        server.close();
        await publisher.stop();
      }
    },
  };
}
