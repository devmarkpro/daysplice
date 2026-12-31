# Tasks: Build self-contained zero-Node Daysplice executables with Node 26 SEA (#57)

- [x] 1. Embedded SEA client asset store, version metadata, and Fastify integration
  - [x] 1.1 Add `src/server/embeddedClient.ts` (`EmbeddedClientStore`, strict manifest validation, MIME lookup, traversal-safe exact lookup, `loadSeaEmbeddedClient`, `readSeaEmbeddedVersion`).
  - [x] 1.2 Integrate `embeddedClient` into `src/server/app.ts` (`CreateAppOptions.embeddedClient`, `GET`/`HEAD`/`405` asset routes, SPA fallback for `/`, `/demo`, `/design`, `X-Content-Type-Options: nosniff`, `HttpOnly SameSite=Strict` UI session cookie issuance, zero disk writes).
  - [x] 1.3 Update `src/server/config.ts` and `src/mcp/config.ts` to read packaged version from `node:sea` metadata when running as SEA and safely guard `fileURLToPath(import.meta.url)` for bundled CJS execution; expose `embeddedClientAssets` in `src/cli/commands/config.ts`.

- [x] 2. Reproducible SEA build pipeline, zero-Node verification script, and release workflow
  - [x] 2.1 Add `scripts/build-sea.mjs` and wire `npm run build:sea` in `package.json` (Vite SSR CJS bundle, deterministic `dist/client` manifest + metadata, `node --build-sea`, macOS ad-hoc `codesign --sign - --force`, `0755`, `.sha256` checksum).
  - [x] 2.2 Add `scripts/verify-sea.mjs` and wire `npm run verify:sea` in `package.json` verifying the built executable with `node` absent from `PATH` across all CLI commands, embedded UI routes, path-traversal rejection, authenticated SQLite edits, `status`, and real stdio `mcp serve`.
  - [x] 2.3 Add `.github/workflows/release-binaries.yml` building and verifying `macos-arm64`, `macos-x64`, `linux-x64`, and `windows-x64` binaries with `SHA256SUMS.txt`.

- [x] 3. Unit tests, real SEA build + zero-Node verification, docs, security review, and OpenSpec archive
  - [x] 3.1 Add `tests/server/embedded-client.test.ts` covering manifest validation, byteLength integrity checks, MIME types, `HEAD`, `405`, path traversal rejection, SPA fallback (`/`, `/demo`, `/design`), `HttpOnly SameSite=Strict` cookie issuance, and `api/*` isolation with zero disk assets.
  - [x] 3.2 Run real `npm run build:sea` (142.2 MB macOS arm64 executable, 18 embedded UI assets) and `npm run verify:sea` (passed with empty `PATH`).
  - [x] 3.3 Update `docs/CLI.md`, `docs/STACK.md`, `README.md`, `AGENTS.md`, and `.coderabbit.yaml`.
  - [x] 3.4 Run full `npm run check`, independent Air regular reviewer, dedicated Air defensive security reviewer, and local CodeRabbit CLI review; fix validated findings; archive OpenSpec change; open signed PR and verify green CI + Sonar zero issues/hotspots before merge.
