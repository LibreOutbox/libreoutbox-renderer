import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The application root (the directory with package.json and node_modules). */
export const APP_ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");

/**
 * Entry point of render processes: compiled JavaScript in production, TypeScript (run with Node's
 * type stripping) in development and tests.
 */
export const WORKER_ENTRY = fileURLToPath(
  new URL(
    import.meta.url.endsWith(".ts") ? "./worker/main.ts" : "./worker/main.js",
    import.meta.url,
  ),
);

export function packageVersion(): string {
  const manifest = JSON.parse(readFileSync(`${APP_ROOT}/package.json`, "utf8")) as {
    version?: unknown;
  };
  return typeof manifest.version === "string" ? manifest.version : "0.0.0";
}
