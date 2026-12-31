# cli-completion Specification

## Purpose

Generate deterministic, syntax-valid `zsh`, `bash`, and `fish` shell completion scripts directly from the declarative `daysplice` CLI command registry so every subcommand, nested subcommand, option, enum value, and file/directory hint stays automatically synchronized.

## ADDED Requirements

### Requirement: `daysplice completion <zsh|bash|fish>` subcommand
The `daysplice` CLI SHALL provide `daysplice completion <zsh|bash|fish>` printing the requested shell completion script to `stdout` and exiting `0`, printing shell installation instructions in `daysplice completion --help`, and rejecting missing shells, unsupported shells, or `--json` with exit code `2`.

#### Scenario: Printing completion scripts and rejecting invalid invocations
- **WHEN** a user runs `daysplice completion zsh`, `daysplice completion bash`, `daysplice completion fish`, `daysplice completion --help`, or passes an unsupported shell or `--json`
- **THEN** valid shells print deterministic completion scripts to `stdout` and exit `0`, `--help` includes installation commands for `zsh`, `bash`, and `fish`, and missing/unknown shells or `--json` write an error to `stderr` and exit `2`

### Requirement: Deterministic registry-driven completion generation, identifier safety, and behavioral validity
All `zsh`, `bash`, and `fish` completion scripts SHALL be generated solely by traversing `CLI_COMMAND_TREE` and `GLOBAL_OPTIONS`, rejecting unsafe registry identifiers/values, covering every top-level/nested command, short/long option, single and comma-separated enum (including colon-containing `MCP_ALL_SCOPES`), and file/directory hint, and passing native syntax and runtime completion checks.

#### Scenario: Validating registry completeness, nested global-flag paths, inline comma-separated scopes, and shell syntax
- **WHEN** automated tests generate `zsh`, `bash`, and `fish` scripts from `CLI_COMMAND_TREE` (and custom/minimal/hostile trees) and run native syntax (`bash -n`, `zsh -n`, `fish -n`) plus runtime completion probes (`daysplice --data-dir /tmp mcp <TAB>`, `--scopes read:dev<TAB>`, `--scopes=read:devices,read:t<TAB>`, and filled positional `daysplice completion zsh <TAB>`)
- **THEN** every registered command, option, enum, and path hint is covered, hostile identifiers throw before script emission, all available shell parsers exit `0`, and runtime probes complete nested subcommands, colon/comma scopes (without duplicating prefixes), and stop repeating filled positionals
