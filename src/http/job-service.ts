import { SpanStatusCode, trace } from "@opentelemetry/api";
import type { Logger } from "pino";

import type { PoolConfig } from "../config/config.ts";
import { JobTimeoutError, ProcessCrashError } from "../pool/render-process.ts";
import { PoolBusyError, PoolClosedError } from "../pool/worker-pool.ts";
import { RequestErrorCode } from "../shared/error-codes.ts";
import type {
  EngineLimits,
  Job,
  JobResult,
  Partials,
  RenderItem,
  RenderResult,
  TemplateParts,
  ValidateResult,
} from "../shared/protocol.ts";
import { SERVICE_NAME } from "../telemetry/logger.ts";
import type { RendererMetrics } from "../telemetry/metrics.ts";
import { ApiError } from "./api-error.ts";

/** What the HTTP layer needs from the pool. */
export interface JobRunner {
  run(job: Job, timeoutMs: number): Promise<JobResult>;
}

export interface JobServiceDependencies {
  readonly runner: JobRunner;
  readonly pool: PoolConfig;
  readonly limits: EngineLimits;
  readonly metrics: RendererMetrics;
  readonly logger: Logger;
}

const tracer = trace.getTracer(SERVICE_NAME);

/**
 * Sends validate and render jobs to render processes and maps pool and process failures to public
 * errors. Logs and metrics carry codes, counts and durations only.
 */
export class JobService {
  private readonly deps: JobServiceDependencies;

  constructor(deps: JobServiceDependencies) {
    this.deps = deps;
  }

  async validate(template: TemplateParts, partials: Partials): Promise<ValidateResult> {
    const job: Job = { kind: "validate", template, partials, limits: this.deps.limits };
    const result = await this.execute(job, this.deps.pool.validateTimeoutMs);
    if (result.kind !== "validate") {
      throw unexpectedResult();
    }
    return result;
  }

  async render(
    template: TemplateParts,
    partials: Partials,
    items: readonly RenderItem[],
  ): Promise<RenderResult & { ok: true }> {
    const job: Job = { kind: "render", template, partials, items, limits: this.deps.limits };
    this.deps.metrics.batchSize(items.length);
    const result = await this.execute(job, this.deps.pool.batchTimeoutMs);
    if (result.kind !== "render") {
      throw unexpectedResult();
    }
    if (!result.ok) {
      throw new ApiError(422, RequestErrorCode.TEMPLATE_INVALID, "The template is invalid.", {
        templateErrors: result.errors,
      });
    }

    this.recordItems(result);
    return result;
  }

  private async execute(job: Job, timeoutMs: number): Promise<JobResult> {
    return tracer.startActiveSpan(`renderer.${job.kind}`, async (span) => {
      const started = performance.now();
      span.setAttribute("renderer.job.kind", job.kind);
      if (job.kind === "render") {
        span.setAttribute("renderer.batch.size", job.items.length);
      }

      try {
        const result = await this.deps.runner.run(job, timeoutMs);
        this.complete(job, "ok", started);
        return result;
      } catch (error) {
        const apiError = this.toApiError(job, error);
        this.complete(job, apiError.code, started);
        span.setStatus({ code: SpanStatusCode.ERROR, message: apiError.code });
        throw apiError;
      } finally {
        span.end();
      }
    });
  }

  private complete(job: Job, outcome: string, started: number): void {
    const seconds = (performance.now() - started) / 1000;
    this.deps.metrics.jobCompleted(job.kind, outcome, seconds);
    this.deps.logger.debug(
      { "job.kind": job.kind, "job.outcome": outcome, "event.duration": Math.round(seconds * 1e9) },
      "job finished",
    );
  }

  private recordItems(result: RenderResult & { ok: true }): void {
    const errors = new Map<string, number>();
    const warnings = new Map<string, number>();
    for (const item of result.items) {
      if (item.status === "ERROR") {
        errors.set(item.error.code, (errors.get(item.error.code) ?? 0) + 1);
        continue;
      }
      for (const warning of item.warnings) {
        warnings.set(warning, (warnings.get(warning) ?? 0) + 1);
      }
    }
    this.deps.metrics.itemErrors(errors);
    this.deps.metrics.itemWarnings(warnings);
  }

  private toApiError(job: Job, error: unknown): ApiError {
    if (error instanceof ApiError) {
      return error;
    }
    if (error instanceof PoolBusyError) {
      this.deps.metrics.rejected("busy");
      return new ApiError(503, RequestErrorCode.RENDERER_BUSY, error.message, {
        retryAfterSeconds: 1,
      });
    }
    if (error instanceof PoolClosedError) {
      this.deps.metrics.rejected("closed");
      return new ApiError(503, RequestErrorCode.RENDERER_UNAVAILABLE, error.message, {
        retryAfterSeconds: 1,
      });
    }
    if (error instanceof JobTimeoutError) {
      this.deps.metrics.timeout(job.kind);
      this.deps.logger.warn({ "job.kind": job.kind }, "render process killed after timeout");
      return new ApiError(
        422,
        RequestErrorCode.BATCH_TIMEOUT,
        "The job exceeded its time limit. Split the batch to isolate slow items.",
      );
    }
    if (error instanceof ProcessCrashError) {
      this.deps.metrics.processCrashed(job.kind);
      this.deps.logger.warn(
        { "job.kind": job.kind, "error.message": error.message },
        "render process exited without a result",
      );
      return new ApiError(
        422,
        RequestErrorCode.BATCH_RESOURCE_LIMIT,
        "The job exceeded its memory limit or crashed. Split the batch to isolate large items.",
      );
    }

    this.deps.logger.error({ "job.kind": job.kind }, "render job failed unexpectedly");
    return new ApiError(500, RequestErrorCode.INTERNAL_ERROR, "Rendering failed unexpectedly.");
  }
}

function unexpectedResult(): ApiError {
  return new ApiError(500, RequestErrorCode.INTERNAL_ERROR, "Unexpected render process result.");
}
