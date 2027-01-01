# settings-management Specification

## Purpose

Provide a unified `/settings` (and `/demo/settings`) workspace view backed by authenticated `/api/v1/settings` routes and matching `daysplice config get / set / unset` CLI commands with strict secret isolation, owner-only `0600` persistence, registry-driven shell completions, and zero-network demo parity.

## ADDED Requirements

### Requirement: Authenticated secret-free `/api/v1/settings` API and owner-only persistence
The service SHALL expose `GET` and `PATCH /api/v1/settings` on loopback with `Cache-Control: no-store`, UI-session auth (`401` anonymous, `403` Bearer/MCP), `preParsing` CSRF and `Origin` checks on `PATCH`, and strict Zod validation rejecting sensitive or startup-only fields with `400`. Saved preferences SHALL persist atomically to `0600` `config.json` without touching secrets and survive restart.

#### Scenario: Reading, updating, rejecting forbidden fields, and persisting settings across restart
- **WHEN** an authenticated UI session calls `GET /api/v1/settings` and `PATCH /api/v1/settings` with `{ icons: { fetchOnline: false, source: "duckduckgo" } }`, while anonymous callers, MCP Bearer tokens, missing-CSRF callers, and payloads containing `mcpTokens`, `activityWatchApiKey`, or `executablePath` also call `/api/v1/settings`, and the server then restarts against the same `dataDir`
- **THEN** authenticated `GET` and `PATCH` return valid secret-free `SettingsResponseV1` payloads reflecting the updated `icons` values, `config.json` remains mode `0600` with pre-existing `activityWatchApiKey` and `mcpTokens` intact, the restarted server loads the persisted values, anonymous requests fail with `401`, MCP tokens and missing-CSRF/Origin requests fail with `403`, forbidden/unknown fields fail with `400`, and `POST`/`PUT`/`DELETE` fail with `405`

### Requirement: CLI `daysplice config get`, `set`, and `unset` commands with registry-generated completions
The `daysplice` CLI SHALL register `config get <key>`, `config set <key> <value>`, and `config unset <key>` in `src/cli/registry.ts` for allowlisted dot-path keys (`reportingTimeZone`, `activityWatchUrl`, `icons.enabled`, `icons.fetchOnline`, `icons.source`). Commands SHALL validate typed values strictly, update owner-only `0600` `config.json` atomically without touching or printing secrets, show `icons` in `config show`, and emit synchronized `zsh`, `bash`, and `fish` completions.

#### Scenario: Reading, setting, unsetting, rejecting invalid or secret keys, and verifying shell completions and SEA execution
- **WHEN** a user runs `daysplice config set icons.fetchOnline false`, `daysplice config get icons.fetchOnline --json`, `daysplice config set icons.source duckduckgo`, `daysplice config set reportingTimeZone Europe/Amsterdam`, `daysplice config unset icons.fetchOnline`, `daysplice config show --json`, attempts `daysplice config get activityWatchApiKey`, `daysplice config set mcpTokens []`, `daysplice config set icons.fetchOnline maybe`, or `daysplice config set activityWatchUrl https://example.com`, and generates `daysplice completion zsh|bash|fish` (including in zero-Node SEA verification)
- **THEN** valid `set`/`get`/`unset` commands update `config.json` atomically at mode `0600` while preserving existing `activityWatchApiKey` and `mcpTokens` (never printing secrets/hashes), `get` reports the effective value and source (`config`/`env`/`default`), invalid or secret keys and invalid values exit `2` without modifying `config.json`, symlinked or `0644` `config.json` files fail cleanly with exit `1`, and generated `zsh`/`bash`/`fish` completion scripts include `get`, `set`, `unset` and all five valid keys

### Requirement: Unified `/settings` workspace view with history preservation and Demo parity
The web client SHALL provide a **Settings** view at `/settings` and `/demo/settings` preserving active device, basis, filters, and return context across Back/Forward. It SHALL render sectioned Daybreak controls (**Appearance**, **Icons & privacy**, **Data & storage**, **AI & MCP**) even when ActivityWatch is offline, guard unsaved drafts, avoid horizontal overflow across viewports and themes, and make zero `/api/*` requests in Demo.

#### Scenario: Navigating to Settings, editing Appearance and Icons & privacy, guarding unsaved drafts, and verifying responsive Demo parity
- **WHEN** a person navigates from a filtered Day or Month view to **Settings** (live or `/demo/settings`, or legacy `/?view=settings`), changes Appearance and edits **Icons & privacy**, attempts to navigate away or press browser Back before saving, keeps editing then saves, reloads, and navigates Back/Forward across `1440px`, `1024px`, `961px`, `390px`, and `195px` viewports in light, dark, and custom-accent themes
- **THEN** the unsaved draft prompts with **Keep editing** focused first and keeps the draft and URL intact when kept, saving persists the changes (in `config.json` in live mode; in-memory with zero `/api/*` requests in `/demo`), **Data & storage** displays resolved secret-free paths without leaking secrets, **← Back to review** and Back/Forward restore the originating view, date, device, basis, and filters cleanly, and every viewport remains keyboard-accessible and overflow-free
