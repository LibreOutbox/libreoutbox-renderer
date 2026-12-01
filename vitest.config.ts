import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    restoreMocks: true,
    unstubEnvs: true,
    testTimeout: 20_000,
    hookTimeout: 20_000,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: [
        "src/**/*.test.ts",
        // Process entry points are exercised by the integration tests in real child processes,
        // where V8 coverage of the test runner cannot see them.
        "src/main.ts",
        "src/worker/main.ts",
        "src/telemetry/register.ts",
        "src/healthcheck.ts",
      ],
      reporter: ["text-summary", "text", "html", "lcov"],
      thresholds: {
        lines: 80,
        statements: 80,
        functions: 80,
        branches: 70,
      },
    },
  },
});
