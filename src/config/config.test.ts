import { describe, expect, it } from "vitest";

import { ConfigError, loadConfig } from "./config.ts";

describe("loadConfig", () => {
  it("given an empty environment when loaded then safe defaults are used", () => {
    // WHEN
    const config = loadConfig({}, 4);

    // THEN
    expect(config).toMatchObject({
      host: "0.0.0.0",
      port: 8090,
      token: undefined,
      maxBodyBytes: 16 * 1024 * 1024,
      maxBatchItems: 1000,
      pool: { maxConcurrency: 4, warmProcesses: 4, maxQueue: 16, batchTimeoutMs: 10_000 },
      limits: { maxNestingDepth: 20, maxPartialDepth: 5, maxSubjectOutputChars: 2048 },
    });
  });

  it("given overrides when loaded then they are parsed as integers", () => {
    // GIVEN
    const env = {
      LIBREOUTBOX_RENDERER_PORT: "9000",
      LIBREOUTBOX_RENDERER_TOKEN: "t".repeat(40),
      LIBREOUTBOX_RENDERER_MAX_CONCURRENCY: "8",
      LIBREOUTBOX_RENDERER_MAX_ITERATIONS: "5000",
    };

    // WHEN
    const config = loadConfig(env, 2);

    // THEN
    expect(config.port).toBe(9000);
    expect(config.token).toHaveLength(40);
    expect(config.pool.maxConcurrency).toBe(8);
    expect(config.limits.maxIterations).toBe(5000);
  });

  it.each([
    [undefined, true],
    ["", true],
    ["true", true],
    ["false", false],
  ])("given version enabled %j when loaded then it is %s", (value, expected) => {
    // WHEN
    const config = loadConfig({ LIBREOUTBOX_RENDERER_VERSION_ENABLED: value }, 2);

    // THEN
    expect(config.versionEnabled).toBe(expected);
  });

  it("given an unknown version switch when loaded then it fails", () => {
    // WHEN
    const load = () => loadConfig({ LIBREOUTBOX_RENDERER_VERSION_ENABLED: "no" }, 2);

    // THEN
    expect(load).toThrow(ConfigError);
  });

  it("given empty variables when loaded then they count as unset", () => {
    // GIVEN
    const env = { LIBREOUTBOX_RENDERER_TOKEN: "", LIBREOUTBOX_RENDERER_PORT: "" };

    // WHEN
    const config = loadConfig(env, 2);

    // THEN
    expect(config.token).toBeUndefined();
    expect(config.port).toBe(8090);
  });

  it.each([
    [{ LIBREOUTBOX_RENDERER_PORT: "70000" }, "LIBREOUTBOX_RENDERER_PORT"],
    [{ LIBREOUTBOX_RENDERER_PORT: "abc" }, "LIBREOUTBOX_RENDERER_PORT"],
    [{ LIBREOUTBOX_RENDERER_TOKEN: "short" }, "LIBREOUTBOX_RENDERER_TOKEN"],
    [{ LIBREOUTBOX_RENDERER_LOG_LEVEL: "loud" }, "LIBREOUTBOX_RENDERER_LOG_LEVEL"],
    [{ LIBREOUTBOX_RENDERER_MAX_NESTING_DEPTH: "0" }, "LIBREOUTBOX_RENDERER_MAX_NESTING_DEPTH"],
    [{ LIBREOUTBOX_RENDERER_WARM_PROCESSES: "100" }, "LIBREOUTBOX_RENDERER_WARM_PROCESSES"],
  ])("given the invalid environment %j when loaded then it names %s", (env, variable) => {
    // WHEN
    const load = () => loadConfig(env, 2);

    // THEN
    expect(load).toThrow(ConfigError);
    expect(load).toThrow(variable);
  });

  it("given an invalid token when loaded then the error does not echo the value", () => {
    // WHEN
    const load = () => loadConfig({ LIBREOUTBOX_RENDERER_TOKEN: "secret-value" }, 2);

    // THEN
    expect(load).toThrow(ConfigError);
    expect(load).not.toThrow("secret-value");
  });
});
