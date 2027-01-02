# syntax=docker/dockerfile:1.7

# Pinned multi-arch OCI digests matching .node-version (Node 26.15.0 on Alpine 3.25).
# Update these digests together with .node-version when upgrading Node.js.
ARG NODE_IMAGE=node:26.15.0-alpine@sha256:df75aada7d777a1df91caffb68473c444bd6c9704280d878e6d66b4f638a58d3
ARG ALPINE_IMAGE=alpine:3.25@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e

# Stage 1: Build Vite web client and single-file CJS CLI/server/MCP bundle on native build host
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS builder

WORKDIR /build

ARG NPM_CONFIG_REGISTRY
COPY package.json package-lock.json ./
RUN --mount=type=secret,id=extra_ca_cert,target=/run/secrets/extra_ca_cert,required=false \
    --mount=type=cache,target=/root/.npm \
    if [ -f /run/secrets/extra_ca_cert ]; then \
      export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca_cert; \
    fi && \
    npm ci --ignore-scripts

COPY index.html vite.config.ts tsconfig*.json ./
COPY public ./public
COPY fixtures ./fixtures
COPY src ./src
COPY scripts/lib/packaging.mjs ./scripts/lib/packaging.mjs
COPY scripts/build-bundle.mjs ./scripts/build-bundle.mjs

RUN npm run build:client && node scripts/build-bundle.mjs

# Stage 2: Extract only the target-architecture Node 26 runtime binary (no npm/yarn/corepack/headers)
FROM ${NODE_IMAGE} AS node-runtime

# Stage 3: Minimal Alpine runtime with non-root user, Node 26 runtime libs, and CA roots (zero apk network calls)
FROM ${ALPINE_IMAGE} AS runtime

ARG APP_VERSION=0.1.0
ARG VCS_REF=unknown
ARG BUILD_DATE=unknown

LABEL org.opencontainers.image.title="Daysplice" \
      org.opencontainers.image.description="Local-first ActivityWatch timeline review, editing, visual reports, and dual-transport MCP server." \
      org.opencontainers.image.url="https://github.com/devmarkpro/daysplice" \
      org.opencontainers.image.source="https://github.com/devmarkpro/daysplice" \
      org.opencontainers.image.documentation="https://github.com/devmarkpro/daysplice/blob/main/docs/reference/docker.md" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${VCS_REF}" \
      org.opencontainers.image.created="${BUILD_DATE}"

RUN addgroup -g 10001 -S daysplice \
 && adduser -u 10001 -S -G daysplice -h /data -s /sbin/nologin daysplice \
 && install -d -m 0700 -o 10001 -g 10001 /data \
 && printf '#!/bin/sh\nexec /usr/local/bin/node /app/daysplice.cjs "$@"\n' > /usr/local/bin/daysplice \
 && chmod 0755 /usr/local/bin/daysplice

COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=node-runtime /usr/lib/libstdc++.so.6 /usr/lib/libstdc++.so.6
COPY --from=node-runtime /usr/lib/libgcc_s.so.1 /usr/lib/libgcc_s.so.1
COPY --from=node-runtime /usr/lib/libatomic.so.1 /usr/lib/libatomic.so.1
COPY --from=builder /build/dist/bundle/daysplice.cjs /app/daysplice.cjs
COPY --from=builder /build/dist/bundle/package.json /app/package.json
COPY --from=builder /build/dist/bundle/client /app/client

WORKDIR /app

ENV NODE_ENV=production \
    DAYSPLICE_CONTAINER_MODE=true \
    DAYSPLICE_HOST=0.0.0.0 \
    DAYSPLICE_PORT=43110 \
    DAYSPLICE_DATA_DIR=/data \
    DAYSPLICE_CLIENT_DIST_DIR=/app/client \
    DAYSPLICE_AW_URL=http://host.docker.internal:5600

EXPOSE 43110
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["/usr/local/bin/node", "-e", "fetch('http://127.0.0.1:' + (process.env.DAYSPLICE_PORT || '43110') + '/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

USER 10001:10001

ENTRYPOINT ["/usr/local/bin/node", "/app/daysplice.cjs"]
CMD ["serve"]
