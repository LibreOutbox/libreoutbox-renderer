import { Writable } from "node:stream";

import { context, trace, TraceFlags } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { describe, expect, it } from "vitest";

import { createLogger } from "./logger.ts";
import { createMetrics } from "./metrics.ts";
import { isTelemetryEnabled } from "./otel-settings.ts";

function capture(): { stream: Writable; lines: () => Record<string, unknown>[] } {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      chunks.push(chunk.toString());
      callback();
    },
  });
  return {
    stream,
    lines: () =>
      chunks
        .join("")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

describe("isTelemetryEnabled", () => {
  it.each([
    [{}, false],
    [{ OTEL_EXPORTER_OTLP_ENDPOINT: "http://otel:4318" }, true],
    [{ OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "http://otel:4318/v1/traces" }, true],
    [{ OTEL_EXPORTER_OTLP_ENDPOINT: "  " }, false],
    [{ OTEL_EXPORTER_OTLP_ENDPOINT: "http://otel:4318", OTEL_SDK_DISABLED: "TRUE" }, false],
  ])("given %j when checked then enabled is %s", (env, expected) => {
    // WHEN
    const enabled = isTelemetryEnabled(env);

    // THEN
    expect(enabled).toBe(expected);
  });
});

describe("createLogger", () => {
  it("given a log call when written then it is ECS JSON with service fields", () => {
    // GIVEN
    const output = capture();
    const logger = createLogger(
      { level: "info", version: "1.2.3", environment: "test" },
      output.stream,
    );

    // WHEN
    logger.info({ "job.kind": "render" }, "job finished");

    // THEN
    expect(output.lines()[0]).toMatchObject({
      "log.level": "info",
      message: "job finished",
      "ecs.version": expect.any(String) as unknown,
      "service.name": "libreoutbox-renderer",
      "service.version": "1.2.3",
      "service.environment": "test",
      "job.kind": "render",
    });
  });

  it("given an active span when logging then trace and span ids are included", () => {
    // GIVEN
    const output = capture();
    const logger = createLogger({ level: "info", version: "1" }, output.stream);
    context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
    const span = trace.wrapSpanContext({
      traceId: "0af7651916cd43dd8448eb211c80319c",
      spanId: "b7ad6b7169203331",
      traceFlags: TraceFlags.SAMPLED,
    });

    // WHEN
    context.with(trace.setSpan(context.active(), span), () => {
      logger.info("inside");
    });

    // THEN
    context.disable();
    expect(output.lines()[0]).toMatchObject({
      "trace.id": "0af7651916cd43dd8448eb211c80319c",
      "span.id": "b7ad6b7169203331",
    });
  });
});

describe("createMetrics", () => {
  it("given no SDK when instruments are used then they are no-ops", () => {
    // GIVEN
    const metrics = createMetrics();

    // WHEN
    const use = () => {
      metrics.jobCompleted("render", "ok", 0.1);
      metrics.batchSize(10);
      metrics.itemErrors(new Map([["RENDER_FAILED", 2]]));
      metrics.itemWarnings(new Map([["UNSAFE_URL_REMOVED", 1]]));
      metrics.timeout("render");
      metrics.processCrashed("render");
      metrics.rejected("busy");
      metrics.observePool(() => ({ busy: 1, idle: 1, starting: 0, queued: 0 }));
    };

    // THEN
    expect(use).not.toThrow();
  });
});
