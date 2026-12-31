# Change: Add zsh, bash, and fish shell completions generated from the CLI registry (#56)

## Why
The `daysplice` CLI now exposes nested subcommands (`serve`, `status`, `config show`, `mcp serve`, `mcp token create`) and typed options with enum values and file/directory hints, and will grow with future resource commands (`entries`, `projects`, `categories`, `rules`, `reports`, `undo`). Generating `zsh`, `bash`, and `fish` completion scripts directly from the single declarative CLI registry (`src/cli/registry.ts`) ensures tab completion stays complete, deterministic, and drift-free without hand-maintained shell scripts.

## What Changes
- **Declarative registry & command (`src/cli/registry.ts`, `src/cli/commands/completion.ts`, `src/cli/run.ts`)**:
  - Register `daysplice completion <zsh|bash|fish>` (`handlerId: "completion"`) with positional enum `shell` (`zsh`, `bash`, `fish`) and clear shell installation snippets in `daysplice completion --help`.
  - Reject `--json` or unsupported shell names with exit code `2`.
- **Registry-driven completion generators (`src/cli/completions.ts`)**:
  - Generate deterministic `zsh`, `bash`, and `fish` completion scripts directly by walking `CLI_COMMAND_TREE` and `GLOBAL_OPTIONS`.
  - Complete top-level commands, arbitrarily nested subcommands (`config show`, `mcp serve`, `mcp token create`, `completion`), short/long flags, single enums (`zsh`, `bash`, `fish`), comma-separated enums (`--scopes` with all `MCP_ALL_SCOPES`), and file/directory path hints (`--data-dir`, `--config`, `--token-file`, `--write-token-file`).
  - Escape all descriptions and tokens safely per shell syntax.
- **Automated validation & docs (`tests/cli/completions.test.ts`, `e2e/cli.spec.ts`, `docs/CLI.md`, `README.md`, `AGENTS.md`)**:
  - Verify determinism, 100% registry coverage (every registered command, nested subcommand, short/long flag, enum value, and path hint appears in all three scripts), custom-tree extensibility, and real shell syntax parsing via `bash -n`, `zsh -n`, and `fish -n` when available on `PATH`.
  - Add `docs/CLI.md` documenting CLI commands and `zsh`/`bash`/`fish` completion installation.

## Impact
- Closes #56 (`07 · Standalone CLI & packaging` milestone).
- Unblocks #57 (Node 26 SEA standalone executable with built-in completions).
