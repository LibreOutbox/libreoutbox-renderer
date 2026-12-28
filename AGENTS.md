# LibreOutbox Renderer: agent and contributor rules

`libreoutbox-renderer` is the stateless, internal Handlebars rendering service of LibreOutbox. The
backend never executes template code: it calls this service to validate templates when they are saved
and to render emails in batches. It is a standalone project: keep code, examples, dependencies and
documentation independent of any other application. The backend talks to it only through the HTTP API
in `openapi.yaml`.

## Local development commands

Nothing is installed on the host. Every Node, npm, Vitest, ESLint and Prettier command runs inside the
pinned Node image (see `Dockerfile` for the exact tag). The npm cache lives in a named volume. Give
containers a memory limit; the build machine is shared.

```sh
# Shorthand used below
alias lo-node='docker run --rm -it --memory=2g -v "$PWD":/app -w /app -v libreoutbox-npm-cache:/root/.npm node:26.14.0-alpine3.25'

lo-node npm ci                 # install exactly what package-lock.json pins
lo-node npm run check          # format:check + lint + typecheck + openapi:check + test:coverage
lo-node npm run lint:fix       # ESLint autofix
lo-node npm run format         # Prettier write
lo-node npm test               # Vitest once
lo-node npm run bench          # renders/sec benchmark (record results in the pull request)
docker build -t libreoutbox-renderer .
```

- Run one heavy command (install, build, coverage, benchmark) at a time.
- `.npmrc` enforces `ignore-scripts`, `engine-strict`, `save-exact` and a 7-day `min-release-age`. Do not
  weaken these. Before adding a dependency check its maintenance, licence, size and weekly downloads,
  prefer the Node standard library, and record the reason in the pull request. Runtime dependencies are
  part of the attack surface of a sandbox: keep them few.

## Architecture and folder structure

```
src/
  config/       Typed, validated configuration (zod) read once from environment variables.
  http/         Fastify server: routes, JSON schemas, auth, error mapping. Never compiles templates.
  pool/         Pre-warmed pool of single-use render processes (spawn, lease, timeout, kill).
  engine/       Template analysis, compilation, helpers, rendering, HTML post-processing. Runs only
                inside render processes (and unit tests).
  worker/       Entry point of a render process: receive one job over IPC, run it, reply, exit.
  telemetry/    Logging (pino, ECS), OpenTelemetry bootstrap and metrics.
  shared/       Types and constants shared by the HTTP side and the engine (no runtime dependencies).
```

- Dependency direction: `http` → `pool` → `shared`; `worker` → `engine` → `shared`. The HTTP process must
  never import `engine` (ESLint enforces it). The only path from a request to Handlebars is a job sent to
  a render process.
- Keep files small and single-purpose; pure logic (analysis, limits, URL checks) is plain functions with
  tests next to them. Small methods with one responsibility.
- `openapi.yaml` is generated from the route schemas (`npm run openapi`); `npm run check` fails when it is
  stale. Keep the route schemas (descriptions and examples) complete, because `openapi.yaml` is the
  contract. API changes are additive within `/v1`. Product documentation lives in the separate
  libreoutbox-docs repository, not here.

## Security

Templates are untrusted programs written by workspace users, and render data is untrusted input from
contacts and events. Handlebars alone is not a sandbox (see the Handlebars security guide). Every rule
below is defence in depth; never weaken one because another exists.

- Compile with `strict: true` and `knownHelpersOnly: true`, using an isolated `Handlebars.create()`
  environment with the fixed helper set in `src/engine/helpers`. Never register `helperMissing`, never
  set `allowProtoPropertiesByDefault`, `allowProtoMethodsByDefault`, `allowedProtoProperties` or
  `allowedProtoMethods`, and never accept or compile an AST or precompiled template from a request.
- No helper returns `SafeString` or unescaped HTML. Helpers validate their arguments, have bounded
  options and never touch the file system, network, environment, timers or processes.
- Reject triple-stash `{{{ }}}`, `{{& }}`, decorators (`{{* }}`, `{{#* }}`), dynamic partials, unknown
  helpers and prototype-related path segments at validation time, with stable error codes.
- Partials come only from the request. Missing partials, cycles and partial depth beyond the limit are
  validation errors.
- HTML part: escaped output; no template output inside `<script>`, `<style>`, `on*` event handler
  attributes, `style`/`srcdoc` attributes, tag or attribute names, or unquoted attribute values.
  Subject, preheader and text are plain text and are not HTML-escaped.
- Rendered HTML is post-processed with a real HTML parser: URL attributes keep only `https`, `http`,
  `mailto` and `tel` URLs (and scheme-less relative URLs); anything else is removed. Active content is
  removed too, including markup the template itself contains: `<script>`, `<iframe>`, frames,
  embedded objects, `<base>`, refresh `<meta>` tags, SVG animation elements, `on*` event handler and
  `srcdoc` attributes. Email clients do not run scripts; a browser showing a preview could.
- Enforce every limit (template size, nesting depth, partial depth, request and data size, JSON depth,
  array lengths, loop iterations, output size, batch timeout, process memory). Limits are typed
  configuration with safe defaults; never remove one.
- Every job runs in a fresh child process that handles exactly one job and exits, started with
  `--permission` (read-only access to the application directory, no writes, child processes, workers,
  addons, WASI or network), `--max-old-space-size` and a minimal environment (no secrets). The parent
  kills it on timeout.
- Never log template source, partials, render data, rendered output or tokens. Log codes, counts,
  sizes and durations only. Error messages returned to the backend must not echo data values.
- Authentication is off by default (internal network only). When `LIBREOUTBOX_RENDERER_TOKEN` is set,
  every `/v1` request needs it as a bearer token, compared in constant time.
- `GET /v1/version` is the only response that names the running version; it does not exist when
  `LIBREOUTBOX_RENDERER_VERSION_ENABLED` is `false`. Never add the version to health or error responses.
- Tests replay known Handlebars exploits (prototype pollution, RCE gadgets such as CVE-2019-19919,
  CVE-2021-23369, CVE-2021-23383). Add a regression test for every new advisory.

## Performance

LibreOutbox sends thousands of emails per second across many tenants, so the renderer must render
thousands of emails per second when scaled horizontally and must never be a single point of failure.

- Stateless replicas only: no in-process state that outlives a request, no sticky sessions, no shared
  disk. Any replica can serve any request; scale by adding replicas.
- Batch everything: one template, many recipients per request; compile once per batch, never per item.
- Keep process start-up off the critical path with the pre-warmed pool; bound concurrency per replica to
  the available CPUs and reject excess work quickly with `503 RENDERER_BUSY` and `Retry-After`
  (backpressure) instead of queueing without limit.
- Keep the hot path lean: no per-item recompilation, no repeated parsing that can be done once per
  batch, bounded caches (for example `Intl` formatters) that live only as long as the render process.
- Measure instead of guessing: `npm run bench` reports renders per second for a typical email in a
  batch of 500; record results and assumptions in the pull request or in a code comment next to the
  benchmark when the hot path changes.

## Implementation rules

- TypeScript is strict with `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` and
  `erasableSyntaxOnly` (sources run directly on Node with type stripping in tests and child processes).
  Do not use `any`, non-null assertions or `@ts-ignore`; narrow with type guards or zod.
- Relative imports use the `.ts` extension; `tsc` rewrites them to `.js` in `dist/`.
- Validate every request with Fastify JSON schemas (`additionalProperties: false`, size and count
  limits); no type coercion and no silent removal of unknown fields.
- Errors use the backend's envelope `{"error": {"code", "message", "fields"?, "templateErrors"?},
"timestamp", "path", "traceId"?}` with stable codes from `src/shared/error-codes.ts`. Clients branch
  on `error.code`, never on `message`.
- Use explicit braces with bodies on separate lines, and blank lines between logical steps.

## Testing

- Vitest. Unit tests live next to the code as `<module>.test.ts`; integration tests that start real
  render processes and the HTTP server live in `test/integration`.
- Test names describe behaviour: `given <state> when <action> then <outcome>`. Structure each test with
  exact `// GIVEN`, `// WHEN`, `// THEN` comments (no trailing prose) and a blank line before each stage
  that follows code. Use `// WHEN` + `// THEN` alone when there is no setup.
- Test validation, limits and failure paths, not only the happy path. Use `it.each` for tables of cases
  (exploit payloads, unsafe contexts, URL schemes).
- Coverage is enforced at 80% lines and statements and 70% branches (`npm run test:coverage`).

## Formatting and linting

- Prettier formats everything; ESLint (flat config, typescript-eslint strict type-checked rules,
  `curly`, `eqeqeq`, import boundaries) lints it. Run `npm run format` and `npm run lint:fix` before
  `npm run check`. `npm run check` must pass before every commit.

## Git commits

- Use Conventional Commits (`feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `build:`, `ci:`, `chore:`).
  Commit meaningful, working increments only.
- Do not add `Co-Authored-By` trailers or other AI attribution lines to commit messages.
- The project follows SemVer from `1.0.0`; release-please derives versions from the commits. A breaking
  API change needs a new major version and a new path prefix (`/v2`). `feat`, `fix` and `build` commits
  open a release pull request, so use `build` only for changes to what ships (runtime dependencies, the
  image) and `chore` for tooling.
