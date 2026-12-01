/**
 * Integration tests with real, sandboxed render processes behind the real HTTP app.
 */
import { spawn } from "node:child_process";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadConfig } from "../../src/config/config.ts";
import { APP_ROOT } from "../../src/paths.ts";
import { processArguments } from "../../src/pool/render-process.ts";
import type { Server } from "../../src/server.ts";
import { createServer } from "../../src/server.ts";
import { createLogger } from "../../src/telemetry/logger.ts";
import { createMetrics } from "../../src/telemetry/metrics.ts";
import { TYPICAL_EMAIL, typicalItems } from "../support/typical-email.ts";

async function start(env: Record<string, string> = {}): Promise<Server> {
  const config = loadConfig(
    {
      LIBREOUTBOX_RENDERER_MAX_CONCURRENCY: "2",
      LIBREOUTBOX_RENDERER_WARM_PROCESSES: "2",
      ...env,
    },
    2,
  );
  return createServer(config, createLogger({ level: "silent", version: "test" }), createMetrics());
}

describe("renderer with real render processes", () => {
  let server: Server;

  beforeAll(async () => {
    server = await start();
  });

  afterAll(async () => {
    await server.close();
  });

  it("given a typical email and 500 recipients when rendered then every item renders", async () => {
    // GIVEN
    const items = typicalItems(500);

    // WHEN
    const response = await server.app.inject({
      method: "POST",
      url: "/v1/render",
      payload: { ...TYPICAL_EMAIL, items },
    });

    // THEN
    expect(response.statusCode).toBe(200);
    const body = response.json<{
      items: { id: string; status: string; output: { html: string; subject: string } }[];
    }>();
    expect(body.items).toHaveLength(500);
    expect(body.items.every((item) => item.status === "OK")).toBe(true);
    expect(body.items[7]?.id).toBe("msg-7");
    expect(body.items[7]?.output.subject).toBe("Your order #10007 has shipped, Ada 7");
    expect(body.items[7]?.output.html).toContain("&lt;script&gt;");
  });

  it("given a template when validated then errors, variables and partials are reported", async () => {
    // WHEN
    const response = await server.app.inject({
      method: "POST",
      url: "/v1/validate",
      payload: {
        template: { html: '{{> layout}}<a onclick="{{x}}">{{contact.name}}</a>' },
        partials: { layout: "<p>{{company}}</p>", unused: "{{#if" },
      },
    });

    // THEN
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      valid: false,
      errors: [
        expect.objectContaining({
          part: "html",
          code: "TEMPLATE_VARIABLE_IN_EVENT_HANDLER",
          line: 1,
        }),
      ],
      variables: ["company", "contact.name", "x"],
      partials: ["layout"],
    });
  });

  it("given a known RCE payload when rendered then the batch is rejected as an invalid template", async () => {
    // WHEN
    const response = await server.app.inject({
      method: "POST",
      url: "/v1/render",
      payload: {
        template: { html: '{{#with "s" as |s|}}{{lookup s.sub "constructor"}}{{/with}}' },
        items: [{ id: "1", data: {} }],
      },
    });

    // THEN
    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({
      error: {
        code: "TEMPLATE_INVALID",
        templateErrors: [expect.objectContaining({ code: "TEMPLATE_FORBIDDEN_PROPERTY" })],
      },
    });
  });
});

describe("render process limits", () => {
  it("given a batch slower than the timeout when rendered then the process is killed and the pool recovers", async () => {
    // GIVEN
    const server = await start({
      LIBREOUTBOX_RENDERER_BATCH_TIMEOUT_MS: "500",
      LIBREOUTBOX_RENDERER_MAX_ITERATIONS: "10000000",
    });
    const slow = {
      template: {
        text: "{{#each a}}{{#each @root.a}}{{#each @root.a}}.{{/each}}{{/each}}{{/each}}",
      },
      items: [{ id: "1", data: { a: Array.from({ length: 1000 }, (_, index) => index) } }],
    };

    try {
      // WHEN
      const started = Date.now();
      const timedOut = await server.app.inject({
        method: "POST",
        url: "/v1/render",
        payload: slow,
      });
      const elapsed = Date.now() - started;
      const next = await server.app.inject({
        method: "POST",
        url: "/v1/render",
        payload: { template: { text: "ok" }, items: [{ id: "1", data: {} }] },
      });

      // THEN
      expect(timedOut.statusCode).toBe(422);
      expect(timedOut.json()).toMatchObject({ error: { code: "BATCH_TIMEOUT" } });
      expect(elapsed).toBeLessThan(5_000);
      expect(next.statusCode).toBe(200);
    } finally {
      await server.close();
    }
  });

  it("given a batch beyond the memory limit when rendered then it fails with BATCH_RESOURCE_LIMIT", async () => {
    // GIVEN
    const server = await start({
      LIBREOUTBOX_RENDERER_PROCESS_MEMORY_MB: "32",
      LIBREOUTBOX_RENDERER_BATCH_TIMEOUT_MS: "60000",
    });
    const data = { a: Array.from({ length: 1000 }, () => 1), big: "x".repeat(1000) };
    const payload = {
      template: { html: "<p>{{#each a}}{{@root.big}}{{/each}}</p>" },
      items: Array.from({ length: 200 }, (_, index) => ({ id: String(index), data })),
    };

    try {
      // WHEN
      const response = await server.app.inject({ method: "POST", url: "/v1/render", payload });

      // THEN
      expect(response.statusCode).toBe(422);
      expect(response.json()).toMatchObject({ error: { code: "BATCH_RESOURCE_LIMIT" } });
    } finally {
      await server.close();
    }
  }, 60_000);

  it("given render process flags when a probe runs with them then the permission model denies every capability", async () => {
    // GIVEN
    const args = processArguments({
      entry: `${APP_ROOT}/test/fixtures/permission-probe.ts`,
      readableRoot: APP_ROOT,
      memoryMb: 64,
      startTimeoutMs: 5_000,
    });

    // WHEN
    const report = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const child = spawn(process.execPath, args, {
        stdio: ["ignore", "ignore", "ignore", "ipc"],
        env: {},
      });
      child.once("message", (message) => {
        resolve(message as Record<string, unknown>);
      });
      child.once("error", reject);
    });

    // THEN
    expect(report).toEqual({
      write: "ERR_ACCESS_DENIED",
      readOutside: "ERR_ACCESS_DENIED",
      childProcess: "ERR_ACCESS_DENIED",
      worker: "ERR_ACCESS_DENIED",
      network: "ERR_ACCESS_DENIED",
      environment: 0,
      protoAccessor: true,
    });
  });
});
