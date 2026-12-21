import type {
  CreateEvaluationSuiteRequest,
  EvaluationResult,
  IEvaluationApiClient,
  Run,
} from "@aegis/contracts";
import type { Result } from "@aegis/types";
import * as React from "react";

import { createEvaluationClient } from "../../../api/evaluationClient";
import { Button } from "../../../components/ui/Button";

const client = createEvaluationClient();

function unwrap<T>(result: Result<T, { error: { message: string } }>): T {
  if (!result.ok) throw new Error(result.error.error.message);
  return result.value;
}

export function EvaluationPanel({
  run,
  api = client,
}: {
  run: Run;
  api?: IEvaluationApiClient;
}): React.ReactElement {
  const [task, setTask] = React.useState("");
  const [pattern, setPattern] = React.useState("");
  const [tool, setTool] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [results, setResults] = React.useState<readonly EvaluationResult[]>([]);
  const [error, setError] = React.useState("");
  const mounted = React.useRef(false);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const isMounted = (): boolean => mounted.current;
  async function evaluate(): Promise<void> {
    setBusy(true);
    setError("");
    setResults([]);
    const target = { type: "existing_run" as const, runId: run.id };
    const scoped = { ...target, ...(task ? { taskId: task } : {}) };
    const cases: CreateEvaluationSuiteRequest["cases"][number][] = [
      { name: "Completion", target, evaluatorId: "run_lifecycle" },
    ];
    if (pattern.trim())
      cases.push({
        name: "Output",
        target: scoped,
        evaluatorId: "exact_match",
        expectedOutcome: { outputPattern: pattern.trim() },
      });
    if (tool.trim())
      cases.push({
        name: "Tool usage",
        target: scoped,
        evaluatorId: "tool_call",
        expectedOutcome: { requiredTools: [tool.trim()] },
      });
    try {
      const suite = unwrap(await api.createSuite({ name: "Console checks", cases }));
      if (!isMounted()) return;
      let evaluation = unwrap(
        await api.createEvaluationRun({
          suiteId: suite.id,
          suiteVersion: suite.version,
          triggeredBy: "console",
        }),
      );
      for (let i = 0; i < 60 && ["pending", "running"].includes(evaluation.status); i++) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        if (!isMounted()) return;
        evaluation = unwrap(await api.getEvaluationRun(evaluation.id));
      }
      if (evaluation.status !== "completed")
        throw new Error(
          evaluation.failureReason ?? "Evaluation is still pending. Check run " + evaluation.id,
        );
      const outcomes = unwrap(await api.getEvaluationResults(evaluation.id));
      if (isMounted()) setResults(outcomes);
    } catch (cause) {
      if (isMounted()) setError(cause instanceof Error ? cause.message : "Check failed.");
    } finally {
      if (isMounted()) setBusy(false);
    }
  }

  const field =
    "block w-full min-w-0 mt-1 rounded-md border border-border bg-surface-raised text-foreground px-2 py-2";
  return (
    <section
      aria-label="Run evaluation"
      className="rounded-lg border border-border bg-surface p-4 text-xs"
    >
      <h2 className="font-semibold text-foreground">Evaluate execution</h2>
      <p className="mt-1 text-foreground-muted">
        Check successful completion and optionally verify output or tool use. This won't rerun the
        agent.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void evaluate();
        }}
        onChange={() => {
          setResults([]);
          setError("");
        }}
      >
        <fieldset disabled={busy} className="mt-4 grid gap-3 sm:grid-cols-3 text-foreground-muted">
          <label>
            Check against
            <select
              className={field}
              value={task}
              onChange={(e) => {
                setTask(e.target.value);
              }}
            >
              <option value="">Run summary and all tools</option>
              {run.tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Output contains
            <input
              className={field}
              value={pattern}
              onChange={(e) => {
                setPattern(e.target.value);
              }}
              placeholder="Expected text"
              maxLength={500}
            />
          </label>
          <label>
            Required tool
            <input
              className={field}
              value={tool}
              onChange={(e) => {
                setTool(e.target.value);
              }}
              placeholder="Tool name"
              maxLength={100}
            />
          </label>
        </fieldset>
        <Button type="submit" className="mt-3" size="sm" disabled={busy}>
          {busy ? "Evaluating…" : "Run checks"}
        </Button>
      </form>
      {error && (
        <p role="alert" className="mt-3 text-danger">
          {error}
        </p>
      )}
      <div aria-live="polite">
        {results.map((result) => (
          <div key={result.id} className="mt-3 flex flex-wrap gap-2 border-t border-border pt-3">
            <strong
              className={result.outcome?.verdict === "pass" ? "text-emerald-400" : "text-amber-400"}
            >
              {result.outcome?.verdict.toUpperCase()}
            </strong>
            <span className="font-mono">{result.evaluatorId}</span>
            <span className="text-foreground-muted break-words">{result.outcome?.reason}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
