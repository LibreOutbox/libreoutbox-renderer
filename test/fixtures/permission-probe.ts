/**
 * Started with the exact flags of a render process; reports which capabilities the permission model
 * denies. Used by the isolation integration test.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { Worker } from "node:worker_threads";

function attempt(action: () => unknown): string {
  try {
    action();
    return "allowed";
  } catch (error) {
    return (error as { code?: string }).code ?? "error";
  }
}

const report = {
  write: attempt(() => {
    writeFileSync(`${tmpdir()}/probe.txt`, "x");
  }),
  readOutside: attempt(() => readFileSync("/etc/hostname")),
  childProcess: attempt(() => execFileSync("/bin/sh", ["-c", "id"])),
  worker: attempt(() => new Worker("1", { eval: true })),
  network: await new Promise<string>((resolve) => {
    const socket = connect(80, "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      resolve("allowed");
    });
    socket.once("error", (error: { code?: string }) => {
      resolve(error.code ?? "error");
    });
  }),
  environment: Object.keys(process.env).length,
  protoAccessor: Object.getOwnPropertyDescriptor(Object.prototype, "__proto__") === undefined,
};

process.send?.(report, () => {
  process.exit(0);
});
