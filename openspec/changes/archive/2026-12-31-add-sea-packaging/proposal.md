# Change: Build self-contained zero-Node Daysplice executables with Node 26 SEA (#57)

## Why
Users currently need Node.js 26 LTS and npm installed to build and run the `daysplice` CLI, local Fastify web UI, and stdio MCP server. Packaging Daysplice into a single self-contained executable using Node 26's built-in Single Executable Application (`node --build-sea`) lets end users download one binary per platform and run the dashboard, SQLite storage, shell completions, and MCP server with zero Node.js installation required.

## What Changes
- **Embedded web UI asset serving (`src/server/embeddedClient.ts`, `src/server/app.ts`, `src/server/config.ts`, `src/mcp/config.ts`)**:
  - Add an immutable, manifest-validated in-memory `EmbeddedClientStore` backed by `node:sea` (`daysplice:client-manifest.json`, `daysplice:metadata.json`, `daysplice:client/*`).
  - Serve embedded `dist/client` assets directly from `node:sea` inside `src/server/app.ts` when `sea.isSea()` is true (or injected in tests), preserving MIME types, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, `HEAD` handling, `405` on unsupported methods, SPA HTML fallback (`/`, `/demo`, `/design`), and `HttpOnly SameSite=Strict` UI session cookie issuance without writing temporary files to disk.
  - Read packaged app version from `node:sea` `daysplice:metadata.json` when running as SEA and guard `fileURLToPath(import.meta.url)` for bundled CJS execution.
- **Reproducible SEA build & zero-Node verification (`scripts/build-sea.mjs`, `scripts/verify-sea.mjs`, `package.json`, `eslint.config.mjs`)**:
  - Add `npm run build:sea` bundling `src/cli/main.ts` with existing `vite` (`devDependency`, zero new dependencies) into a single CJS entrypoint, embedding deterministic `dist/client` assets + manifest via `node --build-sea`, ad-hoc signing macOS binaries (`codesign --sign - --force`), setting `0755`, and writing a `.sha256` checksum.
  - Add `npm run verify:sea` (`scripts/verify-sea.mjs`) verifying the built executable with `node` removed from `PATH` across `--help`, `--version`, `config show`, `completion`, `mcp token create`, `serve` (`/`, `/demo`, `/design`, `/assets/*`, path traversal `404`, `/api/v1/*`, authenticated SQLite UI edit), `status`, and real stdio `mcp serve`.
- **Cross-platform release workflow & docs (`.github/workflows/release-binaries.yml`, `docs/CLI.md`, `docs/STACK.md`, `README.md`, `AGENTS.md`)**:
  - Add `.github/workflows/release-binaries.yml` building and verifying tagged binaries for macOS (`arm64`, `x64`), Linux (`x64`), and Windows (`x64`) with `SHA256SUMS.txt`.
  - Document standalone binary installation, macOS ad-hoc signing notes, and measured SEA tradeoffs (~139 MB runtime-sized executable) in `docs/CLI.md`, `docs/STACK.md`, `README.md`, and `AGENTS.md`.

## Impact
- Closes #57 and completes Milestone `07 · Standalone CLI & packaging` (#54–#57).
- Preserves full backward compatibility with `npm run dev`, `npm run build`, `npm start`, `npm run mcp`, and non-SEA CLI execution.
