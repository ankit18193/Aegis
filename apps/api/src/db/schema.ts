/**
 * Relational database schema for Aegis execution platform using Drizzle ORM.
 * Defines runs, tasks, and run_events tables with relational foreign keys,
 * query indexes, and typed constraints mapped from canonical contracts.
 */

import type {
  EvaluationResult,
  EvaluationRun,
  EvaluationSuite,
  GenericEnvelope,
  RunResult,
} from "@aegis/contracts";
import { relations } from "drizzle-orm";
import {
  foreignKey,
  primaryKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export const evaluationSuites = pgTable(
  "evaluation_suites",
  {
    id: text("id").notNull(),
    version: integer("version").notNull(),
    snapshot: jsonb("snapshot").$type<EvaluationSuite>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.id, t.version] })],
);

export const evaluationRuns = pgTable(
  "evaluation_runs",
  {
    id: text("id").primaryKey(),
    suiteId: text("suite_id").notNull(),
    suiteVersion: integer("suite_version").notNull(),
    createdAt: text("created_at").notNull(),
    status: text("status").notNull(),
    snapshot: jsonb("snapshot").$type<EvaluationRun>().notNull(),
    results: jsonb("results").$type<EvaluationResult[]>().notNull().default([]),
  },
  (t) => [
    foreignKey({
      columns: [t.suiteId, t.suiteVersion],
      foreignColumns: [evaluationSuites.id, evaluationSuites.version],
    }),
    index("evaluation_runs_order_idx").on(t.createdAt.desc(), t.id.desc()),
  ],
);

/**
 * Runs Table — Root aggregate for execution runs.
 */
export const runsTable = pgTable(
  "runs",
  {
    id: text("id").primaryKey(),
    goal: text("goal").notNull(),
    status: text("status").notNull(),
    progress: integer("progress").notNull().default(0),
    workflowId: text("workflow_id").notNull(),
    workflowName: text("workflow_name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).notNull(),
    result: jsonb("result").$type<RunResult>(),
  },
  (table) => [
    index("runs_status_idx").on(table.status),
    index("runs_created_at_idx").on(table.createdAt.desc()),
  ],
);

/**
 * Tasks Table — Execution tasks belonging to a run.
 * Relational foreign key cascades on run deletion.
 */
export const tasksTable = pgTable(
  "tasks",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => runsTable.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    status: text("status").notNull(),
    attemptCount: integer("attempt_count").notNull().default(0),
    workerId: text("worker_id"),
    version: integer("version").notNull().default(1),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "string" }),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "string" }),
    output: text("output"),
    error: text("error"),
    dependencies: jsonb("dependencies").$type<string[]>(),
    input: jsonb("input").$type<string | Record<string, unknown>>(),
    leaseId: text("lease_id"),
    leaseUntil: timestamp("lease_until", { withTimezone: true, mode: "string" }),
    leaseExpiredAt: timestamp("lease_expired_at", { withTimezone: true, mode: "string" }),
  },
  (table) => [
    index("tasks_run_id_idx").on(table.runId),
    index("tasks_run_id_status_idx").on(table.runId, table.status),
    index("tasks_worker_id_idx").on(table.workerId),
    index("tasks_lease_until_idx").on(table.status, table.leaseUntil),
    index("tasks_orphan_recovery_idx").on(table.status, table.leaseExpiredAt),
  ],
);

/**
 * Run Events Table — Audit and timeline events recorded for a run.
 * Relational foreign key cascades on run deletion.
 */
export const runEventsTable = pgTable(
  "run_events",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => runsTable.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    severity: text("severity").notNull(),
    timestamp: timestamp("timestamp", { withTimezone: true, mode: "string" }).notNull(),
    message: text("message").notNull(),
    taskId: text("task_id"),
    taskName: text("task_name"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
  },
  (table) => [index("run_events_run_id_timestamp_idx").on(table.runId, table.timestamp)],
);

/**
 * Drizzle Relations Definitions.
 */
export const runsRelations = relations(runsTable, ({ many }) => ({
  tasks: many(tasksTable),
  events: many(runEventsTable),
}));

export const tasksRelations = relations(tasksTable, ({ one }) => ({
  run: one(runsTable, {
    fields: [tasksTable.runId],
    references: [runsTable.id],
  }),
}));

export const runEventsRelations = relations(runEventsTable, ({ one }) => ({
  run: one(runsTable, {
    fields: [runEventsTable.runId],
    references: [runsTable.id],
  }),
}));

export type RunRecord = typeof runsTable.$inferSelect;
export type InsertRunRecord = typeof runsTable.$inferInsert;

export type TaskRecord = typeof tasksTable.$inferSelect;
export type InsertTaskRecord = typeof tasksTable.$inferInsert;

export type RunEventRecord = typeof runEventsTable.$inferSelect;
export type InsertRunEventRecord = typeof runEventsTable.$inferInsert;

/**
 * Outbox Events Table — Phase 12C: Transactional Outbox Pattern
 * Persists domain and run events transactionally with task mutations for
 * durable, at-least-once publication to Kafka.
 */
export const outboxEventsTable = pgTable(
  "outbox_events",
  {
    id: text("id").primaryKey(),
    aggregateId: text("aggregate_id").notNull(),
    aggregateType: text("aggregate_type").notNull(),
    eventType: text("event_type").notNull(),
    topic: text("topic"),
    payload: jsonb("payload").$type<GenericEnvelope>().notNull(),
    status: text("status").notNull().default("pending"),
    attemptCount: integer("attempt_count").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true, mode: "string" }),
    lockedBy: text("locked_by"),
    publishedAt: timestamp("published_at", { withTimezone: true, mode: "string" }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull(),
  },
  (table) => [
    index("outbox_status_created_at_idx").on(table.status, table.createdAt),
    index("outbox_status_locked_until_idx").on(table.status, table.lockedUntil),
    index("outbox_aggregate_idx").on(table.aggregateType, table.aggregateId),
  ],
);

export type OutboxEventRecord = typeof outboxEventsTable.$inferSelect;
export type InsertOutboxEventRecord = typeof outboxEventsTable.$inferInsert;
