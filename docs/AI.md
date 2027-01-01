# Bring-your-own local AI CLIs

Daysplice integrates with your own already-authenticated local AI coding CLI (**Claude Code**, **OpenAI Codex**, **Antigravity**, or **OpenCode**) behind a hardened server-side subprocess boundary (`src/server/ai/process.ts`). Daysplice stores **zero API keys**, bundles **zero models**, runs **zero Daysplice cloud**, and keeps the standalone zero-Node SEA executable (`dist/sea/daysplice`) intact.

## Supported local CLI providers

Every provider adapter verifies its required non-interactive flags via `--help` before executing and fails cleanly with `unsupported-version` if a CLI update removes or renames a flag:

| Provider ID | CLI binary | Verified non-interactive invocation | Structured output & tool-use guard |
| --- | --- | --- | --- |
| `claude` | `claude` | `-p --output-format json --json-schema <schema> --tools "" --strict-mcp-config --disable-slash-commands --no-session-persistence --permission-prompts none` (`--model`, `--effort`) | Prompt via stdin; validates `structured_output` / `result` with Zod; rejects non-empty `permission_denials` or server web tools as `policy-violation`. |
| `codex` | `codex` | `exec - --output-schema <schemaFile> -o <outFile> --json -s read-only --ephemeral --skip-git-repo-check --web-search disabled --no-read-memories --no-subagents -C <emptyCwd>` (`-m`, `--effort`) | Prompt via stdin; streams JSONL events rejecting `command_execution`, `file_change`, `mcp_tool_call`, `web_search`, etc. as `policy-violation`; validates final JSON with Zod. |
| `agy` | `agy` | `--input-format stream-json --output-format stream-json --json-schema <schemaFile> --disable-slash-commands --mode plan --sandbox --no-server --print-timeout <Ns>` (`--model`, `--effort`) | Prompt via stdin as one NDJSON `{"event":"user","message":{"role":"user","content":"..."}}` frame (zero prompt in `argv`); rejects unexpected tool step types as `policy-violation`; validates `structured_output` / `response` with Zod. |
| `opencode` | `opencode` | `run --format json --archived --standalone` (`-m <provider/model>`) | Prompt + schema instructions via stdin; streams NDJSON events rejecting `tool_use` / `tool` parts as `policy-violation`; strict post-parse JSON extraction and Zod validation. |

> **Demo mode (`/demo`):** Uses a labeled local **Demo provider** (`transport: "demo"`) with zero `/api/*` or external requests.

## Subprocess isolation invariants

All AI subprocess spawning is isolated inside `src/server/ai/process.ts` (enforced by ESLint across `src/server/`):

- **`shell: false` always**, refusing Windows `.cmd`, `.bat`, `.ps1`, `.vbs`, and `.js` shell shims with guidance to configure the native `.exe` path in owner-only `config.json`.
- **Isolated empty `0700` temp `cwd`** (and separate `0700` temp I/O directory for schema/output helper files), both removed unconditionally on process exit.
- **Process-group teardown** (`detached: true` on POSIX): timeouts (default `120s`, configurable `5s`–`300s`) and `AbortSignal` cancellations signal `-pid` (`SIGTERM`, escalating to `SIGKILL` after `3s`).
- **Stdin-only payload delivery:** prompt and data never appear in `argv`.
- **Strict environment allowlist:** forwards only base locale/path/proxy variables plus the selected provider's auth variables, always stripping `DAYSPLICE_*` (including `DAYSPLICE_MCP_TOKEN`, `DAYSPLICE_AW_API_KEY`, `DAYSPLICE_UI_BOOTSTRAP_SECRET`), `AW_*`, and `ACTIVITYWATCH_*`.
- **Bounded outputs & redacted stderr:** `1 MiB` stdout cap (`output-too-large`) and a `64 KiB` stderr ring buffer used strictly for internal error classification and never logged verbatim or returned to browsers.
- **Serialized priority queue (`src/server/ai/queue.ts`):** `1` active run, up to `3` queued runs, running `"interactive"` requests ahead of `"background"` requests and cancelling cleanly on service stop/restart.

## Owner-only `config.json` `ai` block

Master AI features are **OFF by default** (`ai.enabled: false`). Browser requests (`PATCH /api/v1/ai/providers`, `POST /api/v1/ai/providers/:id/test`) require an authenticated UI session, CSRF token, and same-origin loopback `Origin` header, reject MCP Bearer tokens with `403`, and strictly reject `executablePath` or non-allowlisted models with `400`.

Custom executable paths and extra allowlisted model IDs can **only** be declared in owner-only (`chmod 600`) `<dataDir>/config.json`:

```json
{
  "ai": {
    "enabled": false,
    "activeProvider": "claude",
    "timeoutMs": 120000,
    "providers": {
      "claude": {
        "executablePath": "/Users/you/.local/bin/claude",
        "model": "sonnet",
        "effort": "medium",
        "allowedModels": ["claude-sonnet-4-5"]
      },
      "opencode": {
        "allowedModels": ["anthropic/claude-sonnet-4-5"]
      }
    }
  }
}
```

## CLI diagnostics and setup

If Codex reports that your account does not support the default model, check `codex debug models`.
In **Settings → AI & MCP → Providers**, select a model listed for your account, such as `gpt-6.2-astra`, and choose **Test connection**.
Save the choice once the test succeeds.
Daysplice never switches models automatically after a failed test.

```sh
# Static capability check (paths, versions, required non-interactive flags; zero network/model calls)
daysplice ai doctor
daysplice ai doctor --json

# Live connectivity check using a fixed synthetic {"ok": true} ping (zero activity data)
daysplice ai doctor --provider claude --live

# Detect installed local CLIs and persist active provider to 0600 config.json
daysplice ai setup
daysplice ai setup --provider claude --enable --yes --json
```

## Error classes

| Error code | Meaning |
| --- | --- |
| `not-installed` | Binary not found on `PATH` or configured `executablePath` is missing/not executable. |
| `not-authenticated` | CLI rejected credentials or requires interactive sign-in. |
| `unsupported-version` | CLI `--help` is missing required non-interactive flags or resolved to a Windows shell shim. |
| `rate-limited` | Provider reported rate/quota limits or the local run queue is full. |
| `timeout` | Subprocess exceeded configured `timeoutMs` and its process group was terminated. |
| `cancelled` | Run was aborted by user cancellation or service shutdown. |
| `output-too-large` | Subprocess exceeded the `1 MiB` stdout cap. |
| `invalid-output` | Output was not valid JSON or failed strict Zod schema validation. |
| `policy-violation` | Provider attempted an unexpected tool invocation during a read-only structured run; output discarded. |
| `provider-error` | The CLI failed. If Codex rejects the selected model, choose one your account supports. |
