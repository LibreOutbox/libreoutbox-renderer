/**
 * OpenTelemetry bootstrap, preloaded with `node --import ./dist/telemetry/register.js` so the
 * instrumentations patch `http` and `pino` before the server loads them. Exporters, protocol,
 * headers, sampling and resource attributes come from the standard `OTEL_*` variables, so any
 * OTLP-compatible backend works. W3C `traceparent` from the backend continues the backend's trace.
 *
 * Only the HTTP server process loads this file; render processes get an empty environment and never
 * export anything.
 */
import { HttpInstrumentation } from "@opentelemetry/instrumentation-http";
import { PinoInstrumentation } from "@opentelemetry/instrumentation-pino";
import { NodeSDK } from "@opentelemetry/sdk-node";

import { SERVICE_NAME } from "./logger.ts";
import { isTelemetryEnabled } from "./otel-settings.ts";

if (isTelemetryEnabled(process.env)) {
  const sdk = new NodeSDK({
    serviceName: process.env.OTEL_SERVICE_NAME ?? SERVICE_NAME,
    instrumentations: [
      new HttpInstrumentation({
        ignoreIncomingRequestHook: (request) => request.url?.startsWith("/health") ?? false,
      }),
      // Trace ids are added to log records in ECS form by the logger; the instrumentation only
      // forwards log records to the OpenTelemetry logs pipeline.
      new PinoInstrumentation({ disableLogCorrelation: true }),
    ],
  });
  sdk.start();

  const shutdown = () => {
    sdk.shutdown().catch(() => undefined);
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}
