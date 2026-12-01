import { ConfigError, loadConfig } from "./config/config.ts";
import { packageVersion } from "./paths.ts";
import { createServer } from "./server.ts";
import { createLogger } from "./telemetry/logger.ts";
import { createMetrics } from "./telemetry/metrics.ts";

const SHUTDOWN_GRACE_MS = 30_000;

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger({
    level: config.logLevel,
    version: packageVersion(),
    environment: config.environment,
  });
  const server = await createServer(config, logger, createMetrics());

  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) {
      return;
    }
    stopping = true;
    logger.info({ signal }, "shutting down");
    const forced = setTimeout(() => process.exit(1), SHUTDOWN_GRACE_MS);
    forced.unref();
    server
      .close()
      .then(() => process.exit(0))
      .catch(() => process.exit(1));
  };
  process.once("SIGTERM", () => {
    stop("SIGTERM");
  });
  process.once("SIGINT", () => {
    stop("SIGINT");
  });

  await server.app.listen({ host: config.host, port: config.port });
  logger.info(
    {
      "renderer.auth": config.token ? "bearer" : "none",
      "renderer.pool.max_concurrency": config.pool.maxConcurrency,
      "renderer.pool.warm_processes": config.pool.warmProcesses,
    },
    "renderer started",
  );
}

main().catch((error: unknown) => {
  // Configuration errors name variables, never their values.
  const message = error instanceof ConfigError ? error.message : "The renderer failed to start.";
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
