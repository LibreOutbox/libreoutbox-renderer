/**
 * End-to-end test of the real entry point: configuration from the environment, bearer auth, ECS logs
 * with trace ids from W3C traceparent, OTLP export to a fake collector, the health check script and
 * graceful shutdown.
 */
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import type { AddressInfo } from "node:net";
import { createServer as createHttpServer } from "node:http";
import type { Server as HttpServer } from "node:http";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { APP_ROOT } from "../../src/paths.ts";

const TOKEN = "integration-token-integration-token-1234";
const TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";
const MARKER = "PRIVATE-MARKER-7f3a";

interface Collected {
  readonly path: string;
  readonly body: string;
}

async function freePort(): Promise<number> {
  const probe = createHttpServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

async function waitFor(check: () => Promise<boolean> | boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("condition not met in time");
}

describe("renderer process", () => {
  const collected: Collected[] = [];
  let collector: HttpServer;
  let child: ChildProcess;
  let port: number;
  let stdout = "";

  beforeAll(async () => {
    collector = createHttpServer((request, response) => {
      let body = "";
      request.on("data", (chunk: Buffer) => (body += chunk.toString()));
      request.on("end", () => {
        collected.push({ path: request.url ?? "", body });
        response.writeHead(200, { "content-type": "application/json" }).end("{}");
      });
    });
    await new Promise<void>((resolve) => collector.listen(0, "127.0.0.1", resolve));
    const collectorPort = (collector.address() as AddressInfo).port;
    port = await freePort();

    child = spawn(
      process.execPath,
      ["--import", `${APP_ROOT}/src/telemetry/register.ts`, `${APP_ROOT}/src/main.ts`],
      {
        cwd: APP_ROOT,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          PATH: process.env.PATH ?? "",
          LIBREOUTBOX_RENDERER_HOST: "127.0.0.1",
          LIBREOUTBOX_RENDERER_PORT: String(port),
          LIBREOUTBOX_RENDERER_TOKEN: TOKEN,
          LIBREOUTBOX_RENDERER_MAX_CONCURRENCY: "1",
          LIBREOUTBOX_RENDERER_WARM_PROCESSES: "1",
          OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${collectorPort}`,
          OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
          OTEL_BSP_SCHEDULE_DELAY: "100",
          OTEL_BLRP_SCHEDULE_DELAY: "100",
          OTEL_METRIC_EXPORT_INTERVAL: "300",
        },
      },
    );
    child.stdout?.on("data", (chunk: Buffer) => (stdout += chunk.toString()));

    await waitFor(async () => {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/health/ready`);
        return response.ok;
      } catch {
        return false;
      }
    }, 15_000);
  }, 30_000);

  afterAll(async () => {
    child.kill("SIGKILL");
    await new Promise((resolve) => collector.close(resolve));
  });

  it("given the bearer token and a traceparent when rendering then logs and traces carry the trace id", async () => {
    // GIVEN
    const request = {
      method: "POST",
      headers: {
        authorization: `Bearer ${TOKEN}`,
        "content-type": "application/json",
        traceparent: `00-${TRACE_ID}-00f067aa0ba902b7-01`,
      },
      body: JSON.stringify({
        template: { subject: `Hi {{name}} ${MARKER}` },
        items: [{ id: "1", data: { name: MARKER } }],
      }),
    };

    // WHEN
    const response = await fetch(`http://127.0.0.1:${port}/v1/render`, request);
    const unauthorized = await fetch(`http://127.0.0.1:${port}/v1/render`, {
      ...request,
      headers: { "content-type": "application/json" },
    });

    // THEN
    expect(response.status).toBe(200);
    expect(unauthorized.status).toBe(401);
    await waitFor(
      () => collected.some((entry) => entry.path === "/v1/traces" && entry.body.includes(TRACE_ID)),
      10_000,
    );
    await waitFor(() => collected.some((entry) => entry.path === "/v1/metrics"), 10_000);
    await waitFor(() => stdout.includes(`"trace.id":"${TRACE_ID}"`), 5_000);

    const lines = stdout
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(
      lines.every((line) => typeof line["@timestamp"] === "string" && "ecs.version" in line),
    ).toBe(true);
    expect(stdout).not.toContain(MARKER);
    expect(stdout).not.toContain(TOKEN);
    expect(collected.map((entry) => entry.body).join("")).not.toContain(MARKER);
  });

  it("given a running server when the health check script runs then it exits with 0", async () => {
    // WHEN
    const code = await new Promise<number | null>((resolve) => {
      const check = spawn(process.execPath, [`${APP_ROOT}/src/healthcheck.ts`], {
        env: { LIBREOUTBOX_RENDERER_PORT: String(port) },
        stdio: "ignore",
      });
      check.once("exit", resolve);
    });

    // THEN
    expect(code).toBe(0);
  });

  it("given SIGTERM when shutting down then the process exits cleanly", async () => {
    // WHEN
    const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
    child.kill("SIGTERM");
    const code = await exited;

    // THEN
    expect(code).toBe(0);
  });
});
