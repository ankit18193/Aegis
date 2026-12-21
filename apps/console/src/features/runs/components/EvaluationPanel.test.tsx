import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";

import { createEvaluationClient } from "../../../api/evaluationClient";
import { SEED_RUNS } from "../../../mocks/seedRuns";

import { EvaluationPanel } from "./EvaluationPanel";

describe("Evaluation panel", () => {
  it("submits task-scoped checks and shows a failed verdict separately from execution status", async () => {
    const run = SEED_RUNS.find((r) => r.status === "completed");
    if (!run?.tasks[0]) throw new Error("Missing completed fixture");
    const createdAt = new Date().toISOString();
    const suite = { id: "suite-1", name: "Console checks", version: 2, createdAt, cases: [] };
    const evaluation = {
      id: "evaluation",
      suiteId: suite.id,
      suiteVersion: 2,
      createdAt,
      metrics: {
        totalCases: 2,
        passedCases: 1,
        failedCases: 1,
        errorCases: 0,
        skippedCases: 0,
        passRate: 0.5,
        meanScore: 0.5,
        errorRate: 0,
        skippedRate: 0,
        durationMs: 1,
      },
    };
    const result = {
      id: "res",
      evaluationRunId: evaluation.id,
      caseId: "case",
      suiteId: suite.id,
      suiteVersion: 2,
      evaluatorId: "exact_match",
      evaluatorVersion: "1.0.0",
      lifecycleStatus: "completed",
      outcome: {
        verdict: "fail",
        score: 0,
        reason: "Text not found",
        evidence: { inspectedRunId: run.id },
        evaluatedAt: createdAt,
        durationMs: 1,
      },
    };
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json(suite))
      .mockResolvedValueOnce(Response.json({ ...evaluation, status: "pending" }))
      .mockResolvedValueOnce(Response.json({ ...evaluation, status: "completed" }))
      .mockResolvedValueOnce(Response.json([result]));
    const user = userEvent.setup();
    render(<EvaluationPanel run={run} api={createEvaluationClient({ fetch })} />);
    await user.selectOptions(screen.getByLabelText("Check against"), run.tasks[0].id);
    await user.type(screen.getByLabelText("Output contains"), "apricot");
    await user.click(screen.getByRole("button", { name: "Run checks" }));
    expect(await screen.findByText("Text not found")).toBeInTheDocument();
    expect(screen.getByText("FAIL")).toBeInTheDocument();
    const body = fetch.mock.calls[0]?.[1]?.body;
    if (typeof body !== "string") throw new Error("Expected a JSON request");
    expect(JSON.parse(body)).toMatchObject({
      cases: [
        { evaluatorId: "run_lifecycle" },
        {
          target: { runId: run.id, taskId: run.tasks[0].id },
          expectedOutcome: { outputPattern: "apricot" },
        },
      ],
    });
    expect(fetch.mock.calls[3]?.[0]).toContain("/evaluations/runs/evaluation/results");
  });
});
