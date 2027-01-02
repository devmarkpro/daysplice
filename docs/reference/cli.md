# Daysplice CLI

Daysplice ships an extensible `daysplice` CLI backed by a single declarative command registry (`src/cli/registry.ts`). Bare `daysplice` prints help instead of starting the server.

## Standalone zero-Node executable (Node 26 SEA)

Daysplice can be packaged as a single self-contained executable with the CLI, local Fastify service, built web UI assets (served directly from memory via `node:sea` without extracting temporary files), `node:sqlite` storage, shell completions, and stdio MCP server all embedded inside one binary. End users need no separate Node.js or npm installation (ActivityWatch remains a separate installation).

### Install a prebuilt binary from GitHub Releases

Download the archive for your OS/architecture (`macos-arm64`, `macos-x64`, `linux-x64`, or `windows-x64`) along with `SHA256SUMS.txt` from [GitHub Releases](https://github.com/devmarkpro/daysplice/releases), verify the checksum, and place `daysplice` (`daysplice.exe` on Windows) on your `PATH`:

```sh
# macOS (verify checksum, extract, install)
shasum -a 256 -c SHA256SUMS.txt --ignore-missing
tar -xzf daysplice-macos-arm64.tar.gz
chmod +x daysplice
mkdir -p ~/.local/bin && mv daysplice ~/.local/bin/
daysplice --version

# Linux
sha256sum -c SHA256SUMS.txt --ignore-missing
tar -xzf daysplice-linux-x64.tar.gz
chmod +x daysplice
mkdir -p ~/.local/bin && mv daysplice ~/.local/bin/
```

```powershell
# Windows (PowerShell)
Get-FileHash .\daysplice-windows-x64.zip -Algorithm SHA256
Expand-Archive .\daysplice-windows-x64.zip -DestinationPath "$env:LOCALAPPDATA\Daysplice\bin"
& "$env:LOCALAPPDATA\Daysplice\bin\daysplice.exe" --version
```

> **OS signing notes:** Prebuilt macOS binaries are ad-hoc signed (`codesign --sign - --force`) rather than Apple Developer notarized, and Windows `.exe` binaries are unsigned. Always verify the SHA-256 checksum against `SHA256SUMS.txt` first; on macOS you may need `xattr -d com.apple.quarantine ~/.local/bin/daysplice` (or **System Settings → Privacy & Security**), and on Windows click **More info → Run anyway** on SmartScreen.

### Build and verify the standalone binary from source

```sh
npm run build:sea    # Builds dist/client, bundles CLI/server/MCP, runs node --build-sea -> dist/sea/daysplice[.exe] + .sha256
npm run verify:sea   # Runs the standalone binary with `node` removed from PATH against synthetic ActivityWatch data
```

### Tradeoffs of Node 26 SEA

- **Executable size:** ~142 MB on macOS arm64 (embeds Node 26 + V8 + ICU + SQLite + built web UI assets).
- **Per-platform artifacts:** One executable is built per OS/architecture (`macos-arm64`, `macos-x64`, `linux-x64`, `windows-x64`).
- **Signing & future desktop app:** Ad-hoc signing works locally on macOS; a future desktop milestone can explore Tauri with bundled ActivityWatch and full OS notarization/installers.

## Quick start (from source)

Build the CLI and link `daysplice` onto your `PATH` (make sure `npm prefix -g`/bin is on `PATH`):

```sh
npm run build
npm link
daysplice --help
daysplice --version
```

You can also run the built entrypoint directly without `npm link`: `./dist/cli/cli/main.js --help`.

## Global options

| Option | Env variable | Purpose |
| --- | --- | --- |
| `-h`, `--help` | — | Show help for the CLI or a specific subcommand. |
| `-V`, `--version` | — | Print the Daysplice CLI version and contract version. |
| `--data-dir <path>` | `DAYSPLICE_DATA_DIR` | Override the local data directory (`daysplice.sqlite`, `backups/`, `config.json`). |
| `--config <path>` | `DAYSPLICE_CONFIG_PATH` | Explicit path to owner-only `config.json` (`0600` on POSIX). |
| `--json` | — | Print machine-readable JSON where supported (`status`, `config show`, `config get`, `config set`, `config unset`, `mcp token create`). |

### Default data directory resolution

1. Explicit `--data-dir <path>`
2. `DAYSPLICE_DATA_DIR` environment variable
3. Repo-local `<repo>/data` only when invoked from the CLI's own Daysplice source checkout (not in standalone SEA mode)
4. OS-standard application data directory:
   - **macOS**: `~/Library/Application Support/Daysplice`
   - **Linux**: `$XDG_DATA_HOME/daysplice` (fallback `~/.local/share/daysplice`)
   - **Windows**: `%APPDATA%\Daysplice` (fallback `~/AppData/Roaming/Daysplice`)

## Commands

### `daysplice serve`

Starts the local loopback Fastify web UI and `/api/v1/*` API service (single SQLite writer):

```sh
daysplice serve --open
daysplice serve --open --demo
daysplice serve --host 127.0.0.1 --port 43110 --aw-url http://127.0.0.1:5600 --timezone Europe/Amsterdam
daysplice serve --no-serve-client --quiet
```

- Enforces loopback-only bind hosts (`127.0.0.1`, `localhost`, `::1`; wildcard `0.0.0.0`/`::` allowed only when `DAYSPLICE_CONTAINER_MODE=true` inside a container, while HTTP `Host`/`Origin` checks stay strictly loopback).
- Serves the stateless loopback Streamable HTTP MCP endpoint at `POST /mcp` (read-only by default; pass `--allow-mcp-write-proposals` or `DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS=true` to opt into UI-approved write proposals).
- Launches `--open` via OS-native non-shell commands (`open`, `xdg-open`, `%SystemRoot%\System32\rundll32.exe`).
- Handles `SIGINT` / `SIGTERM` with graceful shutdown.

### `daysplice status`

Probes the local loopback Daysplice service (`/api/v1/health`, `/api/v1/devices`) and read-only ActivityWatch server, inspects `config.json` and `dataDir` symlink/`0600` permissions, and exits `0` when ready or `1` when offline/degraded:

```sh
daysplice status
daysplice status --json
daysplice status --url http://127.0.0.1:43110 --aw-url http://127.0.0.1:5600
```

### `daysplice config show`

Prints resolved paths and non-secret effective settings (never prints API keys, bootstrap secrets, or MCP tokens/hashes):

```sh
daysplice config show
daysplice config show --json
```

### `daysplice config get`, `set`, and `unset`

Inspect or atomically update allowlisted non-secret settings in owner-only `config.json` (mode `0600`, serialized via `<configPath>.lock` while preserving API keys, MCP token hashes, and all other keys):

```sh
daysplice config get icons.fetchOnline
daysplice config get icons.fetchOnline --json
daysplice config set icons.fetchOnline false
daysplice config set icons.source duckduckgo
daysplice config set review.foldGapsUnderSeconds 0
daysplice config set reportingTimeZone Europe/Amsterdam
daysplice config unset icons.fetchOnline
daysplice config unset review.foldGapsUnderSeconds
```

- **Allowlisted dot-path keys:** `reportingTimeZone` (valid IANA timezone), `activityWatchUrl` (loopback `http://` or `https://` URL), `icons.enabled` (`true` | `false`), `icons.fetchOnline` (`true` | `false`), `icons.source` (`auto` | `duckduckgo` | `google`), and `review.foldGapsUnderSeconds` (whole number of seconds from `0` to `60`, default `1`; `0` folds nothing in **Intervals**).
- **Secret isolation:** Attempts to read, set, or unset secret keys (`activityWatchApiKey`, `mcpTokens`) or unknown keys fail with exit code `2` without modifying `config.json`.
- **Precedence:** CLI flags > environment variables (`DAYSPLICE_TIMEZONE`, `DAYSPLICE_AW_URL`, `DAYSPLICE_ICONS_ENABLED`, `DAYSPLICE_ICONS_FETCH_ONLINE`, `DAYSPLICE_ICONS_SOURCE`) > `config.json` > built-in defaults. Runtime icon and review preferences sync automatically with a running `daysplice serve` process; startup settings (`reportingTimeZone`, `activityWatchUrl`) take effect after restarting `daysplice serve`.

### `daysplice icons status`, `refresh`, and `clear`

Inspect, refresh, or clear the bounded owner-only local icon cache (`<data-dir>/icon-cache/`, max 500 entries / 25 MiB LRU, 30-day TTL, one-hour or 24-hour miss cache):

```sh
daysplice icons status
daysplice icons status --json
daysplice icons refresh --all
daysplice icons refresh --domain github.com
daysplice icons refresh --app Slack --json
daysplice icons clear
```

- **Privacy & SSRF guards:** `--domain` accepts only public registrable domains; full URLs, paths, queries, `localhost`, `.local`/`.internal`/`.lan`/`.corp`/`.home`/`.arpa`/`.test`, and IP addresses are rejected with exit code `2` without making any network requests.
- **Online toggle:** When `icons.fetchOnline` is `false` (via Settings or `daysplice config set icons.fetchOnline false`), site refreshes skip without making outbound requests while local OS app icons still refresh offline.
- **Failed lookups:** `status` counts failed lookups by reason (`untrusted-certificate`, `blocked-address`, `network`, `timeout`, `invalid-response`, `not-found`) and never lists the sites.
  Certificate, connection and timeout failures retry after one hour, and the others after 24 hours.
- **Certificates:** Icon lookups trust the operating system's certificate store as well as Node's bundled roots, so they work on networks that inspect HTTPS with a root your browser already trusts.
  An `untrusted-certificate` failure usually means that root is missing from the system store. After installing it, restart `daysplice serve` and refresh the cache.
  The same reason covers an expired certificate or one issued for a different host, which a new root doesn't fix. If icons still fail after a restart, check the computer's clock and the network's HTTPS inspection.
- **Live cache busting:** `refresh` and `clear` increment `cacheVersion` atomically in `<data-dir>/icon-cache/index.json` so open browser sessions pick up fresh icons via `?v=<cacheVersion>`.

### `daysplice mcp setup`

Run `daysplice mcp setup [claude|codex|agy|opencode] [--json]` to print registration and connection instructions. Omit the client name for all four. Replace the path in both snippets, register the token once and restart `daysplice serve`. See [MCP scopes and tools](mcp.md).

### `daysplice ai autopilot`

Complete the [first run](ai.md#autopilot) in Settings. Start `daysplice serve` with the same data directory as your CLI, then run:

```sh
daysplice ai autopilot token create
daysplice ai autopilot status --json
daysplice ai autopilot run --date yesterday --json
daysplice ai autopilot run --date 2026-03-09 --dry-run --wait
daysplice ai autopilot pause
daysplice ai autopilot resume
```

The command writes `autopilot.token` in the data directory and registers its SHA-256 digest in `config.json`. To rotate the credential, use `token create --token-file <new-path>`. Set `DAYSPLICE_AUTOPILOT_TOKEN_FILE` or pass `--token-file` on subsequent calls.
Use `--url` for a different loopback service address. `--dry-run` calls the provider without applying changes. `--week YYYY-MM-DD` requests the approved weekly review for that day. Choose today or one of the previous seven days. `--wait` raises the timeout from three minutes to fifteen.

Exit codes: `0` success or unchanged, `1` error, `2` quarantined, `3` offline or timeout, `4` disabled, paused or awaiting first review, `5` budget exhausted. After a timeout, check status before retrying.

### `daysplice ai doctor` and `daysplice ai setup`

Inspect locally installed Bring-your-own AI CLIs (`claude`, `codex`, `agy`, `opencode`), verify non-interactive flags, optionally run a fixed synthetic connectivity ping (`--live`, zero activity data), and persist your selected provider to owner-only `0600` `config.json`:

```sh
daysplice ai doctor
daysplice ai doctor --provider claude --live --json
daysplice ai setup
daysplice ai setup --provider claude --enable --yes --json
```

See [AI reference](ai.md) for process isolation invariants, error classes, and file-only `executablePath` configuration in `config.json`.

### `daysplice mcp token create`

Generates a 256-bit `dsp_mcp_...` token defaulting strictly to safe base read-only scopes (sensitive fields redacted, writes disabled unless explicitly granted via `--scopes`):

```sh
daysplice mcp token create \
  --id claude-readonly \
  --label "Claude Desktop" \
  --write-token-file ~/.config/daysplice/mcp.token \
  --register
```

- `--write-token-file <path>` creates a new owner-only (`0600`) secret file without following symlinks and omits plaintext secret output from stdout.
- `--register` serializes concurrent updates via `<configPath>.lock`, preserves all existing settings in `config.json`, rejects duplicate IDs/digests and unsafe permissions, and writes only `tokenSha256` atomically at mode `0600`.
- Restart any running `daysplice serve` process after adding or revoking tokens in `config.json`.

### `daysplice mcp serve`

Runs the local stdio MCP server targeting loopback Fastify (`stdout` carries exclusively MCP JSON-RPC frames; all notices write to `stderr`):

```sh
daysplice mcp serve --token-file ~/.config/daysplice/mcp.token
daysplice mcp serve --url http://127.0.0.1:43110 --token-file ~/.config/daysplice/mcp.token --allow-write-proposals
```

Passing tokens on the command line (`--token`, `--mcp-token`, `-t`) is forbidden so secrets never appear in process lists. See [MCP reference](mcp.md) for full MCP setup, scopes, and security details.

## Shell completions (`zsh`, `bash`, `fish`)

Completion scripts are generated directly from the CLI command registry so every subcommand, nested subcommand, short/long option, scope enum, and file/directory path hint stays up to date automatically.

### Zsh

```sh
mkdir -p ~/.zsh/completions
daysplice completion zsh > ~/.zsh/completions/_daysplice
```

Ensure your `~/.zshrc` includes `~/.zsh/completions` in `fpath` before `compinit`:

```zsh
fpath=(~/.zsh/completions $fpath)
autoload -Uz compinit && compinit
```

Alternatively, load directly in `~/.zshrc` **after** `compinit` (so `compdef` is already defined):

```zsh
autoload -Uz compinit && compinit
eval "$(daysplice completion zsh)"
```

### Bash

With `bash-completion` 2.x (standard on Linux and Homebrew Bash on macOS):

```sh
mkdir -p ~/.local/share/bash-completion/completions
daysplice completion bash > ~/.local/share/bash-completion/completions/daysplice
```

Or add directly to `~/.bashrc` (works on macOS stock Bash 3.2 and Bash 4/5 without requiring `bash-completion` 2.x):

```bash
eval "$(daysplice completion bash)"
```

### Fish

```sh
mkdir -p ~/.config/fish/completions
daysplice completion fish > ~/.config/fish/completions/daysplice.fish
```
