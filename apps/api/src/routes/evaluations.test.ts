import { setTimeout as delay } from "node:timers/promises";

import {
  evaluationRunSchema,
  evaluationSuiteSchema,
  evaluationResultSchema,
  type EvaluationRun,
} from "@aegis/contracts";
import { eventId, runId } from "@aegis/types";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildApp } from "../app.js";
import { createDatabaseContext } from "../db/client.js";
import { runMigrations } from "../db/migrator.js";
import { InMemoryRunRepository } from "../repositories/inMemoryRunRepository.js";

const lifecycle = { name: "Completion", evaluatorId: "run_lifecycle" };
const target = { type: "existing_run", runId: "run-002" };
const matches = {
  name: "Output",
  evaluatorId: "exact_match",
  expectedOutcome: { outputPattern: "apricot" },
};
const tools = {
  name: "Tool",
  evaluatorId: "tool_call",
  expectedOutcome: { requiredTools: ["echo"] },
};
const grounding = {
  name: "Evidence",
  evaluatorId: "grounding",
  evaluatorConfig: { facts: ["apricot"], toolName: "echo" },
};
const suites = "/evaluations/suites";
const runs = "/evaluations/runs";
const scenarios = "/evaluations/scenarios";
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("Evaluation API", () => {
  let app: FastifyInstance;
  let repository: InMemoryRunRepository;
  beforeEach(async () => {
    repository = new InMemoryRunRepository(true);
    app = await buildApp({ runRepository: repository });
  });
  afterEach(async () => {
    await app.close();
  });

  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload });
  const get = (url: string) => app.inject({ method: "GET", url });
  async function complete(id: string): Promise<EvaluationRun> {
    for (let i = 0; i < 100; i++) {
      const run = evaluationRunSchema.parse((await get(runs + "/" + id)).json());
      if (run.status === "completed") return run;
      await delay(10);
    }
    throw new Error("Evaluation did not complete");
  }

  it("pins versions, isolates case errors and paginates without changing agent state", async () => {
    const original = (await get("/runs/run-002")).body;
    const body = {
      name: "QA",
      cases: [
        { ...lifecycle, target },
        { ...matches, target },
        { ...lifecycle, target: { ...target, runId: "run-001" } },
        { ...lifecycle, target: { ...target, taskId: "unknown" } },
      ],
    };
    const suite = evaluationSuiteSchema.parse((await post(suites, body)).json());
    expect(suite.cases[0]?.evaluatorConfig).toEqual({ evaluatorVersion: "1.0.0" });
    expect((await post(suites, { ...body, id: suite.id, name: "Changed" })).json()).toMatchObject({
      version: 2,
    });
    expect((await get(suites + "/" + suite.id + "?version=1")).json()).toEqual(suite);
    expect((await get(suites + "/" + suite.id)).json()).toMatchObject({ version: 2 });
    const submitted = await post(runs, { suiteId: suite.id, suiteVersion: 1 });
    expect(submitted.statusCode).toBe(202);
    const { id } = evaluationRunSchema.parse(submitted.json());
    expect((await complete(id)).metrics).toMatchObject({
      passedCases: 1,
      failedCases: 1,
      errorCases: 2,
      passRate: 0.5,
    });
    const url = runs + "/" + id + "/results";
    const results = evaluationResultSchema.array().parse((await get(url + "?limit=1")).json());
    expect(results).toHaveLength(1);
    expect((await get(url + "?cursor=" + String(results[0]?.id))).json()).toHaveLength(3);
    expect((await get(runs + "?status=completed&suiteId=" + suite.id)).json()).toMatchObject([
      { id, passedCases: 1 },
    ]);
    expect((await post(runs + "/" + id + "/cancel", {})).statusCode).toBe(409);
    expect((await get("/runs/run-002")).body).toBe(original);
  });

  it("cancels in-flight evaluation and rejects late completion", async () => {
    const wait = deferred();
    const started = deferred();
    vi.spyOn(repository, "findEvents").mockImplementationOnce(async () => {
      started.resolve();
      await wait.promise;
      return [];
    });
    const suite = evaluationSuiteSchema.parse(
      (await post(suites, { name: "Cancel", cases: [{ ...lifecycle, target }] })).json(),
    );
    const { id } = evaluationRunSchema.parse((await post(runs, { suiteId: suite.id })).json());
    await started.promise;
    try {
      expect((await post(runs + "/" + id + "/cancel", {})).json()).toMatchObject({
        status: "cancelled",
      });
    } finally {
      wait.resolve();
    }
    await delay(20);
    expect((await get(runs + "/" + id)).json()).toMatchObject({ status: "cancelled" });
    expect((await get(runs + "/" + id + "/results")).json()).toEqual([]);
  });

  it("includes tool evidence beyond the first page and reads it once per suite", async () => {
    const history = Array.from({ length: 201 }, (_, i) => ({
      id: eventId("event-" + String(i)),
      runId: runId(target.runId),
      type: "tool_invoked" as const,
      severity: "info" as const,
      timestamp: new Date(i).toISOString(),
      message: "Tool invoked",
      metadata: { actionName: i === 200 ? "echo" : "other" },
    }));
    const read = vi
      .spyOn(repository, "findEvents")
      .mockResolvedValueOnce(history.slice(0, 200))
      .mockResolvedValueOnce(history.slice(200));
    const suite = evaluationSuiteSchema.parse(
      (
        await post(suites, {
          name: "Paged evidence",
          cases: [
            { ...tools, target },
            { ...lifecycle, target },
          ],
        })
      ).json(),
    );
    const { id } = evaluationRunSchema.parse((await post(runs, { suiteId: suite.id })).json());
    expect((await complete(id)).metrics.passedCases).toBe(2);
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[1]?.[1]?.cursor).toBe("event-199");
  });

  it("rejects invalid input before dispatch", async () => {
    for (const cases of [
      [],
      [{ ...matches, target, evaluatorConfig: { matchMode: "regex" } }],
      [
        { ...lifecycle, target, id: "dup" },
        { ...lifecycle, target, id: "dup" },
      ],
      [{ ...lifecycle, target, evaluatorConfig: { evaluatorVersion: "9.9.9" } }],
    ]) {
      expect((await post(suites, { name: "Bad", cases })).statusCode).toBe(400);
    }
    expect(
      (await post(scenarios, { goal: "test", criteria: [matches], maxAttempts: 4 })).statusCode,
    ).toBe(400);
    expect((await post(runs, { suiteId: "unknown" })).statusCode).toBe(404);
    expect((await get(runs + "/missing")).statusCode).toBe(404);
    expect((await get(runs + "?limit=0")).statusCode).toBe(400);
  });

  it("executes a revised plan only on failure and stops at the first pass", async () => {
    const response = await post(scenarios, {
      goal: "Report plum",
      revisedGoal: "Report apricot",
      maxAttempts: 3,
      criteria: [lifecycle, tools, matches, grounding],
    });
    expect(response.statusCode).toBe(200);
    const data = response.json<{
      verdict: string;
      attempts: { runId: string; evaluation: EvaluationRun }[];
    }>();
    expect(data).toMatchObject({
      verdict: "pass",
      attempts: [
        { evaluation: { suiteVersion: 1, metrics: { failedCases: 2 } } },
        { evaluation: { suiteVersion: 2, metrics: { passedCases: 4 } } },
      ],
    });
    expect(data.attempts[0]?.runId).not.toEqual(data.attempts[1]?.runId);
    expect(response.body).not.toContain("rawOutputSnippet");
  });

  it("bounds retries and never retries missing evidence", async () => {
    const response = await post(scenarios, {
      goal: "Report plum",
      criteria: [matches],
      maxAttempts: 2,
    });
    expect(response.json()).toMatchObject({ verdict: "fail", attempts: [{}, {}] });
    const missing = await post(scenarios, {
      goal: "Report apricot",
      criteria: [{ ...grounding, evaluatorConfig: { facts: ["apricot"], toolName: "other" } }],
      maxAttempts: 3,
    });
    expect(missing.json()).toMatchObject({ verdict: "error", attempts: [{}] });
  });

  it.runIf(process.env["AEGIS_TEST_EVALUATION_DB"])(
    "persists evaluated executions across application restarts",
    async () => {
      const db = createDatabaseContext({
        url: process.env["AEGIS_TEST_EVALUATION_DB"],
        poolMin: 1,
        poolMax: 3,
      });
      await app.close();
      try {
        await runMigrations(db.db);
        app = await buildApp({ databaseContext: db });
        const response = await post(scenarios, {
          goal: "Report apricot",
          criteria: [matches, tools, grounding],
        });
        expect(response.json()).toMatchObject({ verdict: "pass" });
        const { attempts } = response.json<{ attempts: [{ evaluation: EvaluationRun }] }>();
        const { id, suiteId } = attempts[0].evaluation;
        await app.close();
        app = await buildApp({ databaseContext: db });
        expect((await get(suites + "/" + suiteId)).json()).toMatchObject({ version: 1 });
        expect((await get(runs + "/" + id + "/results")).json()).toHaveLength(3);
        expect((await get(runs + "?suiteId=" + suiteId)).json()).toMatchObject([
          { id, passedCases: 3 },
        ]);
      } finally {
        await app.close();
        await db.close();
      }
    },
  );
});
