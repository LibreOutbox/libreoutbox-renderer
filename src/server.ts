import type { Logger } from "pino";

import type { RendererConfig } from "./config/config.ts";
import { buildApp } from "./http/app.ts";
import { JobService } from "./http/job-service.ts";
import { APP_ROOT, packageVersion, WORKER_ENTRY } from "./paths.ts";
import type { ProcessFactory } from "./pool/worker-pool.ts";
import { WorkerPool } from "./pool/worker-pool.ts";
import type { RendererMetrics } from "./telemetry/metrics.ts";

const PROCESS_START_TIMEOUT_MS = 10_000;

export interface Server {
  readonly app: ReturnType<typeof buildApp>;
  readonly pool: WorkerPool;
  /** Stops taking traffic, lets running jobs finish, then stops render processes. */
  close(): Promise<void>;
}

/** Wires configuration, the render process pool and the HTTP app together (without listening). */
export async function createServer(
  config: RendererConfig,
  logger: Logger,
  metrics: RendererMetrics,
  factory?: ProcessFactory,
): Promise<Server> {
  const pool = new WorkerPool(
    {
      maxConcurrency: config.pool.maxConcurrency,
      warmProcesses: config.pool.warmProcesses,
      maxQueue: config.pool.maxQueue,
      queueTimeoutMs: config.pool.queueTimeoutMs,
      process: {
        entry: WORKER_ENTRY,
        readableRoot: APP_ROOT,
        memoryMb: config.pool.processMemoryMb,
        startTimeoutMs: PROCESS_START_TIMEOUT_MS,
      },
    },
    {
      spawnFailed: (error) => {
        logger.error(
          { "error.message": error instanceof Error ? error.message : "unknown" },
          "render process failed to start",
        );
      },
    },
    factory,
  );
  metrics.observePool(() => pool.snapshot());
  await pool.start();

  const jobs = new JobService({
    runner: pool,
    pool: config.pool,
    limits: config.limits,
    metrics,
    logger,
  });
  const app = buildApp({
    logger,
    jobs,
    token: config.token,
    maxBodyBytes: config.maxBodyBytes,
    limits: { maxBatchItems: config.maxBatchItems, engine: config.limits },
    isReady: () => pool.isReady(),
    version: config.versionEnabled ? packageVersion() : undefined,
  });

  return {
    app,
    pool,
    close: async () => {
      await app.close();
      pool.close();
    },
  };
}
