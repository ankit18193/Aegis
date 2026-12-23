// Run after building @aegis/logger and starting the local observability profile.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";

import { observe, startTelemetry, traceHeaders } from "../packages/logger/dist/index.js";

const grafana = "http://127.0.0.1:3001/api";
const proxy = "/datasources/proxy/uid/";
async function get(path) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(grafana + path, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(path + " returned " + response.status);
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}
async function eventually(check) {
  const deadline = Date.now() + 90000;
  for (;;) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await sleep(2000);
    }
  }
}

console.log("Checking Grafana provisioning");
const { dashboard } = await eventually(() => get("/dashboards/uid/aegis-execution"));
assert.equal(dashboard.panels.length, 4);
// Keep synthetic data and credentials local even if the shell has an OTLP configuration.
for (const key of Object.keys(process.env)) {
  if (key.startsWith("OTEL_")) delete process.env[key];
}
process.env.OTEL_EXPORTER_OTLP_ENDPOINT = "http://127.0.0.1:4318";
const stop = await startTelemetry("aegis-api");
let traceId;
try {
  const emit = () =>
    observe("run", { "run.id": "smoke" }, async () => {
      traceId = traceHeaders().traceparent?.split("-")[1];
      await observe(
        "task.retry",
        { "task.attempt": 2 },
        () => Promise.resolve(false),
        (value) => !value,
      );
    });
  console.log("Sending two OTLP samples");
  await emit();
  // The rate panels need at least two distinct metric exports.
  await sleep(11500);
  await emit();
} finally {
  await stop();
}
assert.match(traceId ?? "", /^[a-f0-9]{32}$/);
console.log("Checking Tempo for trace", traceId);
await eventually(async () => {
  const trace = await get(proxy + "tempo/api/traces/" + traceId);
  assert.ok(JSON.stringify(trace).includes("aegis.task.retry"), "Missing retry span");
});
console.log("Found nested spans in Tempo", traceId);
for (const panel of dashboard.panels) {
  const query = encodeURIComponent(panel.targets[0].expr);
  await eventually(async () => {
    const result = await get(proxy + "prometheus/api/v1/query?query=" + query);
    assert.ok(
      result.data.result.some((series) => Number.isFinite(Number(series.value[1]))),
      "No numeric data for " + panel.title,
    );
  });
  console.log("Verified", panel.title);
}
