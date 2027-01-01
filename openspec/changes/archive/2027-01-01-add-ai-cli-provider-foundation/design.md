# Design: Local AI CLI provider foundation (#105)

## Process isolation & ESLint boundary

- `src/server/ai/process.ts` is the single module under `src/server/ai/` permitted to import `node:child_process`. ESLint blocks `child_process` and `node:child_process` across `src/server/**` except `src/server/ai/process.ts` (AI CLI subprocess boundary) and `src/server/icons/localApps.ts` (fixed macOS `/usr/bin/plutil` and `/usr/bin/sips` icon extraction).
- Every invocation runs with:
  - `shell: false` and resolved native executable path (Windows `.cmd`, `.bat`, `.ps1`, `.vbs`, `.js` shims are refused with actionable guidance to configure the native `.exe` in owner-only `config.json`).
  - Fresh empty `0700` temp directory as `cwd` (and a separate `0700` temp directory for schema/output helper files when required by `codex` or `agy`), both removed unconditionally on exit.
  - `detached: true` on POSIX so timeouts and `AbortSignal` cancellations signal `-pid` (`SIGTERM`, escalating to `SIGKILL` after 3 seconds).
  - Prompt and payload written strictly to `stdin` and closed; zero prompt text appears in `argv`.
  - Strict environment allowlist (`PATH`, `HOME`, `USER`, `LANG`/`LC_*`, `TMPDIR`, `NO_COLOR=1`, TLS/proxy vars, XDG/Windows user dirs, plus provider-specific auth env vars), always stripping `DAYSPLICE_*`, `AW_*`, and `ACTIVITYWATCH_*`.
  - `1 MiB` stdout cap (`output-too-large`) and `64 KiB` stderr ring buffer used only for error classification and never written verbatim to logs, API responses, or disk.

## Verified non-interactive CLI flags

Each provider verifies its required flags against `--help` output before running and fails with `unsupported-version` when a flag is absent:

- **Claude Code (`claude`)**: `-p --output-format json --json-schema <schemaJson> --tools "" --strict-mcp-config --disable-slash-commands --no-session-persistence --permission-prompts none` (+ `--model` / `--effort`). Prompt via stdin. Rejects non-empty `permission_denials` or server web tool usage as `policy-violation`.
- **OpenAI Codex (`codex`)**: `exec - --output-schema <schemaFile> -o <outputFile> --json -s read-only --ephemeral --skip-git-repo-check --web-search disabled --no-read-memories --no-subagents -C <emptyCwd>` (+ `-m` / `--effort`). Prompt via stdin. Streams JSONL events and rejects any tool-execution item (`command_execution`, `file_change`, `mcp_tool_call`, `web_search`, etc.) as `policy-violation`.
- **Antigravity (`agy`)**: `--input-format stream-json --output-format stream-json --json-schema <schemaFile> --disable-slash-commands --mode plan --sandbox --no-server --print-timeout <Ns>` (+ `--model` / `--effort`). Prompt delivered via stdin as one NDJSON `{"event":"user","message":{"role":"user","content":"..."}}` frame (verified against `agy 1.6.0`, avoiding `-p` argv prompt delivery). Streams NDJSON `step_update` events and rejects unexpected tool-call steps as `policy-violation`.
- **OpenCode (`opencode`)**: `run --format json --archived --standalone` (+ `-m <provider/model>`). Prompt via stdin with schema instructions, streaming NDJSON events (`tool_use` / `tool` rejected as `policy-violation`) and strict post-parse JSON extraction + Zod schema validation.

## Contracts, routes, and settings compatibility

- Existing `SettingsResponseV1` (`fixtures/contracts/settings.v1.json`) remains unchanged for backwards compatibility.
- AI provider discovery, preference updates, and synthetic connectivity tests live under `/api/v1/ai/providers` and `/api/v1/ai/providers/:id/test`:
  - `GET /api/v1/ai/providers`: authenticated UI session required (`401` anonymous, `403` Bearer/MCP).
  - `PATCH /api/v1/ai/providers`: authenticated UI session + CSRF + loopback `Origin` (`preParsing`), strictly rejecting `executablePath` and non-allowlisted models with `400`, persisting atomically to `0600` `config.json` while preserving file-only `executablePath`, `allowedModels`, `icons`, `mcpTokens`, and `activityWatchApiKey`.
  - `POST /api/v1/ai/providers/:id/test`: authenticated UI session + CSRF + loopback `Origin` (`preParsing`), strictly rejecting `executablePath` with `400`, executing only the fixed `{"ok": true}` synthetic ping via the serialized queue (`1` active, up to `3` queued, `"interactive"` ahead of `"background"`).

## Deterministic Fake CLI test harness

Tests use a cross-platform Node test double (`tests/helpers/fakeAiCli.ts` + script) configured through `config.json` `executablePath` overrides or isolated `PATH` directories to verify every spawn invariant and all 10 error classes (`ok`, `slow`, `hang`, `crash`, `garbage`, `oversized`, `schema-violation`, `tool-use-event`, `unsupported-flag`, `auth-error`, `rate-limit`, plus Windows shim refusal) without calling live external models.
