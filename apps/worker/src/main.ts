/**
 * Aegis Worker — Application Entry Point
 *
 * Phase 11A: Worker Foundation
 *
 * Starts the Aegis Worker process runtime with canonical identity,
 * lifecycle state management, and graceful shutdown handlers.
 */

import { startTelemetry } from "@aegis/logger";

import { runWorkerProcess } from "./worker/runner.js";

async function main(): Promise<void> {
  const stopTelemetry = await startTelemetry("aegis-worker");
  try {
    await runWorkerProcess({
      onExit: (code) => {
        void stopTelemetry().finally(() => process.exit(code));
      },
    });
  } catch (error) {
    await stopTelemetry();
    throw error;
  }
}

main().catch((error: unknown) => {
  console.error("Fatal unhandled error during worker startup:", error);
  process.exit(1);
});
