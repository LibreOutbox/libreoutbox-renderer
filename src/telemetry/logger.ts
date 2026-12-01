import { ecsFormat } from "@elastic/ecs-pino-format";
import { trace } from "@opentelemetry/api";
import { createRequire } from "node:module";

import type { DestinationStream, Logger } from "pino";
import type * as Pino from "pino";

// pino is loaded through `require` so the OpenTelemetry pino instrumentation (which patches CommonJS
// loading) can forward log records without an ESM loader hook.
const { pino } = createRequire(import.meta.url)("pino") as typeof Pino;

export const SERVICE_NAME = "libreoutbox-renderer";

export interface LoggerSettings {
  readonly level: string;
  readonly version: string;
  readonly environment?: string | undefined;
}

/**
 * ECS-formatted JSON logs with `trace.id` and `span.id` of the active OpenTelemetry span, so logs and
 * traces correlate in any ECS-aware or OpenTelemetry backend. Without a registered OpenTelemetry SDK the
 * span lookup is a no-op. Log calls must carry codes, counts, sizes and durations only: never template
 * source, partials, render data, output or tokens.
 */
export function createLogger(settings: LoggerSettings, destination?: DestinationStream): Logger {
  const ecs = ecsFormat({
    apmIntegration: false,
    convertErr: true,
    serviceName: SERVICE_NAME,
    serviceVersion: settings.version,
    ...(settings.environment === undefined ? {} : { serviceEnvironment: settings.environment }),
  });

  const options = {
    ...ecs,
    level: settings.level,
    redact: { paths: ["req.headers.authorization", "headers.authorization"], remove: true },
    mixin: traceFields,
  };
  return destination ? pino(options, destination) : pino(options);
}

function traceFields(): Record<string, string> {
  const context = trace.getActiveSpan()?.spanContext();
  if (!context || !trace.isSpanContextValid(context)) {
    return {};
  }
  return { "trace.id": context.traceId, "span.id": context.spanId };
}
