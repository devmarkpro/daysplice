# Design: Registry-generated shell completions (#56)

## Architectural Decisions

### 1. Single source of truth in `src/cli/registry.ts`
- `generateCompletionScript(shell, root, globalOptions)` in `src/cli/completions.ts` takes `CliCommandSpec` and `readonly CliOptionSpec[]` as pure inputs and recursively traverses all subcommands, positionals, and options.
- Zero command names, flag names, scope names, or path hints are hardcoded inside `src/cli/completions.ts`, guaranteeing automatic synchronization as future commands are added to `CLI_COMMAND_TREE`.

### 2. Per-shell generator design
- **Zsh (`#compdef daysplice`)**:
  - Emits one `_daysplice` root function plus recursive helper functions `_daysplice_<path>` for every command node.
  - Uses `_arguments -C` with escaped descriptions, `_files -/` for `pathHint: "dir"`, `_files` for `pathHint: "file"`, `(val1 val2 ...)` for single enums, and `_values -s ,` for `commaSeparated: true` enum options (`--scopes`).
  - Supports both `$fpath` autoloading (`_daysplice`) and direct `eval "$(daysplice completion zsh)"` via `$funcstack[1]` check.
- **Bash (`complete -F _daysplice_completions daysplice`)**:
  - Walks `COMP_WORDS` skipping known value-taking flags (derived from the registry) to determine the active command path even when global flags appear before subcommands.
  - Completes previous option values (`compgen -d` for `dir`, `compgen -f` for `file`, comma-preserving prefix completion for `commaSeparated` enums, `compgen -W` for single enums) and completes flags or subcommands/positionals for the active command path.
- **Fish (`complete -c daysplice`)**:
  - Disables default file completion (`complete -c daysplice -f`) and defines `__daysplice_cmd_path` + `__daysplice_is_path` + `__daysplice_complete_csv` helpers derived from registry value-taking flags.
  - Emits per-path completions for subcommands, positional enums, short/long flags, `-F` (files), `(__fish_complete_directories)` (dirs), single enums, and comma-separated enum values.

### 3. Determinism, safety, and parser verification
- All generated output is pure, deterministic, and newline-terminated.
- Every description and value is shell-escaped for its target shell (single-quote escaping, plus zsh `_arguments` bracket/colon escaping).
- Automated tests verify:
  1. Every registered command, nested subcommand, short flag, long flag, and enum value in `CLI_COMMAND_TREE` + `GLOBAL_OPTIONS` is present in all three generated scripts.
  2. Adding a synthetic future command to a test registry tree automatically appears in all three generated scripts.
  3. Real shell syntax validation (`bash -n`, `zsh -n`, `fish -n`) passes with exit code `0` for every shell installed on the host/CI runner (at least `bash` is required on Linux/macOS CI).
