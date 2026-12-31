# sea-packaging Specification

## Purpose

Package the `daysplice` CLI, local Fastify service, built web UI assets, and stdio MCP server into self-contained Node 26 SEA executables that run without Node.js or npm installed while preserving all security, storage, UI session, and MCP boundaries.

## ADDED Requirements

### Requirement: In-memory embedded web UI serving from `node:sea`
When running inside a Node 26 SEA (or with an injected `EmbeddedClientStore`) with `serveClient: true`, `src/server/app.ts` SHALL serve built `dist/client` assets directly from validated in-memory `node:sea` assets without writing temporary files to disk, preserving MIME types, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, `HEAD` and `405` handling, SPA HTML fallback (`/`, `/demo`, `/design`), `HttpOnly SameSite=Strict` UI session cookie issuance, and path-traversal rejection.

#### Scenario: Serving embedded assets, SPA routes, session cookies, and rejecting traversal without disk files
- **WHEN** `createApp` runs with an `EmbeddedClientStore` (or `sea.isSea() === true`) and receives requests for `/`, `/demo`, `/design`, `/assets/*.js`, `HEAD /`, `POST /assets/*.js`, and `/..%2fpackage.json`
- **THEN** `/`, `/demo`, and `/design` return `200` `text/html; charset=utf-8` with `X-Content-Type-Options: nosniff` and issue an `HttpOnly; SameSite=Strict` UI session cookie on top-level document navigation, `/assets/*.js` returns `200` `text/javascript; charset=utf-8`, `POST` to an asset returns `405` with `Allow: GET, HEAD`, and traversal/unknown paths return `404` without touching disk

### Requirement: Reproducible Node 26 SEA build pipeline and zero-Node verification
The repository SHALL provide `npm run build:sea` (`scripts/build-sea.mjs`) bundling the CLI/server/MCP entrypoint with existing tooling and embedding `dist/client` assets, manifest, and version metadata via `node --build-sea` (with macOS ad-hoc `codesign` and `.sha256` output), plus `npm run verify:sea` (`scripts/verify-sea.mjs`) verifying the built binary with `node` removed from `PATH`.

#### Scenario: Building and verifying the standalone executable with zero Node on PATH
- **WHEN** `npm run build:sea` builds `dist/sea/daysplice` and `npm run verify:sea` executes the standalone binary with an empty `PATH` (no `node` executable reachable) against synthetic ActivityWatch data
- **THEN** `--help`, `--version`, `config show --json`, `completion zsh|bash|fish`, `mcp token create --write-token-file ... --register`, `serve` (serving embedded `/`, `/demo`, `/design`, `/assets/*`, `/api/v1/*`, and authenticated SQLite UI edits), `status --json`, and real stdio `mcp serve` all succeed, and `serve` exits with code `0` on `SIGTERM` on POSIX (and terminates cleanly on Windows)

### Requirement: Cross-platform GitHub Actions binary release workflow
The repository SHALL provide `.github/workflows/release-binaries.yml` building, verifying (`npm run verify:sea`), archiving, and generating `SHA256SUMS.txt` for `macos-arm64`, `macos-x64`, `linux-x64`, and `windows-x64` executables on `v*` tag pushes and manual dispatch with minimal job permissions and safe environment-variable handling.

#### Scenario: Reviewing release workflow targets, verification gates, and checksum publication
- **WHEN** `.github/workflows/release-binaries.yml` runs on a `v*` tag or manual dispatch
- **THEN** each platform target builds via `npm run build:sea`, runs `npm run verify:sea`, archives the executable, and the release job aggregates `SHA256SUMS.txt` and attaches verified artifacts with least-privilege permissions
