import { randomUUID } from "node:crypto";

import type { Kafka } from "kafkajs";

/** Create only a test-owned topic. Production producers do not auto-create missing topics. */
export function liveTopic(): {
  name: string;
  create: (kafka: Kafka) => Promise<() => Promise<void>>;
} {
  const name = "aegis.integration." + randomUUID();
  return {
    name,
    async create(kafka) {
      const admin = kafka.admin();
      await admin.connect();
      try {
        const created = await admin.createTopics({
          waitForLeaders: true,
          topics: [{ topic: name, numPartitions: 2, replicationFactor: 1 }],
        });
        if (!created) throw new Error("Expected a new private test topic");
      } finally {
        await admin.disconnect();
      }
      return async () => {
        await admin.connect();
        try {
          await admin.deleteTopics({ topics: [name] });
        } finally {
          await admin.disconnect();
        }
      };
    },
  };
}
