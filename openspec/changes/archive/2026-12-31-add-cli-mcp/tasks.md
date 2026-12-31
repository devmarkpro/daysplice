# Tasks: Add `daysplice mcp` subcommands for stdio server and scoped token provisioning (#55)

- [x] 1. Shared stdio MCP runner and CLI build wiring
  - [x] 1.1 Extract `runMcpStdioServer` into `src/mcp/stdio.ts` (registering `transport.onclose` before `server.connect` so SDK abort/timer cleanup stays intact and handling immediate stdin EOF) and refactor `src/mcp/main.ts` to call it with clean `process.exitCode` handling and zero stdout pollution.
  - [x] 1.2 Export `localConfigFileSchema`, `parseLocalConfigFileJson`, `readOwnerOnlyFileUtf8`, and `MAX_LOCAL_CONFIG_FILE_BYTES` from `src/server/config.ts`, and include `src/mcp/**/*.ts` in `tsconfig.cli.json`.

- [x] 2. Declarative registry entries, safe token provisioning, and CLI handlers
  - [x] 2.1 Register `mcp` → `serve` (`handlerId: "mcp.serve"`) and `mcp` → `token` → `create` (`handlerId: "mcp.token.create"`) in `src/cli/registry.ts` (including `MCP_ALL_SCOPES` comma-separated enum metadata and `pathHint`s for future shell completions).
  - [x] 2.2 Implement `src/cli/tokenProvisioning.ts` for strict scope/id/label/expires validation, full-ancestor symlink checking (`ensureSafeParentDirectory`), complete UTF-8 write loops (`writeAllUtf8Sync`), atomic `O_CREAT | O_EXCL | O_NOFOLLOW` `0600` token-file writing, cross-process lock serialization (`withConfigRegistrationLock`), and atomic `0600` temp-file + rename `config.json` hash-only registration with duplicate ID/digest rejection and rollback on failure.
  - [x] 2.3 Implement `src/cli/commands/mcp.ts` (`runMcpServeCommand`, `runMcpTokenCreateCommand` rejecting equal `--write-token-file` / `config.json` paths), update `src/cli/run.ts` (scoped flag-position `assertNoCliSecretFlags` check for `mcp serve`), and export helpers in `src/cli/index.ts`.

- [x] 3. Unit, integration, built-CLI MCP interoperability E2E tests, docs, and security review
  - [x] 3.1 Add `tests/cli/mcp.test.ts` and extend `tests/boundaries/portable-boundaries.test.ts` covering `mcp serve` validation, stdin EOF stderr-only shutdown, `mcp token create` read-only defaults, custom scopes, frozen-clock `--expires`, `--write-token-file` `0600` permissions + existing-file/symlink/intermediate-ancestor rejection, equal token/config path rejection, `--register` preserving settings + hash-only storage + duplicate ID/digest/symlink/`0644` rejection + concurrent process serialization.
  - [x] 3.2 Add `e2e/cli-mcp.spec.ts` provisioning tokens via built `daysplice mcp token create --write-token-file ... --register`, starting built `daysplice serve`, connecting a real `@modelcontextprotocol/sdk` `Client` + `StdioClientTransport` to built `daysplice mcp serve`, verifying stderr-only notices without secret leakage, read-only default 8 tools, redacted reads, and `--allow-write-proposals` write-proposal tool registration.
  - [x] 3.3 Update `docs/MCP.md`, `README.md`, `AGENTS.md`, and `.coderabbit.yaml`.
  - [x] 3.4 Run full `npm run check`, independent Air regular reviewer, dedicated Air security reviewer, and local CodeRabbit CLI review; fix all validated findings; archive OpenSpec change; push signed PR and verify green CI + Sonar zero issues/hotspots before merge.
