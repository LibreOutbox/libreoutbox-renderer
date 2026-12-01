/**
 * Renders/second for a typical transactional email (test/support/typical-email.ts) in batches of 500.
 *
 * 1. engine: one batch at a time in this process (pure template cost on one core);
 * 2. pool: batches through the real pre-warmed pool of sandboxed render processes, with as many
 *    concurrent batches as LIBREOUTBOX_RENDERER_MAX_CONCURRENCY (default: CPUs), including process
 *    hand-off and IPC. This is what one replica sustains.
 *
 * Usage: npm run bench [-- --batches 40 --size 500]
 */
import { existsSync } from "node:fs";
import { availableParallelism } from "node:os";
import { parseArgs } from "node:util";

import { loadConfig } from "../src/config/config.ts";
import { runJob } from "../src/engine/run-job.ts";
import { APP_ROOT, WORKER_ENTRY } from "../src/paths.ts";
import { WorkerPool } from "../src/pool/worker-pool.ts";
import type { RenderJob } from "../src/shared/protocol.ts";
import { TYPICAL_EMAIL, typicalItems } from "../test/support/typical-email.ts";

// Prefer the compiled render process (as in production) when `npm run build` has run.
const compiledEntry = `${APP_ROOT}/dist/worker/main.js`;
const workerEntry = existsSync(compiledEntry) ? compiledEntry : WORKER_ENTRY;

const { values } = parseArgs({
  options: {
    batches: { type: "string", default: "40" },
    size: { type: "string", default: "500" },
  },
});
const batches = Number(values.batches);
const size = Number(values.size);
const config = loadConfig(process.env);
const job: RenderJob = {
  kind: "render",
  ...TYPICAL_EMAIL,
  items: typicalItems(size),
  limits: config.limits,
};

function report(label: string, renders: number, milliseconds: number): void {
  const perSecond = Math.round((renders / milliseconds) * 1000);
  console.log(
    `${label.padEnd(40)} ${String(perSecond).padStart(7)} renders/s  (${renders} in ${Math.round(milliseconds)} ms)`,
  );
}

function benchmarkEngine(): void {
  runJob(job);
  const started = performance.now();
  const rounds = Math.max(2, Math.floor(batches / 4));
  for (let round = 0; round < rounds; round++) {
    const result = runJob(job);
    if (result.kind !== "render" || !result.ok) {
      throw new Error("render failed");
    }
  }
  report("engine, 1 core, in process", rounds * size, performance.now() - started);
}

async function benchmarkPool(): Promise<void> {
  const concurrency = config.pool.maxConcurrency;
  const pool = new WorkerPool(
    {
      maxConcurrency: concurrency,
      warmProcesses: config.pool.warmProcesses,
      maxQueue: batches,
      queueTimeoutMs: 120_000,
      process: {
        entry: workerEntry,
        readableRoot: APP_ROOT,
        memoryMb: config.pool.processMemoryMb,
        startTimeoutMs: 10_000,
      },
    },
    {
      spawnFailed: (error) => {
        console.error("spawn failed", error);
      },
    },
  );
  await pool.start();
  await pool.run(job, 60_000);

  const started = performance.now();
  await Promise.all(Array.from({ length: batches }, () => pool.run(job, 60_000)));
  report(
    `pool, ${concurrency} concurrent batches (${availableParallelism()} CPUs)`,
    batches * size,
    performance.now() - started,
  );
  pool.close();
}

console.log(`Typical email, batches of ${size}, ${batches} batches, Node ${process.version}`);
console.log(`Render process entry: ${workerEntry.replace(APP_ROOT, ".")}`);
benchmarkEngine();
await benchmarkPool();
