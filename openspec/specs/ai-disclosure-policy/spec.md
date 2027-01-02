# ai-disclosure-policy Specification

## Purpose

Give the user verifiable, default-minimal control over every byte disclosed to local AI CLIs through a persisted disclosure policy, pure-domain privacy-safe packet builder, `packetHash`-bound `<PayloadInspector>`, and secret-free local run ledger.

## Requirements

### Requirement: Private-browsing propagation and default-minimal disclosure policy
Timeline reconstruction SHALL carry an explicit `privateBrowsing` flag onto active browser spans without merging private and regular slices. The AI disclosure policy SHALL default `appNames`, `siteDomains`, and `workBlockLabels` to `true`, default `windowTitles`, `minimizedUrlPaths`, `privateNotes`, and `rulePatterns` to `false`, exclude password managers by default, and always replace real device hostnames with `"Device A"`.

#### Scenario: Protecting private browsing, sanitizing titles, reconciling exclusions, and enforcing zero-leak invariants
- **WHEN** `buildAiPacket` processes synthetic timelines containing private-browsing windows, password managers, excluded apps/subdomains/projects/categories in both `omit` and `private` modes, emails and secret tokens inside titles, URLs with query strings, notes, and real device hostnames
- **THEN** serialized packets never contain real hostnames, private-browsing titles, excluded app/domain strings, disabled titles/notes/URL paths, query strings, or secrets; enabled titles strip emails and secret-like tokens and cap at 120 chars; `omit` and `private` modes reconcile excluded duration via explicit fact tokens; and over-budget packets compact deterministically (`dropped-titles` → `merged-small-sessions` → `capped-top-tools`)

### Requirement: Persisted policy, widening auto-revocation, and secret-free run ledger
SQLite migration `006_ai_policy_and_runs` SHALL persist `ai_disclosure_policy` (with monotonic `policyRevision` and `(feature, providerId, policyRevision)` remembered approvals) and metadata-only `ai_runs` behind a verified pre-migration backup with exact `inMemoryRepository` parity. Widening disclosure SHALL automatically revoke remembered approvals. Neither `ai_runs` nor server logs SHALL store packet text, AI output text, or stderr.

#### Scenario: Migrating storage, revoking widened approvals, persisting across restart, and forgetting AI history
- **WHEN** a database migrates through `006_ai_policy_and_runs`, saves a remembered approval at revision N, widens disclosure (turning on a field or removing an exclusion), records metadata runs, restarts SQLite, and invokes **Forget AI history** (`DELETE /api/v1/ai/runs`)
- **THEN** pre-migration backup verification passes, widening increments `policyRevision` and clears remembered approvals, persisted policy and run metadata survive restart without storing raw payload/output/stderr text, and **Forget AI history** removes all stored run rows cleanly

### Requirement: Authenticated UI-only policy, preview, and run-ledger routes with `packetHash` binding
The service SHALL expose `GET` and `PUT /api/v1/ai/policy`, `POST /api/v1/ai/packets/{preview,verify}`, and `GET` and `DELETE /api/v1/ai/runs` on loopback with `Cache-Control: no-store`, enforcing UI-session, CSRF, and Origin checks while rejecting MCP tokens with `403`.
Interactive approvals SHALL verify `packetHash` and expiry against a rebuilt packet, returning `409 packet-changed` on drift and `409 packet-expired` on expiry.

#### Scenario: Remembering a preview
- **WHEN** the person chooses to remember a preview with a configured provider
- **THEN** the service consumes the UI session's single-use receipt, rebuilds the original query and checks its exact bytes, provider, model, policy revision and ten-minute expiry before remembering the choice for that provider and feature. Preview and verification never invoke the CLI or create a run.

#### Scenario: Inspecting previews, validating packetHash binding, and blocking unauthorized callers
- **WHEN** an authenticated UI session reads and updates `/api/v1/ai/policy`, requests `POST /api/v1/ai/packets/preview`, verifies a fresh, drifted, and expired `packetHash`, and clears `/api/v1/ai/runs`, while anonymous callers, missing-CSRF callers, and MCP Bearer tokens also hit these routes
- **THEN** valid UI requests succeed with deterministic `packetHash` and manifest counts, drifted packets fail with `409 packet-changed` and expired previews fail with `409 packet-expired`, anonymous and missing-CSRF callers fail with `401`, MCP tokens and missing-Origin callers fail with `403`, and unsupported methods fail with `405`

### Requirement: Settings Data & History tabs and reusable `<PayloadInspector>` with Demo parity
Settings (**AI & MCP**) SHALL present **Providers**, **Data**, **History**, and **MCP** tabs using Daybreak tokens. **Data** SHALL edit field toggles and exclusion rules with draft protection and recovery. `<PayloadInspector>` SHALL summarize bytes, tokens, fields, exclusions, and compaction with collapsed raw JSON and remembered approval. **History** SHALL list metadata runs with **Forget AI history**, and `/demo` SHALL build identical packets with zero `/api/*` requests.

#### Scenario: Managing disclosure policy, inspecting packets, and clearing history in Live and Demo Settings
- **WHEN** a person opens `/settings` or `/demo/settings`, switches across **Providers**, **Data**, **History**, and **MCP** tabs, adds an exclusion rule, previews a packet in `<PayloadInspector>` and expands raw JSON, saves changes, handles failed-save recovery or resets changes, and clears run history across `1440px`, `1024px`, and `390px` in light, dark, and custom-accent themes
- **THEN** `<PayloadInspector>` reports exact UTF-8 bytes, approximate tokens, provider/model, disclosed fields, exclusions, and compaction steps with raw JSON collapsed until expanded, unsaved policy changes trigger the draft guard and failed saves keep the draft with actionable retry, **Forget AI history** empties the ledger, `/demo` makes zero `/api/*` requests, and all viewports remain overflow-free

### Requirement: Control watcher context separately from the timeline
Eligible watcher context SHALL start selected for interactive session packets and support per-source, field and feature controls.
Existing approvals SHALL NOT authorize new watcher fields or silently broaden Autopilot consent.

#### Scenario: Watcher selections and approval changes
- **WHEN** a person previews context, edits how to share a field or installs another watcher
- **THEN** the local preview reflects the minimized packet, stale approval cannot widen disclosure, and the provider sees only the verified packet
