# Tasks: Lightweight Docker packaging, dual MCP transport, and automated multi-registry publishing

- [x] 1. Container-mode networking and ActivityWatch host-gateway compatibility
  - [x] 1.1 Add explicit `DAYSPLICE_CONTAINER_MODE` opt-in, `assertLoopbackHost({ allowContainerBind })`, `assertLoopbackActivityWatchUrl({ allowContainerGateway })`, `resolveLoopbackProbeHost`, `mcpAllowWriteProposals`, and CJS `process.argv[1]` package-root resolution in `src/server/config.ts`, `src/server/configStore.ts`, and `src/mcp/config.ts`.
  - [x] 1.2 Add `node:http`/`node:https` host-gateway request path sending `Host: 127.0.0.1:<port>` with identical security/timeout/cap invariants in `src/server/activitywatch/adapter.ts` and update `eslint.config.mjs`.
  - [x] 1.3 Wire container-mode validation, wildcard-to-loopback probe resolution, and `--allow-mcp-write-proposals` in `src/cli/registry.ts`, `src/cli/commands/serve.ts`, `src/cli/commands/status.ts`, and `src/cli/commands/config.ts`.

- [x] 2. Loopback-only stateless Streamable HTTP MCP transport (`/mcp`)
  - [x] 2.1 Implement `src/mcp/http.ts` (`createDayspliceMcpHttpHandler` using `WebStandardStreamableHTTPServerTransport`) and export it from `src/mcp/index.ts`.
  - [x] 2.2 Register `/mcp` with strict loopback `Host`, `Origin`/`Sec-Fetch-Site`, Bearer MCP auth, `405 Allow: POST`, `256 KiB` body cap, `no-store`/`nosniff`, and no UI session cookie issuance in `src/server/app.ts`; inject handler from `src/cli/commands/serve.ts`.
  - [x] 2.3 Add unit & integration tests covering container-mode config, ActivityWatch `Host` header rewrite, and real `StreamableHTTPClientTransport` read + write-proposal + security rejection scenarios (`tests/server/container-mode.test.ts`, `tests/mcp/mcp.http.test.ts`, `tests/boundaries/docker-packaging.test.ts`).

- [x] 3. Minimal multi-arch Docker image, bundle pipeline, Compose file, and verification
  - [x] 3.1 Add `scripts/build-bundle.mjs` (validated `dist/client` + single minified `daysplice.cjs` + minimal runtime `package.json`), `.dockerignore`, multi-stage digest-pinned `Dockerfile`, `compose.yaml`, and `npm run build:docker` / `npm run verify:docker` scripts in `package.json`.
  - [x] 3.2 Add `scripts/verify-docker.mjs` verifying non-root UID, absent `npm`/`yarn`/`corepack`, image size, `/api/v1/health`, Web UI + strict Host rejection, ActivityWatch via `host.docker.internal` with loopback `Host` header check, SQLite persistence across restart, `daysplice status --json`, stdio MCP over `docker exec -i`, Streamable HTTP MCP at `/mcp`, write proposals + UI approval + Undo, and graceful `SIGTERM`.
  - [x] 3.3 Run real `npm run build:docker` and `npm run verify:docker` locally and record measured image size (`62.4 MB` compressed content size, non-root `10001:10001`, read-only rootfs).

- [x] 4. Modular multi-registry publishing pipeline, docs, and full review gates
  - [x] 4.1 Add `.github/workflows/publish-docker.yml` with full SHA-pinned actions, PR build+verify, `main`→`nightly`+`sha-<short>`, stable `vX.Y.Z`→`latest`+`X.Y.Z`+`X.Y`, prerelease `vX.Y.Z-*`→`X.Y.Z-*`, dual GHCR + Docker Hub push, SBOM/provenance attestations, and `workflow_call` extensibility.
  - [x] 4.2 Add `docs/DOCKER.md` and update `docs/MCP.md`, `docs/CLI.md`, `docs/STACK.md`, `README.md`, `AGENTS.md`, and `.coderabbit.yaml`.
  - [x] 4.3 Complete independent code & security review, local CodeRabbit CLI review, apply validated fixes, re-run verification, and archive the OpenSpec change.
