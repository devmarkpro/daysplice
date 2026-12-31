# Design: Daysplice CLI foundation (#54)

## Architectural Decisions

### 1. Single declarative command registry for parsing, help, and future completions
- `src/cli/registry.ts` models the entire CLI as a typed recursive command tree (`CliCommandSpec` with `name`, `summary`, `description`, `examples`, `options`, `subcommands`, and `positionals`) plus shared `GLOBAL_OPTIONS` (`--help`, `--version`, `--data-dir`, `--config`, `--json`).
- `src/cli/parser.ts` parses `argv` strictly against `CLI_COMMAND_TREE` (supporting global flags before or after subcommands, `--flag=value`, `--flag value`, `-p 43110`, boolean flags, and nested subcommands), returning typed usage errors (exit code `2`) on unknown commands, unknown flags, missing option values, invalid integers, or unexpected positional arguments.
- `src/cli/help.ts` renders root and subcommand help directly from `CLI_COMMAND_TREE`. Bare `daysplice` (no arguments) prints root help and exits `0`.
- Future issues (#55 `mcp`, #56 `completion`, and resource commands) add entries to `CLI_COMMAND_TREE` so help, parsing, and shell completions stay automatically synchronized.

### 2. Layer isolation & single loopback HTTP client
- `src/cli/` sits above `src/server/` (for `serve` lifecycle, `config` resolution, and the single read-only ActivityWatch adapter) and `src/contracts/`.
- ESLint forbids `src/cli/` from importing `node:sqlite`, SQLite drivers/ORMs, React, or `src/client/`, and restricts `fetch` strictly to `src/cli/httpClient.ts` (loopback `http:`/`https:` allowlist only, `redirect: "error"`, timeout guard, 256 KiB response byte cap, Zod contract validation).
- Lower layers (`src/domain/`, `src/contracts/`, `src/client/`, `src/server/`, `src/mcp/`) are forbidden from importing `src/cli/`.

### 3. OS-aware default data directory resolution
- `resolveCliDataDir` in `src/cli/paths.ts` resolves:
  1. `--data-dir <path>` CLI flag
  2. `DAYSPLICE_DATA_DIR` environment variable
  3. Repo-local `<cwd>/data` when running inside a Daysplice source checkout (`package.json` with `"name": "daysplice"` in `cwd` and not running as a standalone SEA executable)
  4. OS-standard user data directory:
     - macOS (`darwin`): `~/Library/Application Support/Daysplice`
     - Windows (`win32`): `%APPDATA%\Daysplice` (fallback `~/AppData/Roaming/Daysplice`)
     - Linux / other POSIX: `$XDG_DATA_HOME/daysplice` (fallback `~/.local/share/daysplice`)
- `inspectCliDataPaths` checks `lstat` on `config.json` (detecting symlinks and POSIX group/other permission bits `0o077`) without reading or logging secret values.

### 4. Safe `serve`, `status`, and `config show` behavior
- **`daysplice serve`**: Enforces loopback-only `--host` via `resolveServerConfig`, rejects `--demo` combined with `--no-serve-client`, launches `--open` strictly via OS-native non-shell `spawn` (`open`, `xdg-open`, `rundll32`) against the verified loopback `address.baseUrl`, and handles `SIGINT`/`SIGTERM` gracefully with a 5-second timeout.
- **`daysplice status`**: Probes loopback Daysplice (`GET /api/v1/health`, `GET /api/v1/devices`) via `src/cli/httpClient.ts` and probes ActivityWatch directly via `createActivityWatchAdapter` (read-only), reporting service reachability, ActivityWatch device/watcher availability, resolved data paths, config permission health, and timezone in human-readable text or `--json`. Exits `0` when both the Daysplice service and ActivityWatch are healthy and config permissions are valid; exits `1` when degraded/offline so scripts can rely on exit status.
- **`daysplice config show`**: Outputs resolved paths and `toPublicServerConfig(config)` (never exposing `activityWatchApiKey`, `uiBootstrapSecret`, or MCP token secrets/hashes) in text or `--json`.
