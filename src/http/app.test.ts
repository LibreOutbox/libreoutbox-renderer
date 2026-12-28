import { afterEach, describe, expect, it, vi } from "vitest";

import { limits } from "../../test/support/limits.ts";
import { JobTimeoutError, ProcessCrashError, ProcessFailureError } from "../pool/render-process.ts";
import { PoolBusyError, PoolClosedError } from "../pool/worker-pool.ts";
import type { Job, JobResult } from "../shared/protocol.ts";
import { createLogger } from "../telemetry/logger.ts";
import { createMetrics } from "../telemetry/metrics.ts";
import { buildApp } from "./app.ts";
import { JobService } from "./job-service.ts";

const TOKEN = "a".repeat(40);

type Runner = (job: Job) => Promise<JobResult>;

const renderOk: Runner = (job) =>
  Promise.resolve(
    job.kind === "render"
      ? {
          kind: "render",
          ok: true,
          items: job.items.map((item) => ({
            id: item.id,
            status: "OK" as const,
            output: { subject: JSON.stringify(item.data) },
            warnings: [],
          })),
        }
      : { kind: "validate", valid: true, errors: [], variables: ["name"], partials: [] },
  );

let apps: ReturnType<typeof buildApp>[] = [];

function app(
  runner: Runner = renderOk,
  options: { token?: string; ready?: boolean; version?: string } = {},
) {
  const logger = createLogger({ level: "silent", version: "test" });
  const jobs = new JobService({
    runner: { run: (job) => runner(job) },
    pool: {
      maxConcurrency: 1,
      warmProcesses: 0,
      maxQueue: 0,
      queueTimeoutMs: 1,
      batchTimeoutMs: 1000,
      validateTimeoutMs: 1000,
      processMemoryMb: 64,
    },
    limits: limits(),
    metrics: createMetrics(),
    logger,
  });
  const instance = buildApp({
    logger,
    jobs,
    token: options.token,
    maxBodyBytes: 64 * 1024,
    limits: { maxBatchItems: 3, engine: limits({ maxTemplateChars: 2048 }) },
    isReady: () => options.ready ?? true,
    version: options.version,
  });
  apps.push(instance);
  return instance;
}

afterEach(async () => {
  await Promise.all(apps.map((instance) => instance.close()));
  apps = [];
});

describe("POST /v1/validate", () => {
  it("given a template when validated then the job result is returned", async () => {
    // WHEN
    const response = await app().inject({
      method: "POST",
      url: "/v1/validate",
      payload: { template: { html: "<p>{{name}}</p>" } },
    });

    // THEN
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ valid: true, errors: [], variables: ["name"], partials: [] });
  });

  it.each([
    [{}, "template", "REQUIRED"],
    [{ template: {} }, "template", "MIN_PROPERTIES"],
    [{ template: { html: 1 } }, "template.html", "TYPE"],
    [{ template: { html: { type: "Program", body: [] } } }, "template.html", "TYPE"],
    [{ template: { body: "x" } }, "template.body", "ADDITIONAL_PROPERTIES"],
    [{ template: { html: "x".repeat(2049) } }, "template.html", "MAX_LENGTH"],
    [{ template: { html: "x" }, partials: { "../etc": "x" } }, "partials", "PATTERN"],
    [{ template: { html: "x" }, partials: { a: 5 } }, "partials.a", "TYPE"],
    [{ template: { html: "x" }, ast: {} }, "ast", "ADDITIONAL_PROPERTIES"],
  ])(
    "given the invalid body %j when validated then it reports %s %s",
    async (payload, field, code) => {
      // WHEN
      const response = await app().inject({ method: "POST", url: "/v1/validate", payload });

      // THEN
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: "VALIDATION_FAILED" } });
      expect(response.json<{ error: { fields: unknown[] } }>().error.fields).toContainEqual(
        expect.objectContaining({ field, code }),
      );
    },
  );
});

describe("POST /v1/render", () => {
  it("given items when rendered then results are returned in order", async () => {
    // WHEN
    const response = await app().inject({
      method: "POST",
      url: "/v1/render",
      payload: {
        template: { subject: "x" },
        items: [
          { id: "m-1", data: { a: 1 } },
          { id: "m-2", data: {} },
        ],
      },
    });

    // THEN
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      items: [
        { id: "m-1", status: "OK", output: { subject: '{"a":1}' }, warnings: [] },
        { id: "m-2", status: "OK", output: { subject: "{}" }, warnings: [] },
      ],
    });
  });

  it("given __proto__ keys in data when rendered then they are dropped before the job", async () => {
    // GIVEN
    const runner = vi.fn(renderOk);

    // WHEN
    const response = await app(runner).inject({
      method: "POST",
      url: "/v1/render",
      headers: { "content-type": "application/json" },
      payload:
        '{"template":{"subject":"x"},"items":[{"id":"1","data":{"__proto__":{"polluted":1},"ok":1}}]}',
    });

    // THEN
    expect(response.statusCode).toBe(200);
    const job = runner.mock.calls[0]?.[0];
    expect(job?.kind === "render" ? job.items[0]?.data : null).toEqual({ ok: 1 });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it.each([
    [{ template: { subject: "x" }, items: [] }, "items", "MIN_ITEMS"],
    [
      {
        template: { subject: "x" },
        items: [1, 2, 3, 4].map((id) => ({ id: String(id), data: {} })),
      },
      "items",
      "MAX_ITEMS",
    ],
    [{ template: { subject: "x" }, items: [{ id: "a b", data: {} }] }, "items.0.id", "PATTERN"],
    [{ template: { subject: "x" }, items: [{ id: "a", data: [] }] }, "items.0.data", "TYPE"],
  ])(
    "given the invalid body %j when rendered then it reports %s %s",
    async (payload, field, code) => {
      // WHEN
      const response = await app().inject({ method: "POST", url: "/v1/render", payload });

      // THEN
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { fields: [{ field, code }] } });
    },
  );

  it.each<[Error, number, string]>([
    [new PoolBusyError(), 503, "RENDERER_BUSY"],
    [new PoolClosedError(), 503, "RENDERER_UNAVAILABLE"],
    [new JobTimeoutError(10), 422, "BATCH_TIMEOUT"],
    [new ProcessCrashError("signal SIGABRT"), 422, "BATCH_RESOURCE_LIMIT"],
    [new ProcessFailureError("x"), 500, "INTERNAL_ERROR"],
  ])(
    "given the runner fails with %s when rendered then it responds %i %s",
    async (error, status, code) => {
      // WHEN
      const response = await app(() => Promise.reject(error)).inject({
        method: "POST",
        url: "/v1/render",
        payload: { template: { subject: "x" }, items: [{ id: "1", data: {} }] },
      });

      // THEN
      expect(response.statusCode).toBe(status);
      expect(response.json()).toMatchObject({ error: { code }, path: "/v1/render" });
      if (status === 503) {
        expect(response.headers["retry-after"]).toBe("1");
      }
    },
  );

  it("given an invalid template when rendered then it responds 422 with template errors", async () => {
    // GIVEN
    const runner: Runner = () =>
      Promise.resolve({
        kind: "render",
        ok: false,
        errors: [
          { part: "html", code: "TEMPLATE_UNESCAPED_OUTPUT", message: "m", line: 1, column: 1 },
        ],
      });

    // WHEN
    const response = await app(runner).inject({
      method: "POST",
      url: "/v1/render",
      payload: { template: { html: "{{{x}}}" }, items: [{ id: "1", data: {} }] },
    });

    // THEN
    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({
      error: {
        code: "TEMPLATE_INVALID",
        templateErrors: [{ part: "html", code: "TEMPLATE_UNESCAPED_OUTPUT" }],
      },
    });
  });

  it("given a result of the wrong kind when rendered then it responds 500", async () => {
    // WHEN
    const response = await app(() =>
      Promise.resolve({ kind: "validate", valid: true, errors: [], variables: [], partials: [] }),
    ).inject({
      method: "POST",
      url: "/v1/render",
      payload: { template: { subject: "x" }, items: [{ id: "1", data: {} }] },
    });

    // THEN
    expect(response.statusCode).toBe(500);
  });
});

describe("request handling", () => {
  it("given a body over the limit when posted then it responds 413", async () => {
    // WHEN
    const response = await app().inject({
      method: "POST",
      url: "/v1/validate",
      payload: { template: { html: "x".repeat(70 * 1024) } },
    });

    // THEN
    expect(response.statusCode).toBe(413);
    expect(response.json()).toMatchObject({ error: { code: "PAYLOAD_TOO_LARGE" } });
  });

  it("given a non-JSON body when posted then it responds 415", async () => {
    // WHEN
    const response = await app().inject({
      method: "POST",
      url: "/v1/validate",
      headers: { "content-type": "text/plain" },
      payload: "hello",
    });

    // THEN
    expect(response.statusCode).toBe(415);
    expect(response.json()).toMatchObject({ error: { code: "UNSUPPORTED_MEDIA_TYPE" } });
  });

  it("given malformed JSON when posted then it responds 400", async () => {
    // WHEN
    const response = await app().inject({
      method: "POST",
      url: "/v1/validate",
      headers: { "content-type": "application/json" },
      payload: "{",
    });

    // THEN
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: "BAD_REQUEST" } });
  });

  it("given an unknown path when requested then it responds 404", async () => {
    // WHEN
    const response = await app().inject({ method: "GET", url: "/v2/render" });

    // THEN
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      error: { code: "NOT_FOUND", message: "Not found." },
      timestamp: expect.any(String) as unknown,
      path: "/v2/render",
    });
  });
});

describe("authentication", () => {
  it.each([undefined, "Bearer wrong", `Basic ${TOKEN}`, `Bearer ${TOKEN}x`, "Bearer"])(
    "given a configured token and the header %j when calling the API then it responds 401",
    async (authorization) => {
      // WHEN
      const response = await app(renderOk, { token: TOKEN }).inject({
        method: "POST",
        url: "/v1/validate",
        headers: authorization ? { authorization } : {},
        payload: { template: { html: "x" } },
      });

      // THEN
      expect(response.statusCode).toBe(401);
      expect(response.json()).toMatchObject({ error: { code: "UNAUTHENTICATED" } });
      expect(response.headers["www-authenticate"]).toContain("Bearer");
    },
  );

  it("given a configured token and the right bearer token when calling the API then it succeeds", async () => {
    // WHEN
    const response = await app(renderOk, { token: TOKEN }).inject({
      method: "POST",
      url: "/v1/validate",
      headers: { authorization: `Bearer ${TOKEN}` },
      payload: { template: { html: "x" } },
    });

    // THEN
    expect(response.statusCode).toBe(200);
  });

  it("given a configured token when probing health then no token is needed", async () => {
    // WHEN
    const response = await app(renderOk, { token: TOKEN }).inject({
      method: "GET",
      url: "/health/live",
    });

    // THEN
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "UP" });
  });
});

describe("GET /v1/version", () => {
  it("given an exposed version when requested then it is returned", async () => {
    // WHEN
    const response = await app(renderOk, { version: "1.2.3" }).inject("/v1/version");

    // THEN
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ version: "1.2.3" });
  });

  it("given a version that is not exposed when requested then it responds 404", async () => {
    // WHEN
    const response = await app().inject("/v1/version");

    // THEN
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
  });

  it("given a configured token when requested without it then it responds 401", async () => {
    // WHEN
    const response = await app(renderOk, { token: TOKEN, version: "1.2.3" }).inject("/v1/version");

    // THEN
    expect(response.statusCode).toBe(401);
    expect(response.body).not.toContain("1.2.3");
  });
});

describe("health", () => {
  it.each([
    [true, 200, "UP"],
    [false, 503, "DOWN"],
  ])(
    "given ready=%s when probing readiness then it responds %i %s",
    async (ready, status, body) => {
      // WHEN
      const response = await app(renderOk, { ready }).inject({
        method: "GET",
        url: "/health/ready",
      });

      // THEN
      expect(response.statusCode).toBe(status);
      expect(response.json()).toEqual({ status: body });
    },
  );
});
