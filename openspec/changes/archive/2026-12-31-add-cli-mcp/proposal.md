# Change: Add `daysplice mcp` subcommands for stdio server and scoped token provisioning (#55)

## Why
Users and MCP hosts (Claude Desktop, Claude Code, Codex, Cursor) currently have to invoke `npm run mcp:token` and `npm run mcp` from a repo checkout and manually copy SHA-256 hashes into `config.json`. Exposing `daysplice mcp serve` and `daysplice mcp token create` directly in the `daysplice` CLI makes MCP setup reproducible, safe, and ready for shell completions (#56) and zero-Node standalone executables (#57).

## What Changes
- **Shared stdio runner (`src/mcp/stdio.ts`)**: Extract `runMcpStdioServer` from `src/mcp/main.ts` so `npm run mcp` and `daysplice mcp serve` share the exact same loopback-only Fastify client, read-only default (`allowWriteProposals: false`), `STDIO_MAX_BUFFER_BYTES` framing, stderr-only notices, `assertNoCliSecretFlags`, and graceful `SIGINT`/`SIGTERM` shutdown.
- **Registry & CLI commands (`src/cli/registry.ts`, `src/cli/commands/mcp.ts`, `src/cli/tokenProvisioning.ts`, `tsconfig.cli.json`)**:
  - `daysplice mcp serve` (`--url`, `--token-file`, `--timeout`, `--allow-write-proposals`) rejecting secret CLI flags (`--token`, `--mcp-token`, `-t`) and `--json` with exit code `2`, keeping `stdout` exclusively for MCP JSON-RPC frames.
  - `daysplice mcp token create` (`--id`, `--label`, `--scopes`, `--expires`, `--write-token-file <path>`, `--register`, `--json`) keeping `DEFAULT_MCP_READ_SCOPES` read-only by default (all sensitive and `write:*` scopes OFF unless explicitly listed).
- **Safe secret & config provisioning (`src/cli/tokenProvisioning.ts`)**:
  - `--write-token-file <path>` creates the token secret file atomically with `O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW` and `0600` permissions (rejecting existing files, symlinks, symlinked parent directories, and non-regular targets; omitting plaintext secret from stdout/JSON when written to file).
  - `--register` validates existing `config.json` (rejecting symlinks, broad permissions, owner mismatch, invalid JSON/schema, duplicate token IDs/digests, or >32 tokens), preserves all existing settings (`reportingTimeZone`, `activityWatchUrl`, `activityWatchApiKey`, existing `mcpTokens`), and atomically writes only the `tokenSha256` entry (never plaintext secret) via `0600` temp file + rename. When paired with `--write-token-file`, rolls back the newly written token file if registration fails.

## Impact
- Closes #55 (`07 · Standalone CLI & packaging` milestone).
- Unblocks #56 (`daysplice completion`) and #57 (Node 26 SEA standalone executable).
- Preserves backward compatibility with `npm run mcp` and `npm run mcp:token`.
