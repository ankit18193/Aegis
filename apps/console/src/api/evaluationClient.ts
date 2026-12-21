import {
  createEvaluationError,
  evaluationErrorResponseSchema,
  evaluationResultSchema,
  evaluationRunSchema,
  evaluationRunSummarySchema,
  evaluationSuiteSchema,
  type EvaluationErrorResponse,
  type IEvaluationApiClient,
} from "@aegis/contracts";
import { err, ok, type Result } from "@aegis/types";

import type { HttpRunApiClientConfig } from "./httpClient";

export function createEvaluationClient(config: HttpRunApiClientConfig = {}): IEvaluationApiClient {
  const base = (config.baseUrl ?? import.meta.env.VITE_API_URL ?? "http://localhost:3001").replace(
    /\/$/,
    "",
  );
  async function request<T>(
    path: string,
    schema: { parse: (data: unknown) => T },
    body?: object,
    query?: object,
  ): Promise<Result<T, EvaluationErrorResponse>> {
    try {
      const url = new URL(base + "/evaluations/" + path);
      for (const [key, value] of Object.entries(query ?? {}))
        if (value !== undefined) url.searchParams.set(key, String(value));
      const response = await (config.fetch ?? globalThis.fetch)(url.toString(), {
        method: body ? "POST" : "GET",
        headers: {
          Accept: "application/json",
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...config.getHeaders?.(),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const data: unknown = await response.json();
      if (response.ok) return ok(schema.parse(data));
      return err(evaluationErrorResponseSchema.parse(data));
    } catch {
      return err(
        createEvaluationError(
          "EVALUATOR_EXECUTION_FAILED",
          "Could not load the evaluation. Check the API connection.",
        ),
      );
    }
  }
  const path = (id: string): string => "runs/" + encodeURIComponent(id);
  return {
    createSuite: (body) => request("suites", evaluationSuiteSchema, body),
    getSuite: (id, version) =>
      request("suites/" + encodeURIComponent(id), evaluationSuiteSchema, undefined, { version }),
    createEvaluationRun: (body) => request("runs", evaluationRunSchema, body),
    listEvaluationRuns: (query) =>
      request("runs", evaluationRunSummarySchema.array(), undefined, query),
    getEvaluationRun: (id) => request(path(id), evaluationRunSchema),
    cancelEvaluationRun: (id) => request(path(id) + "/cancel", evaluationRunSchema, {}),
    getEvaluationResults: (id, query) =>
      request(path(id) + "/results", evaluationResultSchema.array(), undefined, query),
  };
}
