/**
 * Container health check for images without a shell or curl:
 * `HEALTHCHECK CMD ["/nodejs/bin/node", "dist/healthcheck.js"]`. Exits 0 when the liveness endpoint
 * answers UP within two seconds.
 */
const port = process.env.LIBREOUTBOX_RENDERER_PORT ?? "8090";

fetch(`http://127.0.0.1:${port}/health/live`, { signal: AbortSignal.timeout(2_000) })
  .then((response) => {
    process.exit(response.ok ? 0 : 1);
  })
  .catch(() => {
    process.exit(1);
  });
