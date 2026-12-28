import { availableParallelism } from "node:os";

import { z } from "zod";

import type { EngineLimits } from "../shared/protocol.ts";

const KIB = 1024;
const MIB = 1024 * KIB;

const integer = (min: number, max: number, fallback: number) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

function schema(cpus: number) {
  return z
    .object({
      LIBREOUTBOX_RENDERER_HOST: z.string().min(1).default("0.0.0.0"),
      LIBREOUTBOX_RENDERER_PORT: integer(1, 65_535, 8090),
      LIBREOUTBOX_RENDERER_TOKEN: z
        .string()
        .min(32, "must be at least 32 characters")
        .max(512)
        .optional(),
      LIBREOUTBOX_RENDERER_LOG_LEVEL: z
        .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
        .default("info"),
      LIBREOUTBOX_RENDERER_ENVIRONMENT: z.string().max(64).optional(),
      LIBREOUTBOX_RENDERER_VERSION_ENABLED: z.enum(["true", "false"]).default("true"),

      LIBREOUTBOX_RENDERER_MAX_CONCURRENCY: integer(1, 256, cpus),
      LIBREOUTBOX_RENDERER_WARM_PROCESSES: integer(0, 256, cpus),
      LIBREOUTBOX_RENDERER_MAX_QUEUE: integer(0, 10_000, cpus * 4),
      LIBREOUTBOX_RENDERER_QUEUE_TIMEOUT_MS: integer(1, 60_000, 2_000),
      LIBREOUTBOX_RENDERER_BATCH_TIMEOUT_MS: integer(100, 300_000, 10_000),
      LIBREOUTBOX_RENDERER_VALIDATE_TIMEOUT_MS: integer(100, 60_000, 5_000),
      LIBREOUTBOX_RENDERER_PROCESS_MEMORY_MB: integer(32, 8_192, 256),

      LIBREOUTBOX_RENDERER_MAX_BODY_BYTES: integer(KIB, 256 * MIB, 16 * MIB),
      LIBREOUTBOX_RENDERER_MAX_BATCH_ITEMS: integer(1, 10_000, 1_000),
      LIBREOUTBOX_RENDERER_MAX_TEMPLATE_CHARS: integer(KIB, 4 * MIB, 512 * KIB),
      LIBREOUTBOX_RENDERER_MAX_PARTIALS: integer(0, 1_000, 100),
      LIBREOUTBOX_RENDERER_MAX_PARTIAL_CHARS: integer(KIB, 4 * MIB, 256 * KIB),
      LIBREOUTBOX_RENDERER_MAX_NESTING_DEPTH: integer(1, 100, 20),
      LIBREOUTBOX_RENDERER_MAX_PARTIAL_DEPTH: integer(1, 50, 5),
      LIBREOUTBOX_RENDERER_MAX_DATA_BYTES: integer(KIB, 16 * MIB, 256 * KIB),
      LIBREOUTBOX_RENDERER_MAX_DATA_DEPTH: integer(2, 200, 20),
      LIBREOUTBOX_RENDERER_MAX_ARRAY_LENGTH: integer(1, 1_000_000, 1_000),
      LIBREOUTBOX_RENDERER_MAX_ITERATIONS: integer(1, 10_000_000, 100_000),
      LIBREOUTBOX_RENDERER_MAX_OUTPUT_BYTES: integer(KIB, 64 * MIB, 2 * MIB),
      LIBREOUTBOX_RENDERER_MAX_BATCH_OUTPUT_BYTES: integer(MIB, 1_024 * MIB, 128 * MIB),
    })
    .refine(
      (env) =>
        env.LIBREOUTBOX_RENDERER_WARM_PROCESSES <= env.LIBREOUTBOX_RENDERER_MAX_CONCURRENCY * 2,
      {
        error: "must not exceed twice LIBREOUTBOX_RENDERER_MAX_CONCURRENCY",
        path: ["LIBREOUTBOX_RENDERER_WARM_PROCESSES"],
      },
    );
}

export interface PoolConfig {
  readonly maxConcurrency: number;
  readonly warmProcesses: number;
  readonly maxQueue: number;
  readonly queueTimeoutMs: number;
  readonly batchTimeoutMs: number;
  readonly validateTimeoutMs: number;
  readonly processMemoryMb: number;
}

export interface RendererConfig {
  readonly host: string;
  readonly port: number;
  readonly token: string | undefined;
  readonly logLevel: string;
  readonly environment: string | undefined;
  /** Whether `GET /v1/version` exists. */
  readonly versionEnabled: boolean;
  readonly maxBodyBytes: number;
  readonly maxBatchItems: number;
  readonly pool: PoolConfig;
  readonly limits: EngineLimits;
}

/** Subject and preheader are short single lines; their limits are fixed protocol choices. */
const MAX_SUBJECT_TEMPLATE_CHARS = 4 * KIB;
const MAX_SUBJECT_OUTPUT_CHARS = 2 * KIB;

export class ConfigError extends Error {
  constructor(issues: readonly string[]) {
    super(`Invalid configuration:\n${issues.map((issue) => `  - ${issue}`).join("\n")}`);
    this.name = "ConfigError";
  }
}

/**
 * Treats empty variables as unset, so `LIBREOUTBOX_RENDERER_TOKEN=` or Compose's `${VAR:-}` keep the
 * default instead of failing validation (an empty token means no authentication).
 */
function withoutEmptyValues(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ""));
}

/** Reads and validates the configuration once at start-up. Values of the token are never echoed. */
export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  cpus: number = availableParallelism(),
): RendererConfig {
  const parsed = schema(cpus).safeParse(withoutEmptyValues(env));
  if (!parsed.success) {
    throw new ConfigError(
      parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`),
    );
  }

  const e = parsed.data;
  return {
    host: e.LIBREOUTBOX_RENDERER_HOST,
    port: e.LIBREOUTBOX_RENDERER_PORT,
    token: e.LIBREOUTBOX_RENDERER_TOKEN,
    logLevel: e.LIBREOUTBOX_RENDERER_LOG_LEVEL,
    environment: e.LIBREOUTBOX_RENDERER_ENVIRONMENT,
    versionEnabled: e.LIBREOUTBOX_RENDERER_VERSION_ENABLED === "true",
    maxBodyBytes: e.LIBREOUTBOX_RENDERER_MAX_BODY_BYTES,
    maxBatchItems: e.LIBREOUTBOX_RENDERER_MAX_BATCH_ITEMS,
    pool: {
      maxConcurrency: e.LIBREOUTBOX_RENDERER_MAX_CONCURRENCY,
      warmProcesses: e.LIBREOUTBOX_RENDERER_WARM_PROCESSES,
      maxQueue: e.LIBREOUTBOX_RENDERER_MAX_QUEUE,
      queueTimeoutMs: e.LIBREOUTBOX_RENDERER_QUEUE_TIMEOUT_MS,
      batchTimeoutMs: e.LIBREOUTBOX_RENDERER_BATCH_TIMEOUT_MS,
      validateTimeoutMs: e.LIBREOUTBOX_RENDERER_VALIDATE_TIMEOUT_MS,
      processMemoryMb: e.LIBREOUTBOX_RENDERER_PROCESS_MEMORY_MB,
    },
    limits: {
      maxTemplateChars: e.LIBREOUTBOX_RENDERER_MAX_TEMPLATE_CHARS,
      maxSubjectTemplateChars: MAX_SUBJECT_TEMPLATE_CHARS,
      maxPartials: e.LIBREOUTBOX_RENDERER_MAX_PARTIALS,
      maxPartialChars: e.LIBREOUTBOX_RENDERER_MAX_PARTIAL_CHARS,
      maxNestingDepth: e.LIBREOUTBOX_RENDERER_MAX_NESTING_DEPTH,
      maxPartialDepth: e.LIBREOUTBOX_RENDERER_MAX_PARTIAL_DEPTH,
      maxDataBytes: e.LIBREOUTBOX_RENDERER_MAX_DATA_BYTES,
      maxDataDepth: e.LIBREOUTBOX_RENDERER_MAX_DATA_DEPTH,
      maxArrayLength: e.LIBREOUTBOX_RENDERER_MAX_ARRAY_LENGTH,
      maxIterations: e.LIBREOUTBOX_RENDERER_MAX_ITERATIONS,
      maxOutputBytes: e.LIBREOUTBOX_RENDERER_MAX_OUTPUT_BYTES,
      maxSubjectOutputChars: MAX_SUBJECT_OUTPUT_CHARS,
      maxBatchOutputBytes: e.LIBREOUTBOX_RENDERER_MAX_BATCH_OUTPUT_BYTES,
    },
  };
}
