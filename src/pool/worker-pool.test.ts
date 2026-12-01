import { describe, expect, it, vi } from "vitest";

import type { Job, JobResult } from "../shared/protocol.ts";
import type { RenderProcess } from "./render-process.ts";
import type { PoolSettings } from "./worker-pool.ts";
import { PoolBusyError, PoolClosedError, WorkerPool } from "./worker-pool.ts";

const RESULT: JobResult = {
  kind: "validate",
  valid: true,
  errors: [],
  variables: [],
  partials: [],
};
const JOB = { kind: "validate" } as unknown as Job;

class FakeProcess {
  alive = true;
  killed = false;
  runs = 0;
  private exitCallback: (() => void) | null = null;
  readonly readyPromise: Promise<void>;
  release: () => void = () => undefined;
  private readonly hold: boolean;

  constructor(ready: Promise<void>, hold: boolean) {
    this.readyPromise = ready;
    this.hold = hold;
  }

  ready(): Promise<void> {
    return this.readyPromise;
  }

  run(): Promise<JobResult> {
    this.runs++;
    if (!this.hold) {
      return Promise.resolve(RESULT);
    }
    return new Promise((resolve) => {
      this.release = () => {
        resolve(RESULT);
      };
    });
  }

  kill(): void {
    this.killed = true;
    this.exit();
  }

  exit(): void {
    this.alive = false;
    this.exitCallback?.();
  }

  whenExited(callback: () => void): void {
    this.exitCallback = callback;
  }
}

function settings(overrides: Partial<PoolSettings> = {}): PoolSettings {
  return {
    maxConcurrency: 2,
    warmProcesses: 2,
    maxQueue: 1,
    queueTimeoutMs: 50,
    process: { entry: "x", readableRoot: "/", memoryMb: 64, startTimeoutMs: 1000 },
    ...overrides,
  };
}

function poolWith(
  overrides: Partial<PoolSettings> = {},
  options: { hold?: boolean; failReady?: boolean } = {},
) {
  const created: FakeProcess[] = [];
  const spawnFailed = vi.fn();
  const pool = new WorkerPool(settings(overrides), { spawnFailed }, () => {
    const ready = options.failReady ? Promise.reject(new Error("boom")) : Promise.resolve();
    ready.catch(() => undefined);
    const process = new FakeProcess(ready, options.hold ?? false);
    created.push(process);
    return process as unknown as RenderProcess;
  });
  return { pool, created, spawnFailed };
}

async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("WorkerPool", () => {
  it("given a started pool when a job runs then it uses a warm process and starts a replacement", async () => {
    // GIVEN
    const { pool, created } = poolWith();
    await pool.start();

    // WHEN
    const result = await pool.run(JOB, 1000);
    await flush();

    // THEN
    expect(result).toBe(RESULT);
    expect(created).toHaveLength(3);
    expect(created[0]?.runs).toBe(1);
    expect(pool.snapshot()).toEqual({ busy: 0, idle: 2, starting: 0, queued: 0 });
  });

  it("given no warm processes when a job runs then a process is started on demand", async () => {
    // GIVEN
    const { pool, created } = poolWith({ warmProcesses: 0 });
    await pool.start();

    // WHEN
    await pool.run(JOB, 1000);

    // THEN
    expect(created).toHaveLength(1);
    expect(pool.isReady()).toBe(true);
  });

  it("given all slots busy and a full queue when a job arrives then it is rejected as busy", async () => {
    // GIVEN
    const { pool, created } = poolWith(
      { maxConcurrency: 1, maxQueue: 1, queueTimeoutMs: 1000 },
      { hold: true },
    );
    await pool.start();
    const first = pool.run(JOB, 1000);
    const queued = pool.run(JOB, 1000);
    await flush();

    // WHEN
    const rejected = pool.run(JOB, 1000);

    // THEN
    await expect(rejected).rejects.toBeInstanceOf(PoolBusyError);
    expect(pool.snapshot().queued).toBe(1);
    created[0]?.release();
    await first;
    await flush();
    created.find((process) => process.runs === 1 && process !== created[0])?.release();
    await expect(queued).resolves.toBe(RESULT);
  });

  it("given a queued job when the queue timeout passes then it is rejected as busy", async () => {
    // GIVEN
    const { pool, created } = poolWith(
      { maxConcurrency: 1, maxQueue: 5, queueTimeoutMs: 20 },
      { hold: true },
    );
    await pool.start();
    const first = pool.run(JOB, 1000);

    // WHEN
    const waiting = pool.run(JOB, 1000);

    // THEN
    await expect(waiting).rejects.toBeInstanceOf(PoolBusyError);
    created[0]?.release();
    await first;
  });

  it("given a closed pool when a job arrives then it is rejected and idle processes are killed", async () => {
    // GIVEN
    const { pool, created } = poolWith();
    await pool.start();

    // WHEN
    pool.close();

    // THEN
    await expect(pool.run(JOB, 1000)).rejects.toBeInstanceOf(PoolClosedError);
    expect(created.every((process) => process.killed)).toBe(true);
    expect(pool.isReady()).toBe(false);
  });

  it("given queued jobs when the pool closes then they are rejected", async () => {
    // GIVEN
    const { pool, created } = poolWith(
      { maxConcurrency: 1, maxQueue: 5, queueTimeoutMs: 1000 },
      { hold: true },
    );
    await pool.start();
    const first = pool.run(JOB, 1000);
    const waiting = pool.run(JOB, 1000);
    await flush();

    // WHEN
    pool.close();

    // THEN
    await expect(waiting).rejects.toBeInstanceOf(PoolClosedError);
    created[0]?.release();
    await first;
  });

  it("given an idle process that dies when the pool refills then a replacement starts", async () => {
    // GIVEN
    const { pool, created } = poolWith({ warmProcesses: 1 });
    await pool.start();
    await flush();

    // WHEN
    created[0]?.exit();
    await flush();

    // THEN
    expect(created).toHaveLength(2);
    expect(pool.snapshot().idle).toBe(1);
  });

  it("given processes that fail to start when the pool starts then failures are reported", async () => {
    // GIVEN
    const { pool, spawnFailed } = poolWith(
      {
        warmProcesses: 1,
        process: { entry: "x", readableRoot: "/", memoryMb: 64, startTimeoutMs: 30 },
      },
      { failReady: true },
    );

    // WHEN
    await pool.start();
    await flush();
    pool.close();

    // THEN
    expect(spawnFailed).toHaveBeenCalled();
  });
});
