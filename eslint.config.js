import js from "@eslint/js";
import prettier from "eslint-config-prettier/flat";
import { importX } from "eslint-plugin-import-x";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

/**
 * Process boundaries (see AGENTS.md): the HTTP process never loads the template engine, and the
 * engine never depends on the HTTP server, the pool or telemetry exporters.
 */
const boundaryZones = [
  {
    target: ["./src/http", "./src/pool", "./src/config", "./src/main.ts", "./src/server.ts"],
    from: ["./src/engine", "./src/worker"],
    message: "The HTTP process must never load the template engine; send a job to the pool.",
  },
  {
    target: ["./src/engine", "./src/worker"],
    from: ["./src/http", "./src/pool", "./src/telemetry", "./src/config"],
    message:
      "Render processes stay minimal: no HTTP, pool, telemetry or environment configuration.",
  },
  {
    target: "./src/shared",
    from: ["./src/http", "./src/pool", "./src/engine", "./src/worker", "./src/telemetry"],
    message: "Shared code must not depend on other modules.",
  },
];

export default defineConfig([
  js.configs.recommended,
  {
    files: ["**/*.ts"],
    extends: [tseslint.configs.strictTypeChecked, tseslint.configs.stylisticTypeChecked],
    plugins: { "import-x": importX },
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", ignoreRestSiblings: true },
      ],
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      "@typescript-eslint/consistent-type-imports": [
        "error",
        { fixStyle: "separate-type-imports" },
      ],
      "@typescript-eslint/consistent-type-definitions": ["error", "interface"],
      curly: ["error", "all"],
      eqeqeq: ["error", "always"],
      "no-console": "error",
      "no-eval": "error",
      "no-new-func": "error",
      "import-x/no-restricted-paths": ["error", { zones: boundaryZones }],
      "import-x/no-cycle": "error",
      "import-x/no-duplicates": "error",
    },
  },
  {
    files: ["**/*.test.ts", "test/**/*.ts", "scripts/**/*.ts"],
    rules: {
      "@typescript-eslint/no-non-null-assertion": "off",
      "@typescript-eslint/unbound-method": "off",
      "no-console": "off",
    },
  },
  {
    files: ["**/*.{js,mjs,cjs}"],
    extends: [tseslint.configs.disableTypeChecked],
  },
  prettier,
  globalIgnores(["dist/**", "coverage/**", "node_modules/**"]),
]);
