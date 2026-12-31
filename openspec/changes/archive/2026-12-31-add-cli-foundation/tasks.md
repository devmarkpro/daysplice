# Tasks: Build the daysplice CLI foundation, OS data paths, serve, status, and config show (#54)

- [x] 1. CLI layer setup, TypeScript config, ESLint boundaries, and package bin
  - [x] 1.1 Add `tsconfig.cli.json`, update `package.json` (`"bin": { "daysplice": "./dist/cli/cli/main.js" }`, `build:cli`, `build`, `typecheck`), and add `src/cli/` ESLint boundary rules in `eslint.config.mjs` (plus forbid lower layers from importing `src/cli/`).
  - [x] 1.2 Add `src/cli/paths.ts` for OS-standard data directory resolution (`darwin`, `linux`/XDG, `win32`, realpath-verified repo checkout fallback, explicit overrides) and `config.json` / `dataDir` permission and symlink inspection.

- [x] 2. Declarative command registry, strict argument parser, and help formatter
  - [x] 2.1 Add `src/cli/registry.ts` defining `GLOBAL_OPTIONS` and `CLI_COMMAND_TREE` (`serve`, `status`, `config show`) with bound `handlerId`s and metadata ready for #55 (`mcp`), #56 (`completion`), and future resource commands.
  - [x] 2.2 Add `src/cli/parser.ts` and `src/cli/help.ts` supporting bare `daysplice` help, `-h/--help`, `<cmd> --help`, `-V/--version`, global/command flags, short flags, `--flag=value`, strict validation (including rejecting empty string values), and exit code `2` on usage errors.

- [x] 3. Loopback HTTP client and core commands (`serve`, `status`, `config show`)
  - [x] 3.1 Add `src/cli/httpClient.ts` (strict loopback-only `fetch`, `redirect: "error"`, timeout, 256 KiB byte cap, redacted URL parse errors, Zod response validation for `/api/v1/health` and `/api/v1/devices`).
  - [x] 3.2 Add `src/cli/browser.ts` (safe async non-shell OS browser launcher validating loopback HTTP URLs with absolute `rundll32.exe` path on Windows and trusted cwd) and `src/cli/commands/serve.ts`, `status.ts`, `config.ts`, plus `src/cli/run.ts` and `src/cli/main.ts` (`#!/usr/bin/env node` with `process.exitCode`).

- [x] 4. Comprehensive tests, documentation, reviews, and OpenSpec archive
  - [x] 4.1 Add unit tests (`tests/cli/paths.test.ts`, `tests/cli/parser.test.ts`, `tests/cli/commands.test.ts`), isolated process integration tests (`tests/cli/cli.integration.test.ts`), and built-executable Playwright tests (`e2e/cli.spec.ts`) covering bare help, `--help`, `--version`, usage errors, OS path resolution, permission/symlink checks, `config show` secret redaction and error diagnostics, `status` ready/missing-watchers/offline/degraded, and `serve` startup, `--config` precedence, `--open` async error reporting, and graceful shutdown against a fake upstream.
  - [x] 4.2 Update `README.md`, `AGENTS.md`, `docs/ROADMAP.md`, and `.coderabbit.yaml` with `src/cli/` boundaries and `daysplice` CLI usage.
  - [x] 4.3 Run full `npm run check`, independent Air regular reviewer, dedicated Air security reviewer, and local CodeRabbit CLI review; resolve all validated findings; archive OpenSpec change; open signed PR and verify green CI + Sonar zero issues/hotspots before merge.
