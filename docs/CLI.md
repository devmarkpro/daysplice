# Daysplice CLI

Daysplice ships an extensible `daysplice` CLI backed by a single declarative command registry (`src/cli/registry.ts`). Bare `daysplice` prints help instead of starting the server.

## Quick start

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
| `--json` | — | Print machine-readable JSON where supported (`status`, `config show`, `mcp token create`). |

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

- Enforces loopback-only bind hosts (`127.0.0.1`, `localhost`, `::1`).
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

Passing tokens on the command line (`--token`, `--mcp-token`, `-t`) is forbidden so secrets never appear in process lists. See [docs/MCP.md](MCP.md) for full MCP setup, scopes, and security details.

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
