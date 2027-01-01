# Change: Lightweight Docker packaging, container networking, dual MCP transport, and automated multi-registry publishing

## Why

People who want to run Daysplice with one command should not have to install Node.js 26, build the repository, or juggle separate processes for the web UI, API, SQLite storage, and MCP access. At the same time, some external AI clients connect over stdio while others require a Streamable HTTP MCP endpoint. Shipping a minimal multi-arch container image (`linux/amd64`, `linux/arm64`) with both stdio (`docker exec -i`) and loopback-only Streamable HTTP (`/mcp`) MCP support—published consistently to Docker Hub (`devmarkpro/daysplice`) and GitHub Container Registry (`ghcr.io/devmarkpro/daysplice`) through a modular CI/CD pipeline—gives users a single `docker run` experience while keeping Daysplice's privacy, loopback, redaction, and human-in-the-loop approval boundaries intact.

## What Changes

- **Explicit container-mode networking (`src/server/config.ts`, `src/server/configStore.ts`, `src/server/activitywatch/adapter.ts`, `src/cli/commands/{serve,status,config}.ts`)**:
  - Keep native loopback-only defaults unchanged (`127.0.0.1`, `localhost`, `::1` only).
  - Add an explicit `DAYSPLICE_CONTAINER_MODE=true` opt-in (set inside the container image) permitting wildcard container bind addresses (`0.0.0.0`, `::`) for Docker port publishing (`-p 127.0.0.1:43110:43110`) and container host-gateway aliases (`host.docker.internal`, `host.containers.internal`) for read-only ActivityWatch access.
  - Require loopback-only host port publishing (`-p 127.0.0.1:43110:43110`, or `DAYSPLICE_HOST=127.0.0.1` with `--network=host`) for network isolation when binding to a container wildcard address, and keep Fastify's HTTP `Host` and `Origin` header validation strictly loopback-only (`127.0.0.1`, `localhost`, `::1`) even in container mode to guard against DNS rebinding and non-loopback browser origins.
  - Send `Host: 127.0.0.1:<port>` over `node:http`/`node:https` inside `src/server/activitywatch/adapter.ts` when connecting through a container host-gateway alias so host ActivityWatch (`aw-server` and `aw-server-rust` DNS-rebinding host checks) accepts container reads without ActivityWatch reconfiguration.
  - Map wildcard bind hosts (`0.0.0.0`, `::`) to loopback (`127.0.0.1`, `::1`) when probing local status or calling internal loopback endpoints.
- **Loopback-only Streamable HTTP MCP transport alongside stdio (`src/mcp/http.ts`, `src/mcp/index.ts`, `src/server/app.ts`, `src/cli/commands/serve.ts`, `src/cli/registry.ts`)**:
  - Add a stateless Web Standard Streamable HTTP MCP handler in `src/mcp/http.ts` (`WebStandardStreamableHTTPServerTransport` with `sessionIdGenerator: undefined`, `enableJsonResponse: true`) reusing `createDayspliceMcpServer` and `createDayspliceMcpApiClient`.
  - Inject the handler into `src/server/app.ts` at `/mcp` via a pure Web Standard interface on `CreateAppOptions` so `src/server/` never imports `@modelcontextprotocol/*` or `src/mcp/`, and `src/mcp/` never imports Fastify or SQLite.
  - Enforce strict loopback `Host`, `Sec-Fetch-Site`/same-origin `Origin`, Bearer MCP token authentication (`401`/`403`), autopilot-token rejection (`403`), `405 Allow: POST` on non-`POST` methods (no SPA fallback or UI session cookie), `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `256 KiB` body cap, default read-only mode, and opt-in write proposals (`--allow-mcp-write-proposals` / `DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS=true`, still requiring UI approval).
- **Minimal multi-arch Docker image, bundle script, Compose file, and end-to-end Docker verification (`scripts/build-bundle.mjs`, `scripts/verify-docker.mjs`, `Dockerfile`, `.dockerignore`, `compose.yaml`, `package.json`)**:
  - Bundle `src/cli/main.ts` into a single minified `daysplice.cjs` plus validated `dist/client` assets (no `.map` files, symlinks, personal data, or runtime `node_modules`), running on digest-pinned `alpine:3.25` with ONLY `/usr/local/bin/node`, `libstdc++.so.6`, `libgcc_s.so.1`, and `libatomic.so.1` copied from digest-pinned `node:26.15.0-alpine` (reusing Alpine's bundled `/etc/ssl/certs/ca-certificates.crt` and Node 26's built-in ICU IANA timezones with zero `apk add` network calls) under non-root UID/GID `10001`.
  - Add `npm run build:docker` and `npm run verify:docker` exercising UI, strict Host rejection, ActivityWatch via `host.docker.internal`, SQLite persistence across restarts, `daysplice status`, real stdio MCP via `docker exec -i`, real Streamable HTTP MCP at `/mcp`, write-proposal UI approval + Undo, and graceful `SIGTERM` exit.
- **Modular, extendable multi-registry publishing workflow (`.github/workflows/publish-docker.yml`)**:
  - Publish multi-arch images (`linux/amd64`, `linux/arm64`) with consistent tags: `main` → `nightly` + `sha-<short>`; stable `vX.Y.Z` → `latest`, `X.Y.Z`, `X.Y`; prerelease `vX.Y.Z-*` → `X.Y.Z-*` (never moving `latest`).
  - Push to `ghcr.io/devmarkpro/daysplice` automatically via `GITHUB_TOKEN` and to `docker.io/devmarkpro/daysplice` when `DOCKERHUB_TOKEN` is configured, with full SHA-pinned actions, tag-vs-`package.json` validation, SBOM/provenance attestations, PR build+verify without pushing, and `workflow_call` support so future publishers (npm, Homebrew) compose cleanly without workflow conflicts.
- **Documentation & boundary rules (`docs/DOCKER.md`, `docs/MCP.md`, `docs/CLI.md`, `docs/STACK.md`, `README.md`, `AGENTS.md`, `.coderabbit.yaml`, `eslint.config.mjs`)**.

## Impact

- Gives end users one copy-paste `docker run` (or `docker compose up -d`) for Web UI, API, SQLite persistence, and both stdio and Streamable HTTP MCP.
- Preserves 100% backward compatibility for native `npm run dev`, `npm run build`, `npm start`, `daysplice serve`, `daysplice mcp serve`, and Node 26 SEA executables.
- Keeps publishing modular so parallel npm publishing and future Homebrew/desktop publishers remain cleanly decoupled.
