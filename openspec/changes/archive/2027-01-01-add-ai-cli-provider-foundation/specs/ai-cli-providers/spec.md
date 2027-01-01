# ai-cli-providers Specification

## Purpose

Provide a hardened, configurable local AI CLI provider foundation (`claude`, `codex`, `agy`, `opencode`) with version/flag diagnostics, serialized execution, authenticated loopback UI controls, CLI doctor/setup commands, and zero-network Demo parity before any timeline or ActivityWatch data is disclosed to AI models.

## ADDED Requirements

### Requirement: Hardened local CLI subprocess boundary and Fake CLI verification
The server SHALL isolate all AI CLI subprocess execution inside `src/server/ai/process.ts` (enforced by ESLint). Every run SHALL spawn with `shell: false`, an empty `0700` temp `cwd` removed on exit, a strict env allowlist stripping `DAYSPLICE_*` and ActivityWatch keys, stdin-only prompt delivery, process-group timeout/cancel cleanup (`<= 3s`), a `1 MiB` stdout cap, a `64 KiB` redacted stderr buffer, Windows shim refusal, `--help` flag checks, tool-use rejection, and Zod output validation.

#### Scenario: Verifying all spawn invariants and all ten error classes with deterministic Fake CLI doubles
- **WHEN** the AI provider runtime executes `claude`, `codex`, `agy`, and `opencode` against deterministic Fake CLI doubles covering `ok`, `slow`, `hang` (timeout/cancel with child descendant), `crash`, `garbage`, `oversized` (> 1 MiB stdout), `schema-violation`, `tool-use-event`, `unsupported-flag`, `auth-error`, `rate-limit`, missing binary, and a Windows `.cmd` shim
- **THEN** successful runs pass the prompt strictly via stdin with zero payload text in `argv`, execute inside an empty `0700` temp directory deleted after exit, omit `DAYSPLICE_*` and `AW_*` environment variables, validate structured JSON via Zod, and every failure maps cleanly to its actionable error class (`not-installed`, `not-authenticated`, `unsupported-version`, `rate-limited`, `timeout`, `cancelled`, `output-too-large`, `invalid-output`, `policy-violation`, `provider-error`) while terminating process groups within 3 seconds and keeping raw stderr out of logs and API payloads

### Requirement: Serialized prioritized run queue
The server SHALL serialize AI CLI runs through a bounded queue allowing at most `1` active run and `3` queued runs, running `"interactive"` requests ahead of `"background"` requests, supporting `AbortSignal` cancellation for active and queued runs, and cancelling all runs cleanly during service shutdown or restart.

#### Scenario: Interactive priority, queue capacity limit, and clean cancellation
- **WHEN** an AI run is active, background and interactive runs are queued, a queued or active run is cancelled, and an extra run arrives when the queue already holds 3 pending runs
- **THEN** interactive runs execute before queued background runs once the active slot clears, cancelled runs resolve cleanly with `cancelled` without spawning or leaving orphan subprocesses, and excess requests fail cleanly without exceeding the queue cap

### Requirement: Authenticated UI-only `/api/v1/ai/*` routes and file-only executable path policy
The service SHALL expose `GET` and `PATCH /api/v1/ai/providers` and `POST /api/v1/ai/providers/:id/test` on loopback with `Cache-Control: no-store`, enforcing Host, Origin, CSRF, and UI-session policy while rejecting MCP tokens with `403`. Browser payloads SHALL only select server-resolved providers and allowlisted model/effort values, rejecting `executablePath` with `400`. Test connection SHALL send only a fixed synthetic ping with zero activity data.

#### Scenario: Reading providers, updating preferences, testing synthetic connectivity, and rejecting unsafe requests
- **WHEN** an authenticated UI session reads `GET /api/v1/ai/providers`, updates `PATCH /api/v1/ai/providers`, and triggers `POST /api/v1/ai/providers/claude/test`, while anonymous callers, MCP Bearer tokens, missing-CSRF callers, and payloads supplying `executablePath` or non-allowlisted models also call `/api/v1/ai/*`
- **THEN** authenticated reads and updates persist non-secret AI settings atomically to `0600` `config.json` without modifying file-only `executablePath` or secrets, test connection sends only the fixed synthetic ping and returns structured latency/version or actionable `AiRunErrorV1`, anonymous and missing-CSRF requests fail with `401`, MCP tokens and missing-Origin requests fail with `403`, `executablePath` and unknown-model payloads fail with `400`, and unsupported methods fail with `405`

### Requirement: CLI `daysplice ai doctor` and `daysplice ai setup` with completions and SEA parity
The `daysplice` CLI SHALL register `ai doctor` and `ai setup` in `src/cli/registry.ts` with synchronized `zsh`, `bash`, and `fish` completions. `ai doctor` SHALL verify binary paths, versions, and required flags, running the fixed synthetic ping only with `--live`. `ai setup` SHALL detect installed CLIs, require confirmation (or `--yes`), and atomically update `0600` `config.json`. Both SHALL pass zero-Node SEA verification without touching SQLite or ActivityWatch.

#### Scenario: Running doctor, live ping, setup, completions, and zero-Node SEA verification
- **WHEN** a user runs `daysplice ai doctor --json`, `daysplice ai doctor --provider claude --live --json`, `daysplice ai setup --provider claude --enable --yes --json`, generates `daysplice completion zsh|bash|fish`, and runs `daysplice ai doctor --json` inside the zero-Node SEA executable
- **THEN** `doctor` reports accurate availability, version, and flag verification (and live synthetic ping status only with `--live`), `setup` writes `0600` `config.json` while preserving existing secrets and custom `executablePath`, shell completions include `ai`, `doctor`, and `setup`, and SEA verification succeeds with `node` removed from `PATH`

### Requirement: Settings AI Providers UI with off-by-default switch and zero-network Demo provider
The web client SHALL render Local AI CLI provider controls in Settings (**AI & MCP** section) with the master AI switch OFF by default, showing detected providers, versions, allowlisted model and effort pickers, **Test connection** (synthetic ping only), actionable error messages, and unsaved-draft protection. In `/demo`, the UI SHALL render a clearly labeled **Demo provider** and make zero `/api/*` requests across desktop and phone viewports in light, dark, and custom-accent themes.

#### Scenario: Configuring providers in live Settings and inspecting Demo provider with zero network requests
- **WHEN** a person opens `/settings` (live) or `/demo/settings` (demo), navigates to **AI & MCP**, toggles the master AI switch, picks an allowlisted model/effort, refreshes detection while dirty, encounters a failed save then retries, saves changes, reverts preferences back via UI controls, and clicks **Test connection** across `1440px`, `1024px`, and `390px` viewports in light, dark, and custom-accent themes
- **THEN** live mode persists preferences via `/api/v1/ai/providers` and reports synthetic ping results or actionable errors without sending activity data, failed saves retain the draft and existing persisted settings while focusing an actionable retry banner, refreshing detection preserves dirty drafts, **Reset AI changes** discards unsaved edits and saving prior values restores previous persisted preferences cleanly, `/demo/settings` displays the labeled **Demo provider** and succeeds locally with zero `/api/*` requests, unsaved changes trigger the draft guard, and all viewports remain keyboard-accessible and overflow-free
