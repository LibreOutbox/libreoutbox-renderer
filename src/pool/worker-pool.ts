import type { Job, JobResult } from "../shared/protocol.ts";
import type { PoolSnapshot } from "../telemetry/metrics.ts";
import type { ProcessSettings } from "./render-process.ts";
import { RenderProcess } from "./render-process.ts";

export interface PoolSettings {
  readonly maxConcurrency: number;
  readonly warmProcesses: number;
  readonly maxQueue: number;
  readonly queueTimeoutMs: number;
  readonly process: ProcessSettings;
}

export interface PoolEvents {
  spawnFailed(error: unknown): void;
}

/** The pool is at capacity and the wait queue is full or the wait timed out. */
export class PoolBusyError extends Error {
  constructor() {
    super("All render processes are busy.");
    this.name = "PoolBusyError";
  }
}

/** The pool is shutting down. */
export class PoolClosedError extends Error {
  constructor() {
    super("The renderer is shutting down.");
    this.name = "PoolClosedError";
  }
}

interface Waiter {
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
  readonly timer: NodeJS.Timeout;
}

/** Process factory, replaceable in tests. */
export type ProcessFactory = (settings: ProcessSettings) => RenderProcess;

const MAX_SPAWN_BACKOFF_MS = 5_000;

/**
 * A pre-warmed pool of single-use render processes. Process start-up (~50 ms) happens in the
 * background, so a job normally takes an already-running process. At most `maxConcurrency` jobs run
 * at once (sized to the CPUs); up to `maxQueue` more wait for `queueTimeoutMs`, beyond that the pool
 * rejects immediately so callers can back off or try another replica.
 */
export class WorkerPool {
  private readonly settings: PoolSettings;
  private readonly events: PoolEvents;
  private readonly factory: ProcessFactory;
  private readonly idle: RenderProcess[] = [];
  private readonly waiters: Waiter[] = [];
  private starting = 0;
  private busy = 0;
  private closed = false;
  private started = false;
  private spawnFailures = 0;
  private refillTimer: NodeJS.Timeout | null = null;

  constructor(
    settings: PoolSettings,
    events: PoolEvents,
    factory: ProcessFactory = (processSettings) => new RenderProcess(processSettings),
  ) {
    this.settings = settings;
    this.events = events;
    this.factory = factory;
  }

  /** Starts the warm processes and resolves when the first one is ready (or none are configured). */
  async start(): Promise<void> {
    this.refill();
    this.started = true;
    if (this.settings.warmProcesses === 0) {
      return;
    }
    const deadline = Date.now() + this.settings.process.startTimeoutMs;
    while (this.idle.length === 0 && Date.now() < deadline && !this.closed) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  /**
   * Whether the replica should receive traffic. Saturation is deliberately not a readiness signal:
   * it is handled per request with 503 RENDERER_BUSY, which avoids probe flapping under load.
   */
  isReady(): boolean {
    return this.started && !this.closed;
  }

  snapshot(): PoolSnapshot {
    return {
      busy: this.busy,
      idle: this.idle.length,
      starting: this.starting,
      queued: this.waiters.length,
    };
  }

  async run(job: Job, timeoutMs: number): Promise<JobResult> {
    await this.acquireSlot();
    try {
      const process = await this.takeProcess();
      return await process.run(job, timeoutMs);
    } finally {
      this.releaseSlot();
    }
  }

  /** Stops accepting jobs, rejects waiting ones and kills idle processes. Running jobs finish. */
  close(): void {
    this.closed = true;
    if (this.refillTimer) {
      clearTimeout(this.refillTimer);
    }
    for (const waiter of this.waiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(new PoolClosedError());
    }
    for (const process of this.idle.splice(0)) {
      process.kill();
    }
  }

  private acquireSlot(): Promise<void> {
    if (this.closed) {
      return Promise.reject(new PoolClosedError());
    }
    if (this.busy < this.settings.maxConcurrency) {
      this.busy++;
      return Promise.resolve();
    }
    if (this.waiters.length >= this.settings.maxQueue) {
      return Promise.reject(new PoolBusyError());
    }

    return new Promise<void>((resolve, reject) => {
      const waiter: Waiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          const index = this.waiters.indexOf(waiter);
          if (index >= 0) {
            this.waiters.splice(index, 1);
          }
          reject(new PoolBusyError());
        }, this.settings.queueTimeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  /** Hands the slot to the next waiter, or frees it. */
  private releaseSlot(): void {
    const next = this.waiters.shift();
    if (next) {
      clearTimeout(next.timer);
      next.resolve();
      return;
    }
    this.busy--;
  }

  private async takeProcess(): Promise<RenderProcess> {
    let process = this.idle.shift();
    while (process && !process.alive) {
      process = this.idle.shift();
    }
    this.refill();
    if (process) {
      return process;
    }

    // No warm process: start one on the critical path.
    const fresh = this.factory(this.settings.process);
    await fresh.ready();
    return fresh;
  }

  /** Keeps `warmProcesses` processes idle or starting. */
  private refill(): void {
    while (!this.closed && this.idle.length + this.starting < this.settings.warmProcesses) {
      this.spawnWarm();
    }
  }

  private spawnWarm(): void {
    this.starting++;
    const process = this.factory(this.settings.process);
    process
      .ready()
      .then(() => {
        this.starting--;
        this.spawnFailures = 0;
        if (this.closed) {
          process.kill();
          return;
        }
        this.idle.push(process);
        process.whenExited(() => {
          this.removeIdle(process);
        });
      })
      .catch((error: unknown) => {
        this.starting--;
        this.spawnFailures++;
        this.events.spawnFailed(error);
        this.scheduleRefill();
      });
  }

  private removeIdle(process: RenderProcess): void {
    const index = this.idle.indexOf(process);
    if (index >= 0) {
      this.idle.splice(index, 1);
      this.refill();
    }
  }

  /** Retries failed start-ups with exponential backoff instead of a tight spawn loop. */
  private scheduleRefill(): void {
    if (this.closed || this.refillTimer) {
      return;
    }
    const delay = Math.min(MAX_SPAWN_BACKOFF_MS, 50 * 2 ** Math.min(this.spawnFailures, 10));
    this.refillTimer = setTimeout(() => {
      this.refillTimer = null;
      this.refill();
    }, delay);
    this.refillTimer.unref();
  }
}
