import type { Attributes } from "@opentelemetry/api";
import { metrics } from "@opentelemetry/api";

import { SERVICE_NAME } from "./logger.ts";

/** Point-in-time pool numbers, read by observable gauges. */
export interface PoolSnapshot {
  readonly busy: number;
  readonly idle: number;
  readonly starting: number;
  readonly queued: number;
}

export interface RendererMetrics {
  jobCompleted(kind: string, outcome: string, durationSeconds: number): void;
  batchSize(items: number): void;
  itemErrors(counts: ReadonlyMap<string, number>): void;
  itemWarnings(counts: ReadonlyMap<string, number>): void;
  timeout(kind: string): void;
  processCrashed(kind: string): void;
  rejected(reason: string): void;
  observePool(snapshot: () => PoolSnapshot): void;
}

/**
 * OpenTelemetry instruments. They are no-ops unless the SDK was started (see `register.ts`), so the
 * hot path pays nearly nothing when observability is off.
 */
export function createMetrics(): RendererMetrics {
  const meter = metrics.getMeter(SERVICE_NAME);
  const duration = meter.createHistogram("renderer.job.duration", {
    description: "Wall-clock time of a validate or render job, including queueing",
    unit: "s",
  });
  const batchSize = meter.createHistogram("renderer.batch.size", {
    description: "Items per render batch",
    unit: "{item}",
    advice: { explicitBucketBoundaries: [1, 10, 50, 100, 250, 500, 1000, 2500, 5000] },
  });
  const itemErrors = meter.createCounter("renderer.item.errors", {
    description: "Items that failed to render, by error code",
    unit: "{item}",
  });
  const itemWarnings = meter.createCounter("renderer.item.warnings", {
    description:
      "Rendered items with a warning, by warning code (unsafe URLs or active content removed)",
    unit: "{item}",
  });
  const timeouts = meter.createCounter("renderer.job.timeouts", {
    description: "Jobs whose render process was killed after the timeout",
  });
  const crashes = meter.createCounter("renderer.process.crashes", {
    description: "Render processes that exited without a result (memory limit or crash)",
  });
  const rejected = meter.createCounter("renderer.job.rejected", {
    description: "Jobs rejected before running (busy, shutting down)",
  });
  const pool = meter.createObservableGauge("renderer.pool.processes", {
    description: "Render processes by state, and queued jobs",
  });

  return {
    jobCompleted(kind, outcome, seconds) {
      duration.record(seconds, { "job.kind": kind, "job.outcome": outcome });
    },
    batchSize(items) {
      batchSize.record(items);
    },
    itemErrors(counts) {
      for (const [code, count] of counts) {
        itemErrors.add(count, { "error.code": code });
      }
    },
    itemWarnings(counts) {
      for (const [code, count] of counts) {
        itemWarnings.add(count, { "warning.code": code });
      }
    },
    timeout(kind) {
      timeouts.add(1, { "job.kind": kind });
    },
    processCrashed(kind) {
      crashes.add(1, { "job.kind": kind });
    },
    rejected(reason) {
      rejected.add(1, { reason });
    },
    observePool(snapshot) {
      pool.addCallback((result) => {
        const current = snapshot();
        const observe = (value: number, attributes: Attributes) => {
          result.observe(value, attributes);
        };
        observe(current.busy, { state: "busy" });
        observe(current.idle, { state: "idle" });
        observe(current.starting, { state: "starting" });
        observe(current.queued, { state: "queued" });
      });
    },
  };
}
