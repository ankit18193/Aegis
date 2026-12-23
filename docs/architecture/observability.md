# Phase 16 — Observability

## Follow a run

The API and worker emit one JSON object per console log line. Within an active span, `traceId` and `spanId` identify the operation. Existing child logger fields such as service and worker ID remain available. Log collection is separate from OTLP export. Forward stdout and stderr through your normal log pipeline.

Start the optional local [Grafana stack](https://github.com/grafana/docker-otel-lgtm) and check it with synthetic data from the built logger.

```sh
docker compose --profile observability up -d --wait observability
pnpm --filter @aegis/logger build
node observability/smoke.mjs
```

Open [Aegis execution](http://127.0.0.1:3001/d/aegis-execution) in Grafana. The local profile binds the dashboard and OTLP HTTP receiver to loopback only. The smoke check sends two synthetic runs with intentional retry failures and checks Tempo and all four Prometheus panels. It only changes the test process environment.

Set `OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318` in each API and worker process environment before starting them. Use the base URL without a signal path. The service names are `aegis-api` and `aegis-worker`. Unset the endpoint or set `OTEL_SDK_DISABLED=true` and restart to disable SDK startup. Stop the local service with `docker compose stop observability`.

## Investigate execution

1. In Grafana Explore, select Tempo. Search by trace ID from a JSON log or use TraceQL such as `{ span.run.id = "run-123" }`.
2. Expand `aegis.run` and inspect each `aegis.task`. A planner span includes its model call when using the model planner. A tool span includes its MCP call when the adapter invokes a remote tool. Use `model.provider` and `tool.name` to identify slow operations. Parent durations include their children.
3. For remote work, follow `aegis.kafka.assign` or `aegis.kafka.outbox` to `aegis.worker.execute`, then `aegis.kafka.result` and `aegis.result.apply`. Inspect `worker.id`, `task.id` and `task.attempt`. A successfully published failed execution has an error on the worker span and a successful send span.
4. Inspect `aegis.task.retry` for the outcome of a reassignment transaction. The dashboard counts successful and rejected attempts separately. Use persisted events for exact historical counts.
5. Evaluation suites run asynchronously. Look for `aegis.evaluation` by `evaluation.id` and its evidence lookup by `run.id`.

Only active execution crosses Kafka via a W3C trace parent header. No envelope or database schema changes are required. The outbox publishes batches independently of the original transaction. A later recovery sweep or evaluation can start a new trace. Use the execution ID to find related traces across these boundaries. Missing or malformed incoming parents start independent traces.

## Metrics and failure handling

The SDK exports the counter `aegis.operations` and histogram `aegis.operation.duration` in seconds. The dashboard uses Prometheus names with standard unit and counter suffixes. Metric dimensions are limited to operation and outcome. IDs, model names and tool names stay out of metric labels. Instrumentation omits prompts, inputs, outputs, error text and exception stacks from spans. Existing application log messages still need normal access controls.

Metrics export every ten seconds. Rate panels need two samples, and an idle operation can have no data. The five-minute increase is an estimate. Errors can appear at several levels of a single run. Use the trace to identify the first failing operation.

The SDK sends spans in batches and flushes on graceful shutdown. A missing collector can cause telemetry loss. It does not change task results, Kafka acknowledgements, or retry decisions. The local container is intended for development. Use a protected collector and retention policy for production.
