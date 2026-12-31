# cli-foundation Specification

## Purpose

Provide an extensible, strictly validated `daysplice` CLI entrypoint with OS-standard app data path resolution, `serve`, `status`, and `config show` commands backed by a single declarative command registry that supports future subcommands and shell completions without drift.

## ADDED Requirements

### Requirement: Declarative CLI command registry, help, version, and strict argument validation
The `daysplice` CLI SHALL define all commands, nested subcommands, and global/command options in one declarative registry (`src/cli/registry.ts`), print root help when invoked with no arguments or `-h`/`--help`, print subcommand help for `<command> --help`, print app and contract versions for `-V`/`--version`, and reject unknown commands, unknown flags, or malformed option values with exit code `2`.

#### Scenario: Help, version, and strict usage errors
- **WHEN** a user invokes `daysplice` with no arguments, `daysplice --help`, `daysplice serve --help`, `daysplice --version`, or passes an unknown command or invalid `--port` value
- **THEN** bare `daysplice` and `--help` print structured help derived from the registry and exit `0`, `--version` prints the app version and contract version `1.0` and exits `0`, and unknown commands, unknown flags, or invalid values print an actionable error to `stderr` and exit `2`

### Requirement: OS-standard app data directory resolution and permission inspection
The CLI SHALL resolve the effective data directory in priority order (`--data-dir`, `DAYSPLICE_DATA_DIR`, repo-local `./data` inside a Daysplice source checkout, otherwise OS-standard app data directory for macOS, Linux/XDG, or Windows) and SHALL inspect `config.json` for symlinks and non-owner-only permissions without exposing secret contents.

#### Scenario: Resolving data directories across macOS, Linux, Windows, and source checkouts
- **WHEN** data directory resolution runs with explicit `--data-dir`, `DAYSPLICE_DATA_DIR`, inside a Daysplice repo checkout, or as an installed CLI on `darwin`, `linux` (with and without `XDG_DATA_HOME`), and `win32` (with and without `APPDATA`)
- **THEN** explicit overrides take highest precedence, repo checkouts resolve to `<cwd>/data`, standalone runs resolve to the exact OS-standard Daysplice directory, and permission inspection flags world/group-readable or symlinked `config.json` files

### Requirement: Loopback service startup (`serve`), readiness diagnostics (`status`), and secret-free configuration inspection (`config show`)
The CLI SHALL implement `daysplice serve` (loopback-only Fastify lifecycle, optional safe non-shell `--open` / `--demo` browser launch, `--no-serve-client`, `--quiet`, graceful shutdown), `daysplice status` (checking local Daysplice `/api/v1/health` + `/api/v1/devices`, read-only ActivityWatch reachability, and config path/permission health with `--json`), and `daysplice config show` (printing resolved paths and non-secret effective configuration with `--json`, never printing secrets or tokens).

#### Scenario: Serving locally, probing status against a fake upstream, and printing redacted config
- **WHEN** a user starts `daysplice serve --port 0 --aw-url <fake-aw>` and runs `daysplice status --url <service-url> --aw-url <fake-aw> --json` and `daysplice config show --data-dir <dir> --json` (with configured secrets in `config.json`)
- **THEN** `serve` listens strictly on loopback and shuts down cleanly on `SIGTERM`, `status --json` reports healthy Daysplice and ActivityWatch states with discovered devices and exits `0` (or reports offline/degraded state and exits `1` when stopped), and `config show` outputs resolved paths, timezone, and token count while omitting all API keys, bootstrap secrets, and MCP token values
