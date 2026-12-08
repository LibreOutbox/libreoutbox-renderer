# LibreOutbox Renderer

[![CI](https://github.com/libreoutbox/libreoutbox-renderer/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/libreoutbox/libreoutbox-renderer/actions/workflows/ci.yml)
[![CodeQL](https://github.com/libreoutbox/libreoutbox-renderer/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/libreoutbox/libreoutbox-renderer/actions/workflows/codeql.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/LibreOutbox/libreoutbox-renderer/badge)](https://scorecard.dev/viewer/?uri=github.com/LibreOutbox/libreoutbox-renderer)
[![Release](https://img.shields.io/github/v/release/libreoutbox/libreoutbox-renderer?sort=semver)](https://github.com/libreoutbox/libreoutbox-renderer/releases)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)
[![Node.js 26](https://img.shields.io/badge/node-26-339933?logo=nodedotjs&logoColor=white)](.nvmrc)
[![Conventional Commits](https://img.shields.io/badge/Conventional%20Commits-1.0.0-fe5196?logo=conventionalcommits&logoColor=white)](https://www.conventionalcommits.org)
[![Discord](https://img.shields.io/badge/chat-Discord-5865F2?logo=discord&logoColor=white)](https://discord.gg/GAKrpYvFgD)

The LibreOutbox Renderer is the stateless Handlebars rendering service of
[LibreOutbox](https://github.com/libreoutbox/libreoutbox). The LibreOutbox server never executes
template code: it calls this internal service to validate templates when they are saved and to render
emails in batches, each batch in a fresh, sandboxed child process. Its HTTP API is versioned under
`/v1` and described in [`openapi.yaml`](openapi.yaml).

The product documentation (configuration, security model, operations) lives in the separate
`libreoutbox-docs` repository.

## Prerequisites

- Node.js 26 (the exact version is in [`.nvmrc`](.nvmrc)) with npm 11.10 or later.

## Run locally

```sh
npm ci
npm run dev
```

`npm run dev` runs the TypeScript sources directly and restarts on changes. The renderer listens on
<http://localhost:8090>, the LibreOutbox server's default renderer URL, so a server started with its
`local` profile uses it without further configuration.

## Container image

Releases are published to the GitHub Container Registry for `linux/amd64` and `linux/arm64`:

```sh
docker pull ghcr.io/libreoutbox/libreoutbox-renderer:1
```

Images are signed and carry build provenance and an SBOM; [SECURITY.md](SECURITY.md) shows how to
verify them. [`compose.yaml`](compose.yaml) is an example deployment with a read-only file system, no
capabilities and no published ports:

```sh
docker compose up -d --build
docker compose exec backend curl -s http://renderer:8090/health/ready
```

## Test

```sh
npm test          # Vitest once
npm run check     # formatting, lint, type check, OpenAPI drift check and tests with coverage
```

## Contributing and community

- [Contributing guide](CONTRIBUTING.md) and the development rules in [AGENTS.md](AGENTS.md)
- [Code of Conduct](CODE_OF_CONDUCT.md), [Governance](GOVERNANCE.md), [Support](SUPPORT.md)
- [Security policy](SECURITY.md): report vulnerabilities privately
- [Trademark policy](TRADEMARKS.md) and the [Contributor License Agreement](legal/CLA.md)

## License

The LibreOutbox Renderer is licensed under the [GNU Affero General Public License v3.0](LICENSE).
