import { createServer } from "node:http";

import { context, metrics, propagation, SpanStatusCode, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from "@opentelemetry/sdk-metrics";
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from "@opentelemetry/sdk-trace";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createLogger, observe, startTelemetry, traceHeaders } from "./index.js";

describe("runtime telemetry", () => {
  afterEach(() => {
    context.disable();
    propagation.disable();
    trace.disable();
    metrics.disable();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("keeps export off without an endpoint", async () => {
    vi.stubEnv("OTEL_EXPORTER_OTLP_ENDPOINT", "");
    const stop = await startTelemetry("aegis-api");
    expect(await observe("task", {}, () => Promise.resolve(traceHeaders()))).toEqual({});
    await stop();
  });

  it("flushes both OTLP signals and preserves the result when a collector rejects them", async () => {
    const requests = new Set<string>();
    const server = createServer((request, response) => {
      requests.add(request.url ?? "");
      request.resume();
      response.writeHead(400).end();
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Expected an ephemeral port");
      vi.stubEnv("OTEL_EXPORTER_OTLP_ENDPOINT", "http://127.0.0.1:" + String(address.port));
      vi.stubEnv("OTEL_SDK_DISABLED", "false");
      const stop = await startTelemetry("aegis-worker");
      expect(await observe("task", {}, () => Promise.resolve(7))).toBe(7);
      await stop();
      expect(requests).toEqual(new Set(["/v1/traces", "/v1/metrics"]));
    } finally {
      server.close();
    }
  });

  it("links Kafka hops and structured logs, isolates unrelated consumers and limits metric labels", async () => {
    const exporter = new InMemorySpanExporter();
    const traces = new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter })] });
    const metricExporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
    const meters = new MeterProvider({
      readers: [new PeriodicExportingMetricReader({ exporter: metricExporter })],
    });
    context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
    propagation.setGlobalPropagator(new W3CTraceContextPropagator());
    trace.setGlobalTracerProvider(traces);
    metrics.setGlobalMeterProvider(meters);
    const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      await observe("run", { "run.id": "r1" }, async () => {
        const headers = await observe("kafka.assign", {}, () => Promise.resolve(traceHeaders()));
        await observe(
          "worker.execute",
          { "worker.id": "w1" },
          async () => {
            await Promise.resolve();
            createLogger().child({ service: "worker" }).info("executing");
            return false;
          },
          (value) => !value,
          Buffer.from(headers["traceparent"] ?? ""),
        );
        await observe("worker.execute", {}, () => Promise.resolve(), undefined, "invalid");
      });
      const failure = new Error("private input");
      await expect(observe("llm", {}, () => Promise.reject(failure))).rejects.toBe(failure);
      await traces.forceFlush();
      const [send, worker, unrelated, run, llm] = exporter.getFinishedSpans();
      expect(send?.parentSpanContext?.spanId).toBe(run?.spanContext().spanId);
      expect(worker?.parentSpanContext?.spanId).toBe(send?.spanContext().spanId);
      expect(worker?.spanContext().traceId).toBe(run?.spanContext().traceId);
      expect(worker?.status.code).toBe(SpanStatusCode.ERROR);
      expect(unrelated?.parentSpanContext).toBeUndefined();
      expect(llm?.status).toEqual({ code: SpanStatusCode.ERROR });
      expect(llm?.events).toHaveLength(0);
      expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
        level: "info",
        service: "worker",
        message: "executing",
        traceId: run?.spanContext().traceId,
        spanId: worker?.spanContext().spanId,
      });
      await meters.forceFlush();
      const points = metricExporter
        .getMetrics()
        .flatMap((resource) => resource.scopeMetrics.flatMap((group) => group.metrics));
      expect(points.map((metric) => metric.descriptor.name)).toEqual(
        expect.arrayContaining(["aegis.operations", "aegis.operation.duration"]),
      );
      for (const metric of points) {
        expect(metric.dataPoints.map((point) => point.attributes)).toContainEqual({
          operation: "worker.execute",
          outcome: "error",
        });
        for (const point of metric.dataPoints)
          expect(Object.keys(point.attributes).sort()).toEqual(["operation", "outcome"]);
      }
    } finally {
      await Promise.all([traces.shutdown(), meters.shutdown()]);
    }
  });
});
