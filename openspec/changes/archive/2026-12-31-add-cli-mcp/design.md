# Design: `daysplice mcp` subcommands (#55)

## Architectural Decisions

### 1. Single shared stdio MCP entrypoint (`src/mcp/stdio.ts`)
- `src/mcp/stdio.ts` exports `runMcpStdioServer(overrides, options)` invoked by both `src/mcp/main.ts` and `src/cli/commands/mcp.ts`.
- Preserves `src/mcp/` isolation: `src/mcp/` still never imports Fastify, SQLite, React, `src/server/`, `src/client/`, or `src/cli/`.
- `tsconfig.cli.json` includes `src/mcp/**/*.ts` so `dist/cli/` compiles `daysplice mcp serve` into the CLI package cleanly.
- `daysplice mcp serve` validates raw `argv` with `assertNoCliSecretFlags` BEFORE parsing so passing `--token`, `--mcp-token`, or `-t` always yields the explicit process-list security error and exits `2`. It also rejects `--json` (exit `2`) so nothing non-protocol is ever written to `stdout`.

### 2. Safe `0600` token-file creation (`--write-token-file`)
- Resolves target path relative to `io.cwd`, and when paired with `--register`, rejects `--write-token-file` equal to the resolved `config.json` path (exit code `2`) so registration cannot overwrite the secret file.
- Inspects every existing ancestor directory all the way to filesystem root (`ensureSafeParentDirectory`), rejecting any symlinked ancestor (allowing only macOS root-owned compatibility links `/var`, `/tmp`, `/etc`), and creates missing child segments with owner-only `0o700` permissions.
- Opens target with `O_CREAT | O_EXCL | O_WRONLY | (O_NOFOLLOW ?? 0)` and mode `0o600`, writes all UTF-8 bytes in a complete write loop (`writeAllUtf8Sync`), calls `fchmodSync(fd, 0o600)` (POSIX) + `fsyncSync(fd)`, closes `fd`, and cleans up partial files on error.
- When `--write-token-file` is used, plaintext `token` is NOT echoed to stdout (neither in text mode nor `--json`) so terminal logs and scrollback do not capture the secret unnecessarily.

### 3. Serialized atomic owner-only `config.json` registration (`--register`)
- Acquires an exclusive cross-process lock file (`<configPath>.lock`) via `O_CREAT | O_EXCL | O_NOFOLLOW` (`withConfigRegistrationLock`) across the complete read → validate → write-token-file → atomic replace transaction so concurrent `--register` commands never lose updates.
- Rejects symlinked `dataDir` or any symlinked ancestor of `config.json`. Creates missing parent directories with `mode: 0o700`.
- Reads existing `config.json` (if present) using `readOwnerOnlyFileUtf8` (`O_RDONLY | O_NOFOLLOW`, regular file check, `0600` mode + UID check on POSIX, 1 MiB cap) and parses strictly via shared `parseLocalConfigFileJson`.
- Validates the combined `mcpTokens` list via `normalizeMcpTokenConfigs` (catching duplicate IDs, duplicate SHA-256 digests including against any legacy plaintext `token` entries, invalid IDs/labels/scopes/expiresAt, and >32 tokens) BEFORE mutating disk.
- Writes ONLY `{ id, label, tokenSha256, scopes, ...(expiresAt ? { expiresAt } : {}) }` (never plaintext `token`) while preserving `reportingTimeZone`, `activityWatchUrl`, `activityWatchApiKey`, and all existing `mcpTokens`.
- Writes all UTF-8 bytes to a sibling random temp file (`config.json.tmp.<hex>`) opened with `O_CREAT | O_EXCL | O_WRONLY | (O_NOFOLLOW ?? 0)` mode `0o600`, `fchmodSync(0o600)` (POSIX), `fsyncSync`, close, re-checks target via `lstatSync`, and atomically `renameSync`s into place (unlinking temp file on any error and rolling back any newly created `--write-token-file`).
- Registered access is reversed by setting `"revoked": true` or removing the token entry from `config.json` (preserving all other tokens and settings) and restarting `daysplice serve`, which immediately stops accepting the revoked token (and rejects approval of any pending proposals from that token per `mcp-edit-proposals`).
