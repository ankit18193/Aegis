import { context, metrics, propagation, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-http";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { MeterProvider, PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { BatchSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";

/** Called once at process startup. An absent collector must never block workflow execution. */
export function startSdk(service: string): () => Promise<void> {
  const resource = resourceFromAttributes({ "service.name": service });
  const exporter = new OTLPTraceExporter({ timeoutMillis: 3000 });
  const metricExporter = new OTLPMetricExporter({ timeoutMillis: 3000 });
  const traces = new TracerProvider({
    resource,
    spanProcessors: [new BatchSpanProcessor({ exporter, exportTimeoutMillis: 4000 })],
  });
  const meters = new MeterProvider({
    resource,
    readers: [
      new PeriodicExportingMetricReader({
        exporter: metricExporter,
        exportIntervalMillis: 10000,
        exportTimeoutMillis: 4000,
      }),
    ],
  });
  const ownsContext = context.setGlobalContextManager(
    new AsyncLocalStorageContextManager().enable(),
  );
  const ownsPropagation = propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  const ownsTrace = trace.setGlobalTracerProvider(traces);
  const ownsMetrics = metrics.setGlobalMeterProvider(meters);
  let stopped = false;
  return async () => {
    if (stopped) return;
    stopped = true;
    await Promise.allSettled([traces.shutdown(), meters.shutdown()]);
    if (ownsMetrics) metrics.disable();
    if (ownsTrace) trace.disable();
    if (ownsPropagation) propagation.disable();
    if (ownsContext) context.disable();
  };
}
