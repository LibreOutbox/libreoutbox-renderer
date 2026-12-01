# syntax=docker/dockerfile:1.7
# LibreOutbox Renderer: production image.
#
# Runtime base: Google distroless Node.js 26 (Debian 13), nonroot variant. It contains Node.js, glibc,
# CA certificates and tzdata, but no shell, package manager or coreutils. The renderer spawns render
# processes with process.execPath directly (never through a shell), so it needs nothing else.

ARG BUILD_IMAGE=node:26.14.0-alpine3.25@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb
ARG RUNTIME_IMAGE=gcr.io/distroless/nodejs26-debian13:nonroot@sha256:856db4bb580bcae43603aeba041fb63ed778add6d65a48a09dcdf6005a271b2c

FROM ${BUILD_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# Production dependencies only; dependency lifecycle scripts never run. All dependencies are pure
# JavaScript, so modules installed on Alpine run unchanged on the glibc-based runtime image.
FROM ${BUILD_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM ${RUNTIME_IMAGE}
# Set by the release workflow.
ARG VERSION=0.0.0-dev
ARG REVISION=unknown
LABEL org.opencontainers.image.title="LibreOutbox Renderer" \
      org.opencontainers.image.description="Stateless Handlebars rendering service for LibreOutbox" \
      org.opencontainers.image.source="https://github.com/libreoutbox/libreoutbox-renderer" \
      org.opencontainers.image.url="https://libreoutbox.com" \
      org.opencontainers.image.licenses="AGPL-3.0-only" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}"

ENV NODE_ENV=production \
    LIBREOUTBOX_RENDERER_PORT=8090

WORKDIR /app
# Root-owned and read-only for the runtime user (65532): nothing in the image is writable by the
# service, so it also runs with a read-only root file system.
COPY package.json ./
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist

USER 65532:65532
EXPOSE 8090

# Exec form needs no shell. Orchestrators should prefer HTTP probes (see README).
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["/nodejs/bin/node", "/app/dist/healthcheck.js"]

ENTRYPOINT ["/nodejs/bin/node"]
CMD ["--import", "/app/dist/telemetry/register.js", "/app/dist/main.js"]
