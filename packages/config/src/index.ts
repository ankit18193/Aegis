/**
 * @aegis/config
 *
 * Centralized configuration handling for the Aegis platform.
 *
 * NOTE: This is a Phase 0 placeholder.
 * In future phases, this package will:
 * - Parse and validate environment variables (using zod or similar)
 * - Provide typed config objects to all platform components
 * - Support different config sources (env, files, remote config)
 * - Implement config hot-reloading where appropriate
 */

import fs from "node:fs";
import path from "node:path";

import type { WorkerId } from "@aegis/types";
import { workerId } from "@aegis/types";

// ─────────────────────────────────────────────────────────────────────────────
// Environment helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Loads .env file into process.env if present.
 * Uses native Node.js process.loadEnvFile (zero external dependencies).
 */
function tryLoadEnv(): void {
  if (typeof process.loadEnvFile !== "function") return;

  const candidates = [
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), "../../.env"),
  ];

  for (const file of candidates) {
    if (fs.existsSync(file)) {
      try {
        process.loadEnvFile(file);
        break;
      } catch {
        // Continue searching
      }
    }
  }
}

tryLoadEnv();

/**
 * Supported runtime environments.
 */
export type NodeEnv = "development" | "test" | "production";

/**
 * Returns the current NODE_ENV as a typed value.
 * Defaults to "development" if unset or unrecognized.
 */
export function getNodeEnv(): NodeEnv {
  const raw = process.env["NODE_ENV"];
  if (raw === "production" || raw === "test") {
    return raw;
  }
  return "development";
}

/**
 * Returns true if running in production.
 */
export function isProduction(): boolean {
  return getNodeEnv() === "production";
}

/**
 * Returns true if running in a test environment.
 */
export function isTest(): boolean {
  return getNodeEnv() === "test";
}

/**
 * Reads a required environment variable, throwing if it is not set.
 *
 * @param key - The environment variable name.
 * @throws Error if the variable is not defined.
 */
export function requireEnv(key: string): string {
  const value = process.env[key];
  if (value === undefined || value === "") {
    throw new Error(`Required environment variable "${key}" is not set.`);
  }
  return value;
}

/**
 * Reads an optional environment variable with a fallback default.
 *
 * @param key - The environment variable name.
 * @param defaultValue - Value to use when the variable is not set.
 */
export function optionalEnv(key: string, defaultValue: string): string {
  return process.env[key] ?? defaultValue;
}

// ─────────────────────────────────────────────────────────────────────────────
// Base application config (minimal, Phase 0)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Base configuration shared across all Aegis services.
 *
 * NOTE: In future phases this will be expanded to include
 * database, cache, Kafka, AI provider, and observability configuration.
 */
export interface BaseConfig {
  readonly nodeEnv: NodeEnv;
  readonly logLevel: string;
}

/**
 * Reads the base configuration from the environment.
 */
export function loadBaseConfig(): BaseConfig {
  return {
    nodeEnv: getNodeEnv(),
    logLevel: optionalEnv("LOG_LEVEL", "info"),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Database config (Phase 5: Persistent State)
// ─────────────────────────────────────────────────────────────────────────────

export interface DatabaseConfig {
  readonly url?: string | undefined;
  readonly poolMin: number;
  readonly poolMax: number;
}

/**
 * Reads database configuration from the environment.
 * Maps DATABASE_URL, DATABASE_POOL_MIN, and DATABASE_POOL_MAX per .env.example.
 */
export function loadDatabaseConfig(): DatabaseConfig {
  const url = process.env["DATABASE_URL"];
  const poolMinStr = optionalEnv("DATABASE_POOL_MIN", "2");
  const poolMaxStr = optionalEnv("DATABASE_POOL_MAX", "10");

  const poolMin = parseInt(poolMinStr, 10);
  const poolMax = parseInt(poolMaxStr, 10);

  return {
    url: url && url.trim().length > 0 ? url.trim() : undefined,
    poolMin: Number.isNaN(poolMin) || poolMin < 1 ? 2 : poolMin,
    poolMax: Number.isNaN(poolMax) || poolMax < 1 ? 10 : poolMax,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Agent Runtime config (Phase 6: Agent Runtime)
// ─────────────────────────────────────────────────────────────────────────────

export interface AgentConfig {
  readonly maxIterations: number;
}

/**
 * Reads agent runtime configuration from the environment.
 * Maps AGENT_MAX_ITERATIONS (default: 10).
 */
export function loadAgentConfig(): AgentConfig {
  const maxIterationsStr = optionalEnv("AGENT_MAX_ITERATIONS", "10");
  const maxIterations = parseInt(maxIterationsStr, 10);

  return {
    maxIterations: Number.isNaN(maxIterations) || maxIterations < 1 ? 10 : maxIterations,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Kafka Event Backbone config (Phase 10A: Kafka Event Backbone Foundation)
// ─────────────────────────────────────────────────────────────────────────────

export interface KafkaConfig {
  readonly brokers: readonly string[];
  readonly clientId: string;
  readonly eventsTopic: string;
  readonly connectionTimeoutMs: number;
  readonly requestTimeoutMs: number;
  readonly maxRetries: number;
  readonly retryInitialDelayMs: number;
  readonly retryMaxDelayMs: number;
  // Consumer configuration (Phase 10B)
  readonly groupId: string;
  readonly sessionTimeoutMs: number;
  readonly heartbeatIntervalMs: number;
  readonly shutdownTimeoutMs: number;
  readonly fromBeginning: boolean;
}

/**
 * Reads Kafka event backbone configuration from the environment.
 */
export function loadKafkaConfig(env: NodeJS.ProcessEnv = process.env): KafkaConfig {
  const rawBrokers = env["KAFKA_BROKERS"];
  const brokers =
    rawBrokers && rawBrokers.trim().length > 0
      ? rawBrokers
          .split(",")
          .map((b) => b.trim())
          .filter((b) => b.length > 0)
      : ["localhost:9092"];

  const clientId = (env["KAFKA_CLIENT_ID"] ?? "aegis-api").trim() || "aegis-api";
  const eventsTopic = (env["KAFKA_EVENTS_TOPIC"] ?? "aegis.events").trim() || "aegis.events";
  const groupId =
    (env["KAFKA_GROUP_ID"] ?? "aegis-consumer-group").trim() || "aegis-consumer-group";
  const fromBeginning = env["KAFKA_FROM_BEGINNING"] === "true";

  const parseNumber = (
    val: string | undefined,
    defaultVal: number,
    min: number,
    max: number,
  ): number => {
    if (!val) return defaultVal;
    const parsed = parseInt(val, 10);
    if (Number.isNaN(parsed) || parsed < min || parsed > max) {
      return defaultVal;
    }
    return parsed;
  };

  return {
    brokers: brokers.length > 0 ? brokers : ["localhost:9092"],
    clientId,
    eventsTopic,
    connectionTimeoutMs: parseNumber(env["KAFKA_CONNECTION_TIMEOUT_MS"], 5000, 100, 60000),
    requestTimeoutMs: parseNumber(env["KAFKA_REQUEST_TIMEOUT_MS"], 30000, 100, 300000),
    maxRetries: parseNumber(env["KAFKA_MAX_RETRIES"], 5, 0, 20),
    retryInitialDelayMs: parseNumber(env["KAFKA_RETRY_INITIAL_DELAY_MS"], 100, 10, 10000),
    retryMaxDelayMs: parseNumber(env["KAFKA_RETRY_MAX_DELAY_MS"], 1000, 100, 60000),
    groupId,
    sessionTimeoutMs: parseNumber(env["KAFKA_SESSION_TIMEOUT_MS"], 30000, 1000, 300000),
    heartbeatIntervalMs: parseNumber(env["KAFKA_HEARTBEAT_INTERVAL_MS"], 3000, 100, 60000),
    shutdownTimeoutMs: parseNumber(env["KAFKA_SHUTDOWN_TIMEOUT_MS"], 10000, 1000, 60000),
    fromBeginning,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Worker config (Phase 11A: Worker Foundation)
// ─────────────────────────────────────────────────────────────────────────────

export interface WorkerConfig {
  readonly workerId?: WorkerId | undefined;
  readonly workerName: string;
  readonly maxConcurrency: number;
  readonly taskTypes: readonly string[];
  readonly tools: readonly string[];
  readonly shutdownTimeoutMs: number;
  // Kafka task assignment configuration (Phase 11B)
  readonly kafkaBrokers: readonly string[];
  readonly taskAssignmentTopic: string;
  readonly workerConsumerGroupId: string;
  // Worker execution & result reporting configuration (Phase 11C)
  readonly taskResultTopic: string;
  readonly maxConcurrentTasks: number;
  // Worker heartbeat & coordination configuration (Phase 11D)
  readonly workerHeartbeatIntervalMs: number;
  readonly workerHeartbeatTimeoutMs: number;
  readonly workerHeartbeatTopic: string;
  readonly workerPresenceConsumerGroup: string;
}

/**
 * Reads worker configuration from the environment.
 * Maps WORKER_ID, WORKER_NAME, WORKER_MAX_CONCURRENCY, WORKER_TASK_TYPES,
 * WORKER_TOOLS, WORKER_SHUTDOWN_TIMEOUT_MS, KAFKA_BROKERS,
 * AEGIS_TASK_ASSIGNMENT_TOPIC, AEGIS_WORKER_CONSUMER_GROUP_ID,
 * AEGIS_TASK_RESULT_TOPIC, AEGIS_WORKER_MAX_CONCURRENT_TASKS,
 * WORKER_HEARTBEAT_INTERVAL_MS, WORKER_HEARTBEAT_TIMEOUT_MS,
 * AEGIS_WORKER_HEARTBEAT_TOPIC, and AEGIS_WORKER_PRESENCE_CONSUMER_GROUP.
 */
export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const rawId = env["WORKER_ID"];
  const workerIdVal = rawId && rawId.trim().length > 0 ? workerId(rawId.trim()) : undefined;
  const workerName = (env["WORKER_NAME"] ?? "aegis-worker-1").trim() || "aegis-worker-1";

  const rawConcurrency = env["WORKER_MAX_CONCURRENCY"];
  const parsedConcurrency = rawConcurrency ? parseInt(rawConcurrency, 10) : 1;
  const maxConcurrency =
    Number.isNaN(parsedConcurrency) || parsedConcurrency < 1 ? 1 : parsedConcurrency;

  const rawTaskTypes = env["WORKER_TASK_TYPES"];
  const taskTypes =
    rawTaskTypes && rawTaskTypes.trim().length > 0
      ? rawTaskTypes
          .split(",")
          .map((t) => t.trim())
          .filter((t) => t.length > 0)
      : ["*"];

  const rawTools = env["WORKER_TOOLS"];
  const tools =
    rawTools && rawTools.trim().length > 0
      ? rawTools
          .split(",")
          .map((t) => t.trim())
          .filter((t) => t.length > 0)
      : [];

  const rawTimeout = env["WORKER_SHUTDOWN_TIMEOUT_MS"];
  const parsedTimeout = rawTimeout ? parseInt(rawTimeout, 10) : 10000;
  const shutdownTimeoutMs =
    Number.isNaN(parsedTimeout) || parsedTimeout < 100 || parsedTimeout > 60000
      ? 10000
      : parsedTimeout;

  const rawBrokers = env["KAFKA_BROKERS"];
  const kafkaBrokers =
    rawBrokers && rawBrokers.trim().length > 0
      ? rawBrokers
          .split(",")
          .map((b) => b.trim())
          .filter((b) => b.length > 0)
      : ["localhost:9092"];

  const taskAssignmentTopic =
    (
      env["AEGIS_TASK_ASSIGNMENT_TOPIC"] ??
      env["KAFKA_TASK_ASSIGNMENT_TOPIC"] ??
      "aegis.tasks.assign"
    ).trim() || "aegis.tasks.assign";

  const workerConsumerGroupId =
    (
      env["AEGIS_WORKER_CONSUMER_GROUP_ID"] ??
      env["WORKER_CONSUMER_GROUP_ID"] ??
      "aegis-workers"
    ).trim() || "aegis-workers";

  const taskResultTopic =
    (
      env["AEGIS_TASK_RESULT_TOPIC"] ??
      env["KAFKA_TASK_RESULT_TOPIC"] ??
      "aegis.tasks.results"
    ).trim() || "aegis.tasks.results";

  const rawConcurrentTasks =
    env["AEGIS_WORKER_MAX_CONCURRENT_TASKS"] ?? env["WORKER_MAX_CONCURRENT_TASKS"];
  const parsedConcurrentTasks = rawConcurrentTasks ? parseInt(rawConcurrentTasks, 10) : undefined;
  const maxConcurrentTasks =
    parsedConcurrentTasks !== undefined &&
    !Number.isNaN(parsedConcurrentTasks) &&
    parsedConcurrentTasks >= 1
      ? parsedConcurrentTasks
      : maxConcurrency >= 1
        ? maxConcurrency
        : 1;

  const rawInterval =
    env["WORKER_HEARTBEAT_INTERVAL_MS"] ?? env["AEGIS_WORKER_HEARTBEAT_INTERVAL_MS"];
  const parsedInterval = rawInterval ? parseInt(rawInterval, 10) : 10000;
  const workerHeartbeatIntervalMs =
    Number.isNaN(parsedInterval) || parsedInterval < 100 || parsedInterval > 300000
      ? 10000
      : parsedInterval;

  const rawTimeoutHb =
    env["WORKER_HEARTBEAT_TIMEOUT_MS"] ?? env["AEGIS_WORKER_HEARTBEAT_TIMEOUT_MS"];
  const parsedTimeoutHb = rawTimeoutHb ? parseInt(rawTimeoutHb, 10) : 30000;
  let workerHeartbeatTimeoutMs =
    Number.isNaN(parsedTimeoutHb) || parsedTimeoutHb < 500 || parsedTimeoutHb > 600000
      ? 30000
      : parsedTimeoutHb;

  // Invariant: timeout must strictly exceed interval
  if (workerHeartbeatTimeoutMs <= workerHeartbeatIntervalMs) {
    workerHeartbeatTimeoutMs = workerHeartbeatIntervalMs * 3;
  }

  const workerHeartbeatTopic =
    (
      env["AEGIS_WORKER_HEARTBEAT_TOPIC"] ??
      env["KAFKA_WORKER_HEARTBEAT_TOPIC"] ??
      "aegis.workers.heartbeat"
    ).trim() || "aegis.workers.heartbeat";

  const workerPresenceConsumerGroup =
    (
      env["AEGIS_WORKER_PRESENCE_CONSUMER_GROUP"] ??
      env["WORKER_PRESENCE_CONSUMER_GROUP"] ??
      "aegis-worker-presence"
    ).trim() || "aegis-worker-presence";

  return {
    workerId: workerIdVal,
    workerName,
    maxConcurrency,
    taskTypes: taskTypes.length > 0 ? taskTypes : ["*"],
    tools,
    shutdownTimeoutMs,
    kafkaBrokers: kafkaBrokers.length > 0 ? kafkaBrokers : ["localhost:9092"],
    taskAssignmentTopic,
    workerConsumerGroupId,
    taskResultTopic,
    maxConcurrentTasks,
    workerHeartbeatIntervalMs,
    workerHeartbeatTimeoutMs,
    workerHeartbeatTopic,
    workerPresenceConsumerGroup,
  };
}
