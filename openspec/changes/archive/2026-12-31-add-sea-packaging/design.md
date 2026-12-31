# Design: Self-contained Node 26 SEA packaging (#57)

## Architectural Decisions

### 1. In-memory embedded client serving (`src/server/embeddedClient.ts`)
- When running inside a Node 26 SEA (`sea.isSea() === true`) or when an `EmbeddedClientStore` is injected via `CreateAppOptions.embeddedClient`, `src/server/app.ts` serves built web UI assets directly from memory without using `@fastify/static` or extracting files to a temp directory.
- `scripts/build-sea.mjs` scans `dist/client/` deterministically (sorted POSIX paths, regular files only, rejecting symlinks and skipping `.map` files), computes each asset's MIME type and byte length, writes `daysplice:client-manifest.json` and `daysplice:metadata.json`, and lists every file under `daysplice:client/<relPath>` in `sea-config.json`.
- At startup, `createEmbeddedClientStore` validates the manifest via strict Zod schema, rejects any key containing `..`, `\`, `\0`, or `//`, verifies `"/index.html"` exists, and checks every loaded asset buffer's `byteLength` against the manifest.
- Request handling normalizes and validates the decoded pathname (`null` on null bytes, backslashes, `..`, or non-leading `/`), performs exact `Map.get` lookup (`"/"` → `"/index.html"`), enforces `GET`/`HEAD` (`405` with `Allow: GET, HEAD` on other methods for asset paths), sets `Content-Type`, `Content-Length`, and `X-Content-Type-Options: nosniff` (alongside the global `Cache-Control: no-store` hook), preserves SPA HTML fallback for `/`, `/demo`, `/design` in `setNotFoundHandler`, and preserves the exact `onSend` hook issuing `HttpOnly; SameSite=Strict` UI session cookies on top-level document navigation.

### 2. Zero-dependency bundling via existing `vite` (`scripts/build-sea.mjs`)
- Bundles `src/cli/main.ts` with `vite`'s programmatic `build()` in SSR single-file CJS mode (`format: "cjs"`, `codeSplitting: false`, `ssr: { noExternal: true }`, `target: "node26"`, externalizing only Node built-ins / `node:*` including `node:sqlite` and `node:sea`).
- Invokes `node --build-sea <sea-config.json>` (Node 26's built-in SEA builder, requiring no `postject` dependency).
- On macOS (`darwin`), signs the output executable with `codesign --sign - --force` so Apple Silicon and Intel macOS allow execution without code-signature `SIGKILL`.
- Writes `<binary>.sha256` alongside the executable.

### 3. Zero-Node verification (`scripts/verify-sea.mjs`)
- Runs the built binary with `PATH` set to an empty temporary directory (confirming `node` cannot be resolved from `PATH`), `HOME`/`USERPROFILE`/`XDG_DATA_HOME`/`APPDATA` isolated inside the temporary directory (never touching real user data), and `cwd` set to an isolated temp directory (no `dist/client` on disk).
- Exercises `--help`, `--version`, `config show --json`, `completion zsh|bash|fish`, `mcp token create --write-token-file ... --register`, `serve` (embedded `/`, `/demo`, `/design`, `/assets/*`, `HEAD`, `405`, path traversal `404`, `Set-Cookie: HttpOnly; SameSite=Strict`, `/api/v1/health`, `/api/v1/devices`, `GET /api/v1/session` + authenticated `POST /api/v1/edits/entries` persisted to real `node:sqlite`), `status --json`, and real `@modelcontextprotocol/sdk` stdio `mcp serve`, followed by clean `SIGTERM` shutdown.

### 4. Hardened release workflow (`.github/workflows/release-binaries.yml`)
- Runs on `v*` tag pushes and manual `workflow_dispatch` using full 40-char SHA-pinned GitHub Actions.
- Keeps default `permissions: { contents: read }`, generates `SHA256SUMS.txt` in a read-only `checksums` job (streaming SHA-256 and verifying all 4 platform archives exist), and grants `contents: write` ONLY on the tag-gated `publish-release` job (`if: startsWith(github.ref, 'refs/tags/v')`).
- Verifies tag semver format and exact match against `package.json` `version`, runs `check:spec`/`typecheck`/`lint`/`test` on Linux before packaging, runs `npm run build:sea` + `npm run verify:sea` on every matrix target (`macos-arm64`, `macos-x64`, `linux-x64`, `windows-x64`), and publishes release assets safely via `env:` (`GH_REPO`, `GH_TOKEN`, `RELEASE_TAG`) with `--verify-tag`.

### 5. SEA Tradeoffs (documented honestly)
- Self-contained binary embeds the Node 26 runtime (~142 MB on macOS arm64 with embedded web UI assets).
- Requires one build per OS/architecture target (`darwin-arm64`, `darwin-x64`, `linux-x64`, `win32-x64`).
- Ad-hoc signed macOS binaries run locally after `codesign --sign -` but downloaded binaries without Apple Developer notarization may require Gatekeeper approval (`xattr -d com.apple.quarantine`) until notarized signing or a future Tauri desktop bundle is introduced.
