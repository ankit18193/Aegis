# Phase 15 — Tool security and operator review

## Default behavior

Aegis authorizes the actual registered implementation of `echo`, `calculate` and `noop`. Registration by itself grants no access to extensions, including tools discovered over MCP. The API can require operator review for an exact tool name. An explicit denial takes priority. Worker processes support only the three local actions and cannot approve external tools.

A blocked action fails the task. The planner cannot convert that denial into a successful completion on the next turn. Ordinary tool errors still follow the existing execution rules. Evaluation of past runs never grants permission to invoke tools. Each new scenario attempt goes through policy again.

## Deployment

Apply `pnpm db:migrate` before starting the updated API. Migration `0006_task_input` adds a nullable JSONB column so direct tool requests survive PostgreSQL rehydration. Old records have no recoverable input. New inputs are part of run history, so keep credentials in server-side configuration. Do not send secrets as goals, task arguments, case definitions or approval comments.

The default configuration needs no operator token and exposes no approval endpoints. To enable review, configure the API process with both settings below.

| Variable               | Value                                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `AEGIS_TOOL_POLICY`    | JSON such as `{"requireApproval":["mcp_reports_publish"],"deny":["mcp_reports_delete"],"timeoutMs":60000}`               |
| `AEGIS_APPROVAL_TOKEN` | A dedicated random secret of 32–256 printable non-space ASCII characters, supplied through the operator's secret manager |

Do not place the token in a browser bundle, a query string, source control or MCP server environments. Serve the operator endpoints only on a trusted network over TLS. Anyone holding the token can inspect pending arguments and decide any pending request on that process. Rotate it by replacing the secret and restarting the process. Missing approval credentials cause review-required calls to fail closed. Invalid configuration prevents startup.

Set the same `AEGIS_TOOL_POLICY` on API and worker deployments. Workers reject both denied and review-required tools. Keep the approval token on the API only.

## Operator workflow

Send the `Authorization` header with the value `Bearer <operator-token>` on both requests.

1. Read `GET /security/approvals`. Each pending item includes an ID, execution ID, task ID, canonical tool name, validated input snapshot and expiry time. Treat argument text as untrusted data. Verify the action, target, permissions and side effects independently.
2. POST `{"decision":"approve"}` or `{"decision":"reject"}` to `/security/approvals/:id`. HTTP 204 acknowledges the decision. A decision releases at most one waiting invocation. It does not confirm that execution succeeded. Read the run and event timeline for the outcome.
3. Missing or incorrect credentials return HTTP 401. An expired, cancelled, already decided or unknown ID returns HTTP 404. Do not retry an external side effect just because a network response was lost.

The queue holds at most 100 requests per API process. Timeouts range from one second to five minutes and default to one minute. Cancellation, expiry, queue exhaustion and shutdown withhold authorization. A pending review belongs to the process executing the task. Route operator traffic to that instance. There is no cross-replica approval store or restart recovery. Cancellation cannot undo an already dispatched external operation.

## Boundaries

- Run and task identity come from the workflow. The executor snapshots validated arguments before waiting. Trusted workflow executors and the planner retain declared dependency outputs. The tool adapter removes the reserved `_dependencyOutputs` field before passing arguments to the registry.
- Deterministic checks inspect nested values for common instruction overrides, credential-like text and sensitive keys. Oversized, deeply nested or invalid content is rejected. These checks are heuristic and can miss obfuscated text or block legitimate examples. Authorization stays independent of the text checks.
- The built-in policy checks observations before returning them to the planner. Blocked output and external error details are withheld. Policy logs record the decision, tool name and execution identifiers. Successful arguments and outputs can still appear in execution history.
- MCP transport isolation and the policy boundary do not sandbox third-party code at the OS level. Only configure trusted servers. The operator bearer token protects approval routes only. Restrict ordinary API access separately. Custom in-process executors and explicit alternative policies are trusted application code.

## Verification

Run `pnpm exec vitest run --config vitest.config.ts securityPolicy taskExecutor tools mcp`. Set `AEGIS_TEST_EVALUATION_DB` to an isolated PostgreSQL test URL to include the persisted task-input check. Use a disposable database for the full regression suite because the existing integration tests reset execution tables.
