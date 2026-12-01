/**
 * Entry point of a render process. The process is started by the pool with the Node permission model
 * (read-only access to the application, no writes, child processes, workers, addons or network), a
 * heap limit and an empty environment. It announces readiness, runs exactly one job, replies and
 * exits; the next job gets a new process, so no state is carried from one batch to another.
 */
import { runJob } from "../engine/run-job.ts";
import type { PoolMessage, WorkerMessage } from "../shared/protocol.ts";

function send(message: WorkerMessage, exitCode?: number): void {
  if (!process.send) {
    process.exit(2);
  }
  process.send(message, undefined, {}, () => {
    if (exitCode !== undefined) {
      process.exit(exitCode);
    }
  });
}

function onMessage(message: PoolMessage): void {
  process.off("message", onMessage);
  try {
    send({ type: "result", result: runJob(message.job) }, 0);
  } catch {
    // Never echo the exception: it may contain template source or data.
    send({ type: "failure", message: "The render process failed unexpectedly." }, 1);
  }
}

process.on("message", onMessage);
process.on("disconnect", () => {
  process.exit(0);
});
send({ type: "ready" });
