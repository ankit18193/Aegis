# Phase 14 — Evaluating executions

Use **Evaluate execution** on a finished run in the live console to check completion, expected text and tool use. Choose a task to check its output instead of the run summary. The completion check always covers the whole run. Mock mode has no backing execution service and hides this panel.

## Setup

Run `pnpm db:migrate` against the intended PostgreSQL database before starting the updated API. Migration `0005_evaluations` adds versioned suites and evaluation runs with embedded results. With the in-memory execution repository, evaluation history is also in memory and disappears on restart.

The [domain contracts](./evaluation-domain-contracts.md) define verdicts, metrics and lifecycle rules. Execution state and evaluation status are independent. A completed evaluation can have failed assertions or missing evidence. Inspect all four counters before interpreting the pass rate.

## Check an existing run

POST the following JSON to `/evaluations/suites`, replacing the example ID with a terminal execution ID.

```json
{
  "name": "Report checks",
  "cases": [
    {
      "name": "Successful completion",
      "target": { "type": "existing_run", "runId": "run-002" },
      "evaluatorId": "run_lifecycle"
    },
    {
      "name": "Summary mentions authentication",
      "target": { "type": "existing_run", "runId": "run-002" },
      "evaluatorId": "exact_match",
      "expectedOutcome": { "outputPattern": "authentication" }
    }
  ]
}
```

1. Save the returned `id` and `version`. Submitting another snapshot with the same suite ID appends a version. Each case pins an evaluator version. A suite accepts 1–100 cases with distinct IDs.
2. POST `{"suiteId":"<id>","suiteVersion":1}` to `/evaluations/runs`. Omitting the version selects the latest snapshot. The server returns HTTP 202 and a pending evaluation.
3. Poll `GET /evaluations/runs/:id` using the **evaluation** ID. Read `GET /evaluations/runs/:id/results` for verdicts, reasons, assertions and evidence IDs. Raw output capture is off.
4. Use `POST /evaluations/runs/:id/cancel` to stop an active evaluation. A conditional write prevents a late completion from replacing cancellation. Terminal evaluations return HTTP 409 on cancellation.

`GET /evaluations/suites/:id?version=1` reads a snapshot. `GET /evaluations/runs` filters by `suiteId` and `status`. Both list and results endpoints accept `limit` (1–100, default 50) and the previous page's last ID as `cursor`.

| Evaluator       | Configuration in `evaluatorConfig`                                                                                                                                                              |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `run_lifecycle` | `expectedStatus` defaults to completed. Optional duration bounds in milliseconds.                                                                                                               |
| `exact_match`   | `expectedPattern`, `matchMode` (contains or exact) and `caseSensitive`.                                                                                                                         |
| `json_schema`   | `schema` and optional `requiredKeys`. The runtime implements a subset of JSON Schema.                                                                                                           |
| `tool_call`     | `requiredTools`, `forbiddenTools` and `expectedArguments` check recorded invocations.                                                                                                           |
| `grounding`     | `facts` lists literal strings that must appear in both the answer and successful tool output. Optional `toolName` narrows the sources. This cannot verify semantic truth or detect paraphrases. |

Set `target.taskId` for task-specific evidence. Nonterminal or missing targets, unknown tasks and unavailable evidence produce case errors. The provider pages through up to 10,000 events per execution and refuses incomplete histories. HTTP configuration excludes arbitrary regular expressions to bound work on the server event loop.

## Run a scenario with bounded retries

POST to `/evaluations/scenarios`. This operation creates fresh executions and waits for their evaluations.

```json
{
  "goal": "Report plum",
  "revisedGoal": "Report apricot",
  "maxAttempts": 2,
  "criteria": [
    { "name": "Completed", "evaluatorId": "run_lifecycle" },
    {
      "name": "Expected output",
      "evaluatorId": "exact_match",
      "expectedOutcome": { "outputPattern": "apricot" }
    },
    {
      "name": "Tool evidence",
      "evaluatorId": "grounding",
      "evaluatorConfig": { "facts": ["apricot"], "toolName": "echo" }
    }
  ]
}
```

The built-in deterministic planner echoes the goal, so this example fails once and passes after the revised instruction. The default is one attempt, with a maximum of three. An explicit failure starts another attempt if budget remains. The planner receives the caller's revised instruction when supplied, otherwise it retries the original goal. Each attempt has a distinct execution ID and evaluation ID and a new suite version targeting that execution. Earlier executions remain unchanged. Errors, missing evidence, cancellation and timeouts stop retries. Each execution has a 30-second wait limit. Only use retries for actions that are safe to repeat.

## Operational boundaries and verification

The API schedules evaluation work in-process and logs identifiers and aggregate metrics. PostgreSQL commits the terminal snapshot and case results together. If the API process dies mid-evaluation, pending or running rows can remain. Cancel stale evaluations and resubmit the pinned suite. Automatic distributed recovery of evaluation jobs and model-based judging are outside this implementation.

Run `pnpm exec vitest run --config vitest.config.ts evaluations EvaluationPanel RunWorkspace`. Set `AEGIS_TEST_EVALUATION_DB` to a disposable PostgreSQL URL to exercise migrations and restart persistence. Use an isolated database for the full suite because existing repository tests reset execution tables.
