# Change: Build the daysplice CLI foundation, OS data paths, serve, status, and config show (#54)

## Why
Daysplice currently launches only via `npm` scripts (`npm start`, `npm run mcp`) with a repo-relative `./data` directory. Preparing for standalone CLI usage, shell completions (#56), self-contained Node 26 SEA executables (#57), and future resource subcommands (`entries`, `projects`, `categories`, `rules`, `reports`, `undo`) requires a clean, extensible `daysplice` CLI layer backed by a single declarative command registry and OS-standard app data paths.

## What Changes
- **Dedicated CLI layer & boundaries (`src/cli/`, `tsconfig.cli.json`, `eslint.config.mjs`, `package.json`)**:
  - Add `src/cli/` compiled via `tsconfig.cli.json` → `dist/cli/`, wired as `package.json` `"bin": { "daysplice": "./dist/cli/cli/main.js" }`.
  - Enforce ESLint layer rules: `src/cli/` forbids DOM/React/client/SQLite direct imports and restricts `fetch` strictly to `src/cli/httpClient.ts` (loopback-only, no redirects, 256 KiB cap); lower layers cannot import `src/cli/`.
- **Declarative command registry, parser & help (`src/cli/registry.ts`, `parser.ts`, `help.ts`)**:
  - Define one declarative command/option tree driving bare `daysplice` help, `-h/--help`, `<cmd> --help`, `-V/--version`, strict argument parsing (exit code `2` on unknown commands/flags or invalid values), and future `mcp` (#55), `completion` (#56), and resource commands.
- **OS-standard data paths (`src/cli/paths.ts`)**:
  - Resolve `--data-dir` → `DAYSPLICE_DATA_DIR` → repo-local `./data` (inside a Daysplice source checkout) → OS-standard app data dir (`~/Library/Application Support/Daysplice` on macOS, `$XDG_DATA_HOME/daysplice` / `~/.local/share/daysplice` on Linux, `%APPDATA%\Daysplice` on Windows).
  - Inspect `config.json` symlink and owner-only (`0600`) permission health without exposing secrets.
- **Core commands (`src/cli/commands/{serve,status,config}.ts`)**:
  - `daysplice serve` with `--host`, `-p/--port`, `--aw-url`, `--timezone`, `--open`, `--demo`, `--no-serve-client`, `--proposal-ttl`, `--quiet`, graceful shutdown, loopback-only host checks, and non-shell OS browser launching.
  - `daysplice status` checking loopback Daysplice `/api/v1/health` + `/api/v1/devices` and read-only ActivityWatch reachability/devices, plus resolved paths and config permission health (`--url`, `--aw-url`, `--json`).
  - `daysplice config show` printing resolved paths and non-secret effective settings via `toPublicServerConfig` (`--json`).

## Impact
- Closes #54 (`07 · Standalone CLI & packaging` milestone).
- Unblocks #55 (`daysplice mcp`), #56 (`daysplice completion`), and #57 (Node 26 SEA standalone executable).
- Keeps `npm start`, `npm run dev`, and existing server/MCP boundaries backward-compatible.
