# cli-mcp Specification

## Purpose

Expose the standalone local stdio MCP server (`daysplice mcp serve`) and safe, owner-only scoped token provisioning (`daysplice mcp token create`) through the declarative `daysplice` CLI registry without weakening MCP read-only defaults, protocol stdout hygiene, or secret-handling boundaries.

## ADDED Requirements

### Requirement: `daysplice mcp serve` stdio server subcommand
The `daysplice` CLI SHALL provide `daysplice mcp serve` supporting `--url`, `--token-file`, `--timeout`, and `--allow-write-proposals`, defaulting strictly to read-only mode (`allowWriteProposals: false`) and loopback-only `http://` Fastify URLs, forbidding CLI secret flags (`--token`, `--mcp-token`, `-t`) and `--json` with exit code `2`, writing all notices exclusively to `stderr`, and shutting down cleanly on `SIGINT`/`SIGTERM`.

#### Scenario: Connecting a real MCP stdio client through built `daysplice mcp serve`
- **WHEN** a local MCP stdio client launches built `daysplice mcp serve --url <loopback-fastify> --token-file <0600-token-file>` (default read-only) or with `--allow-write-proposals`, or when a caller passes forbidden `--token` or `--json` flags
- **THEN** `daysplice mcp serve` writes zero non-protocol bytes to `stdout`, lists only the 8 read-only tools by default (or write-proposal tools when `--allow-write-proposals` is explicitly set), serves scoped redacted tool calls against loopback Fastify, and exits `2` on forbidden `--token` / `--json` flags or non-loopback `--url`

### Requirement: `daysplice mcp token create` scoped generation and safe `0600` token-file output
The `daysplice` CLI SHALL provide `daysplice mcp token create` (`--id`, `--label`, `--scopes`, `--expires`, `--write-token-file`, `--register`, `--json`) defaulting strictly to `DEFAULT_MCP_READ_SCOPES` with sensitive and `write:*` scopes disabled unless explicitly requested, validating IDs, scopes, and future ISO-8601 expiry timestamps, and writing `--write-token-file` atomically at mode `0600` without following symlinks or echoing plaintext secrets to stdout.

#### Scenario: Generating tokens with read-only defaults and safe `0600` token files
- **WHEN** a user runs `daysplice mcp token create` with defaults, with explicit `--scopes` and `--expires`, or with `--write-token-file <path>` against a new path, an existing file, a symlink, or a symlinked parent directory
- **THEN** default scopes equal `DEFAULT_MCP_READ_SCOPES` with zero sensitive or write scopes, valid `--write-token-file` creates `<path>` atomically at mode `0600` without printing plaintext secret bytes to stdout, and existing-file, symlink, invalid-scope, or invalid-expiry invocations fail cleanly

### Requirement: Atomic hash-only `config.json` registration (`--register`) and revocation
When `--register` is passed, `daysplice mcp token create` SHALL serialize concurrent updates with an owner-only lock, reject equal token/config paths, preserve existing settings, reject duplicates or symlinked/broad configs, and atomically write only `tokenSha256` at `0600` (rolling back new token files on failure); registered tokens are revoked by setting `revoked: true` or removing their entry and restarting `daysplice serve`.

#### Scenario: Atomically registering hashes, serializing concurrent writes, rejecting unsafe configs, and revoking access
- **WHEN** a user runs `daysplice mcp token create --id claude-readonly --write-token-file <path> --register --data-dir <dir> --json` against an existing `config.json` with `reportingTimeZone` and `activityWatchApiKey`, runs two concurrent `--register` invocations with distinct IDs, attempts duplicate `--id`, equal token/config path, symlinked `config.json`, or `0644` `config.json`, and later sets `revoked: true` (or removes the entry) in `config.json` and restarts `daysplice serve`
- **THEN** single and concurrent registrations preserve all existing fields and both distinct `tokenSha256` entries at `0600`, unsafe/duplicate attempts fail without modifying `config.json` or leaving an orphan token file, and after restart the revoked token is immediately rejected while other tokens and settings remain intact
