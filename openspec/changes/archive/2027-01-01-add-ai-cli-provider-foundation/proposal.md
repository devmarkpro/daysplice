# Change: Add configurable local AI CLI provider foundation (#105)

## Why

Daysplice users already run authenticated local AI coding CLIs (**Claude Code**, **OpenAI Codex**, **Antigravity**, and **OpenCode**) under their own accounts and policies. Reusing those CLIs behind one strict, isolated provider interface unlocks Milestone `09 · Bring-your-own AI` without storing API keys, bundling models, introducing a Daysplice cloud, or breaking zero-Node SEA packaging (`dist/sea/daysplice`). Because external CLIs change flags across versions, capability verification, hardened process isolation, serialized execution, and doctor diagnostics must land first—before any ActivityWatch or timeline data ever leaves Daysplice.

## What Changes

- **Versioned AI provider contracts (`src/contracts/ai.ts`) and fixtures (`fixtures/contracts/ai-providers.v1.json`, `fixtures/contracts/ai-run-error.v1.json`):** Define provider kinds (`claude`, `codex`, `agy`, `opencode`, plus display-only `demo`), transport (`cli` | `demo`), availability/version/flag status, allowlisted model/effort preferences, structured error classes (`not-installed`, `not-authenticated`, `unsupported-version`, `rate-limited`, `timeout`, `cancelled`, `output-too-large`, `invalid-output`, `policy-violation`, `provider-error`), and run/test envelopes.
- **Hardened server provider runtime (`src/server/ai/`):**
  - `process.ts` as the single AI subprocess module permitted to import `node:child_process` (enforced by ESLint alongside the narrow macOS icon extractor exemption in `src/server/icons/localApps.ts`), spawning with `shell: false`, isolated empty `0700` temp `cwd`, process-group teardown (`SIGTERM` → `SIGKILL` after 3s), stdin-only payload delivery, strict environment allowlist stripping `DAYSPLICE_*` and ActivityWatch keys, `1 MiB` stdout cap, `64 KiB` stderr ring buffer (never logged verbatim), streaming tool-use checks, and Windows shell-shim refusal.
  - Per-CLI adapters (`providers/{claude,codex,agy,opencode}.ts`) behind an extensible `AiProvider` interface (`transport: "cli"`), verifying required non-interactive flags via `--help` before executing and strictly validating parsed JSON output with Zod.
  - `doctor.ts` and a serialized run queue (`queue.ts`: 1 active, up to 3 queued, cancellation, `"interactive"` ahead of `"background"` priority).
  - Authenticated loopback UI routes (`GET/PATCH /api/v1/ai/providers`, `POST /api/v1/ai/providers/:id/test`) enforcing Host/Origin/CSRF/UI-session checks, rejecting MCP Bearer tokens (`403`), rejecting any browser-supplied `executablePath` (`400`), and sending only a fixed synthetic ping on test connection.
- **Owner-only `config.json` `ai` block:** Persist master `ai.enabled` (default `false`), `activeProvider`, `timeoutMs`, and per-provider allowlisted `model`/`effort` atomically at mode `0600`, while keeping custom `executablePath` and optional `allowedModels` strictly file-only (never accepted over HTTP).
- **CLI (`src/cli/`):** Register `daysplice ai doctor [--provider <id>] [--live] [--timeout <ms>] [--json]` and `daysplice ai setup [--provider <id>] [--enable] [--yes] [--json]` in `src/cli/registry.ts`, with synchronized `zsh`/`bash`/`fish` shell completions and zero-Node SEA verification (`npm run verify:sea`).
- **Client (`src/client/ai/`, `src/client/settings/SettingsView.tsx`):** Integrate the **Local AI providers** controls into Settings → **AI & MCP** (master switch OFF by default, detected providers with versions/flags, allowlisted model & effort pickers, **Test connection** sending only a synthetic ping, actionable error states, unsaved-draft guard, and a labeled **Demo provider** in `/demo` with zero `/api/*` requests).
- **Documentation & guardrails:** Add `docs/AI.md`; update `docs/STACK.md`, `docs/ROADMAP.md`, `docs/CLI.md`, `docs/DESIGN.md`, `README.md`, `AGENTS.md`, `eslint.config.mjs`, and `.coderabbit.yaml`.

## Out of Scope

- Sending any ActivityWatch or timeline activity data (#106).
- Local HTTP model providers (Ollama, LM Studio, OpenAI-compatible endpoints) and browser API-key storage.
- Scheduled or unattended background AI runs (#113).
