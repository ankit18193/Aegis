// Run through stdin in a worker pod on a disposable cluster.
import { randomUUID } from "node:crypto";
import { Kafka } from "kafkajs";

const id = randomUUID();
const recovery = process.argv[2] === "worker-2";
const workerId = recovery ? "worker-2" : process.env.WORKER_ID;
const taskId = "task-" + id;
const assignmentId = "asgn-" + id;
const time = new Date().toISOString();
const envelope = {
  id: "evt-" + id,
  source: "aegis.workflow.engine",
  type: "task_assigned",
  specVersion: "1.0",
  time,
  aggregateType: "TaskAssignment",
  aggregateId: taskId,
  correlationId: "corr-" + id,
  data: {
    assignmentId,
    taskId,
    workerId,
    runId: "run-" + id,
    assignedAt: time,
    task: {
      id: taskId,
      name: "general",
      status: "queued",
      description: "Verify task execution inside Kubernetes",
      attemptCount: 0,
      version: 1,
      input: { goal: "Complete the cluster smoke test" },
    },
  },
};
const kafka = new Kafka({ brokers: process.env.KAFKA_BROKERS.split(",") });
const results = "aegis.tasks.results";

const producer = kafka.producer();
const consumer = kafka.consumer({ groupId: "verify-" + id });
try {
  await producer.connect();
  await consumer.connect();
  await consumer.subscribe({ topic: results, fromBeginning: true });
  const { promise, resolve } = Promise.withResolvers();
  await consumer.run({
    eachMessage: async ({ message }) => {
      const result = JSON.parse(message.value.toString()).data;
      if (result.assignmentId === assignmentId) resolve(result);
    },
  });
  await producer.send({
    topic: "aegis.tasks.assign." + workerId,
    messages: Array.from({ length: recovery ? 2 : 1 }, () => ({
      key: taskId,
      value: JSON.stringify(envelope),
    })),
  });
  if (recovery) console.log("QUEUED", assignmentId);
  const result = await promise;
  if (result.workerId !== workerId || result.taskId !== taskId || result.status !== "SUCCEEDED") {
    throw new Error("Unexpected worker result: " + result.status);
  }
  console.log(workerId, assignmentId, result.status);
} finally {
  await consumer.disconnect();
  await producer.disconnect();
}
