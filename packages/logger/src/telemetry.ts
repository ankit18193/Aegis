import {
  context,
  isSpanContextValid,
  metrics,
  propagation,
  ROOT_CONTEXT,
  SpanKind,
  SpanStatusCode,
  trace,
} from "@opentelemetry/api";

type Operation =
  | "run"
  | "task"
  | "planner"
  | "llm"
  | "tool"
  | "mcp"
  | "evaluation"
  | "evaluation.evidence"
  | "kafka.assign"
  | "kafka.outbox"
  | "worker.execute"
  | "kafka.result"
  | "result.apply"
  | "task.retry";
type Attributes = Partial<
  Record<
    | "run.id"
    | "task.id"
    | "worker.id"
    | "tool.name"
    | "model.provider"
    | "model.attempt"
    | "evaluation.id"
    | "task.attempt",
    string | number
  >
>;
const scope = "aegis";
const kinds: Partial<Record<Operation, SpanKind>> = {
  "kafka.assign": SpanKind.PRODUCER,
  "kafka.outbox": SpanKind.PRODUCER,
  "kafka.result": SpanKind.PRODUCER,
  "worker.execute": SpanKind.CONSUMER,
  "result.apply": SpanKind.CONSUMER,
  llm: SpanKind.CLIENT,
  mcp: SpanKind.CLIENT,
};

export function traceFields(): Record<string, string> {
  const active = trace.getActiveSpan()?.spanContext();
  return active && isSpanContextValid(active)
    ? { traceId: active.traceId, spanId: active.spanId }
    : {};
}

export function traceHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  propagation.inject(context.active(), headers);
  return headers;
}

/** Keep only the W3C parent. Kafka payloads, baggage and arbitrary headers stay outside telemetry. */
export function observe<T>(
  operation: Operation,
  attributes: Attributes,
  work: () => Promise<T>,
  failed?: (result: T) => boolean,
  parent?: string | Buffer | (string | Buffer)[],
): Promise<T> {
  const carrier = Array.isArray(parent) ? undefined : parent?.toString();
  const kind = kinds[operation] ?? SpanKind.INTERNAL;
  const ctx =
    kind === SpanKind.CONSUMER
      ? propagation.extract(ROOT_CONTEXT, carrier ? { traceparent: carrier } : {})
      : context.active();
  return trace
    .getTracer(scope)
    .startActiveSpan("aegis." + operation, { kind, attributes }, ctx, async (span) => {
      const started = performance.now();
      let outcome = "error";
      try {
        const result = await work();
        if (!failed?.(result)) outcome = "ok";
        return result;
      } finally {
        if (outcome === "error") span.setStatus({ code: SpanStatusCode.ERROR });
        span.end();
        // Never label metrics with identifiers, provider names, or exception details.
        const meter = metrics.getMeter(scope);
        const labels = { operation, outcome };
        meter.createCounter("aegis.operations").add(1, labels);
        meter
          .createHistogram("aegis.operation.duration", {
            unit: "s",
            advice: {
              explicitBucketBoundaries: [
                0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60, 120,
              ],
            },
          })
          .record((performance.now() - started) / 1000, labels);
      }
    });
}

export async function startTelemetry(
  service: "aegis-api" | "aegis-worker",
): Promise<() => Promise<void>> {
  const disabled = (): Promise<void> => Promise.resolve();
  if (!process.env["OTEL_EXPORTER_OTLP_ENDPOINT"] || process.env["OTEL_SDK_DISABLED"] === "true")
    return disabled;
  try {
    const { startSdk } = await import("./sdk.js");
    return startSdk(service);
  } catch {
    console.warn("OpenTelemetry startup failed. Continuing without export.");
    return disabled;
  }
}
