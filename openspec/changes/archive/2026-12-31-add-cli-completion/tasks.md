# Tasks: Add zsh, bash, and fish shell completions generated from the CLI registry (#56)

- [x] 1. Declarative registry entry and completion command
  - [x] 1.1 Register `completion <zsh|bash|fish>` (`handlerId: "completion"`) in `src/cli/registry.ts` with positional enum `["zsh", "bash", "fish"]` and clear installation guidance.
  - [x] 1.2 Implement `src/cli/completions.ts` with strict identifier validation and pure, deterministic, safely escaped registry-driven generators for `zsh` (`_sequence` comma helpers, `--long=` inline values, localized `curcontext`), `bash` (Bash 3.2+ compatible `COMP_WORDBREAKS` `:`/`=` word reassembly, colon ltrim, `compopt -o filenames`, positional counting), and `fish` (inline `--opt=` stripping, positional counting, file/dir hints).
  - [x] 1.3 Implement `src/cli/commands/completion.ts`, wire `"completion"` in `src/cli/run.ts` (forwarding `positionals` cleanly), and export helpers from `src/cli/index.ts`.

- [x] 2. Comprehensive tests, built-CLI E2E check, documentation, and reviews
  - [x] 2.1 Add `tests/cli/completions.test.ts` verifying determinism, 100% registry coverage across `zsh`/`bash`/`fish`, synthetic future-command extensibility, minimal empty trees, hostile identifier rejection, CLI exit codes (`0` / `2`), native parser checks (`bash -n`, `zsh -n`, `fish -n`), and real runtime completion probes in `bash`, `fish`, and `zsh`.
  - [x] 2.2 Extend `e2e/cli.spec.ts` to run built `daysplice completion zsh|bash|fish` and validate syntax via available shells.
  - [x] 2.3 Add `docs/CLI.md` (with `npm link`, `compinit` ordering, and Bash 3.2 vs bash-completion 2.x setup) and update `README.md`, `AGENTS.md`, and `.coderabbit.yaml`.
  - [x] 2.4 Run full `npm run check`, independent Air regular reviewer, and local CodeRabbit CLI review; fix all validated findings; archive OpenSpec change; push signed PR and verify green CI + Sonar zero issues/hotspots before merge.
