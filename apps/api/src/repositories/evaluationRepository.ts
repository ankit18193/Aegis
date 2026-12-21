import type {
  EvaluationRun,
  EvaluationResult,
  EvaluationSuite,
  ListEvaluationRunsQuery,
} from "@aegis/contracts";
import { and, desc, eq, lt, or } from "drizzle-orm";

import type { DatabaseContext } from "../db/client.js";
import { evaluationSuites as suites, evaluationRuns as runs } from "../db/schema.js";

export interface EvaluationRecord {
  run: EvaluationRun;
  results: EvaluationResult[];
}

// Both backends implement insert-only suite versions and compare-and-set run transitions.
// A terminal snapshot and all its results become visible in a single write.
export class EvaluationRepository {
  private readonly versions = new Map<string, EvaluationSuite[]>();
  private readonly records = new Map<string, EvaluationRecord>();

  constructor(private readonly db?: DatabaseContext["db"]) {}

  async suite(id: string, version?: number): Promise<EvaluationSuite | undefined> {
    if (!this.db) {
      const history = this.versions.get(id);
      return version === undefined ? history?.at(-1) : history?.[version - 1];
    }
    const [row] = await this.db
      .select()
      .from(suites)
      .where(
        and(eq(suites.id, id), version === undefined ? undefined : eq(suites.version, version)),
      )
      .orderBy(desc(suites.version))
      .limit(1);
    return row?.snapshot;
  }

  async append(suite: EvaluationSuite): Promise<EvaluationSuite> {
    if (!this.db) {
      const history = this.versions.get(suite.id) ?? [];
      const snapshot = { ...suite, version: history.length + 1 };
      history.push(snapshot);
      this.versions.set(suite.id, history);
      return snapshot;
    }
    // Concurrent writers can race for the same version. Never overwrite a snapshot.
    for (let attempt = 0; attempt < 10; attempt++) {
      const version = ((await this.suite(suite.id))?.version ?? 0) + 1;
      const snapshot = { ...suite, version };
      const inserted = await this.db
        .insert(suites)
        .values({ id: suite.id, version, snapshot })
        .onConflictDoNothing()
        .returning({ version: suites.version });
      if (inserted.length) return snapshot;
    }
    throw new Error("Concurrent suite update limit reached");
  }

  async get(id: string): Promise<EvaluationRecord | undefined> {
    if (!this.db) return this.records.get(id);
    const [row] = await this.db
      .select({ run: runs.snapshot, results: runs.results })
      .from(runs)
      .where(eq(runs.id, id));
    return row;
  }

  async insert(run: EvaluationRun): Promise<void> {
    if (!this.db) {
      this.records.set(run.id, { run, results: [] });
      return;
    }
    const { id, suiteId, suiteVersion, createdAt, status } = run;
    await this.db
      .insert(runs)
      .values({ id, suiteId, suiteVersion, createdAt, status, snapshot: run });
  }

  async update(
    from: EvaluationRun["status"],
    run: EvaluationRun,
    results: EvaluationResult[] = [],
  ): Promise<boolean> {
    if (!this.db) {
      if (this.records.get(run.id)?.run.status !== from) return false;
      this.records.set(run.id, { run, results });
      return true;
    }
    const changed = await this.db
      .update(runs)
      .set({ status: run.status, snapshot: run, results })
      .where(and(eq(runs.id, run.id), eq(runs.status, from)))
      .returning({ id: runs.id });
    return changed.length === 1;
  }

  async list(query: ListEvaluationRunsQuery): Promise<EvaluationRun[]> {
    const { suiteId, status, limit = 50, cursor } = query;
    const before = cursor ? (await this.get(cursor))?.run : undefined;
    if (cursor && !before) return [];
    if (!this.db) {
      return [...this.records.values()]
        .map((r) => r.run)
        .filter(
          (r) =>
            (!suiteId || r.suiteId === suiteId) &&
            (!status || r.status === status) &&
            (!before ||
              r.createdAt < before.createdAt ||
              (r.createdAt === before.createdAt && r.id < before.id)),
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
        .slice(0, limit);
    }
    const rows = await this.db
      .select({ run: runs.snapshot })
      .from(runs)
      .where(
        and(
          suiteId ? eq(runs.suiteId, suiteId) : undefined,
          status ? eq(runs.status, status) : undefined,
          before
            ? or(
                lt(runs.createdAt, before.createdAt),
                and(eq(runs.createdAt, before.createdAt), lt(runs.id, before.id)),
              )
            : undefined,
        ),
      )
      .orderBy(desc(runs.createdAt), desc(runs.id))
      .limit(limit);
    return rows.map((row) => row.run);
  }
}
