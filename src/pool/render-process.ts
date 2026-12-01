import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";

import type { Job, JobResult, WorkerMessage } from "../shared/protocol.ts";

export interface ProcessSettings {
  /** Absolute path of the render process entry point (`worker/main.js`, or `.ts` in development). */
  readonly entry: string;
  /** Directory the render process may read (the application with its node_modules). */
  readonly readableRoot: string;
  readonly memoryMb: number;
  readonly startTimeoutMs: number;
}

export class JobTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`The render process did not finish within ${timeoutMs} ms and was killed.`);
    this.name = "JobTimeoutError";
  }
}

export class ProcessCrashError extends Error {
  constructor(detail: string) {
    super(`The render process exited without a result (${detail}).`);
    this.name = "ProcessCrashError";
  }
}

export class ProcessFailureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProcessFailureError";
  }
}

/**
 * Node flags of render processes. The permission model denies file writes, child processes, worker
 * threads, native addons, WASI, the inspector and network access; reads are limited to the
 * application directory. `--disable-proto=delete` removes the `__proto__` accessor, a common
 * prototype pollution vector. The heap limit makes runaway templates fail fast.
 */
export function processArguments(settings: ProcessSettings): string[] {
  return [
    "--permission",
    `--allow-fs-read=${settings.readableRoot}`,
    `--max-old-space-size=${settings.memoryMb}`,
    "--disable-proto=delete",
    "--disable-warning=ExperimentalWarning",
    settings.entry,
  ];
}

/**
 * One single-use render process: started ahead of time, it runs exactly one job and exits. A job that
 * exceeds its time limit gets the process killed with SIGKILL.
 */
export class RenderProcess {
  private readonly child: ChildProcess;
  private readonly readyPromise: Promise<void>;
  private exited = false;
  private exitDetail = "";
  private onExit: (() => void) | null = null;

  constructor(settings: ProcessSettings) {
    this.child = spawn(process.execPath, processArguments(settings), {
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      serialization: "advanced",
      // No inherited environment: render processes never see tokens or exporter settings.
      env: {},
    });
    this.child.once("exit", (code, signal) => {
      this.exited = true;
      this.exitDetail = signal ? `signal ${signal}` : `exit code ${String(code)}`;
      this.onExit?.();
    });
    this.readyPromise = this.waitForReady(settings.startTimeoutMs);
    // Callers await readiness; this keeps an unobserved start-up failure from crashing the server.
    this.readyPromise.catch(() => undefined);
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  get alive(): boolean {
    return !this.exited;
  }

  ready(): Promise<void> {
    return this.readyPromise;
  }

  /** Called once when the process exits for any reason. */
  whenExited(callback: () => void): void {
    if (this.exited) {
      callback();
      return;
    }
    this.onExit = callback;
  }

  run(job: Job, timeoutMs: number): Promise<JobResult> {
    return new Promise<JobResult>((resolve, reject) => {
      let settled = false;
      const settle = (action: () => void) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        this.child.off("message", onMessage);
        this.child.off("exit", onExit);
        action();
      };

      const timer = setTimeout(() => {
        this.kill();
        settle(() => {
          reject(new JobTimeoutError(timeoutMs));
        });
      }, timeoutMs);

      const onMessage = (message: WorkerMessage) => {
        if (message.type === "result") {
          settle(() => {
            resolve(message.result);
          });
        } else if (message.type === "failure") {
          settle(() => {
            reject(new ProcessFailureError(message.message));
          });
        }
      };
      const onExit = () => {
        settle(() => {
          reject(new ProcessCrashError(this.exitDetail));
        });
      };

      if (this.exited) {
        onExit();
        return;
      }
      this.child.on("message", onMessage);
      this.child.once("exit", onExit);
      this.child.send({ type: "job", job }, (error) => {
        if (error) {
          this.kill();
        }
      });
    });
  }

  kill(): void {
    if (!this.exited) {
      this.child.kill("SIGKILL");
    }
  }

  private waitForReady(timeoutMs: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        this.kill();
        reject(new ProcessCrashError(`not ready within ${timeoutMs} ms`));
      }, timeoutMs);
      const onMessage = (message: WorkerMessage) => {
        if (message.type === "ready") {
          cleanup();
          resolve();
        }
      };
      const onExit = () => {
        cleanup();
        reject(new ProcessCrashError(this.exitDetail || "exited during start-up"));
      };
      const onError = (error: Error) => {
        cleanup();
        reject(new ProcessCrashError(error.message));
      };
      const cleanup = () => {
        clearTimeout(timer);
        this.child.off("message", onMessage);
        this.child.off("exit", onExit);
        this.child.off("error", onError);
      };
      this.child.on("message", onMessage);
      this.child.once("exit", onExit);
      this.child.once("error", onError);
    });
  }
}
