# Design

## Context

Daysplice has shipped read-only Day Review (`openspec/specs/day-review/spec.md`) and completed its bounded desktop portability review (`docs/DESKTOP-PORTABILITY.md`). Persistence must keep local user-owned edits strictly separate from ActivityWatch, preserve portability across macOS, Windows, and Linux, and secure write endpoints from the first mutation route.

## Goals / Non-Goals

- **Goals:** Preserve immutable Observed totals; compute Edited timelines from one pure domain function shared across Day, Week, Reports, and MCP; guarantee atomic transactions, revisions, and undo across restarts; keep SQLite driver types and filesystem paths inside `src/server/storage/`; protect mutations with authenticated UI sessions.
- **Non-Goals:** Writing to ActivityWatch buckets, multi-device timeline merging, project/category rules (Milestone 04), visual reports (Milestone 05), or MCP write approval flows (Milestone 06).

## Decisions

1. **Pure Edited timeline calculation in `src/domain/editedTimeline.ts`:**
   - Takes the reconstructed Observed timeline plus device-scoped `ManualEntry[]` and `HiddenSpan[]` for the query range.
   - Precedence is strictly: **Saved entry > Hidden span > Observed active/idle/unknown**.
   - Saved entries never overlap on the same device. A manual entry replaces covered Observed time in Edited (splitting or trimming underlying Observed spans). Deleting a manual entry reveals underlying Observed activity again.
   - A hidden span hides covered Observed activity in Edited and emits a marked `"hidden"` gap carrying its `hiddenSpanId`, optional `linkedEntryId` (when created by moving/resizing a captured block), and minimal source anchors.
   - Observed totals (`observedTotals`) remain untouched and are always labeled separately from Edited totals (`editedTotals`). Never sum Observed and Edited.
2. **Fixed-instant correction anchoring and changed/missing source behavior:**
   - Moving or resizing a captured block atomically persists a replacement `ManualEntry` (with `kind: "correction"`) and a linked `HiddenSpan` anchored to fixed UTC instants `[anchorStart, anchorEnd)` plus minimal source references (`bucketId`, `eventId`, `originalStart`, `originalEnd` — never copying raw window titles into storage unless the user explicitly types a label/note).
   - If the underlying ActivityWatch event later **grows** past `anchorEnd` (or starts earlier), the fixed hidden span stays at `[anchorStart, anchorEnd)`, exposing only the newly captured outside portion without shifting the correction.
   - If the underlying ActivityWatch event later **changes** or **disappears**, the saved correction remains valid and editable; the Edited view flags `sourceStatus` (`"matched"`, `"changed"`, or `"missing"`) by comparing stored minimal source anchors against current Observed sources, and restore still cleanly removes both the correction and hidden span atomically.
3. **Explicit conflict resolution for competing saved edits:**
   - By default (`conflictResolution: "reject"`), creating, updating, or moving an entry onto a range overlapping another saved entry on the same device fails with `409 entry-conflict` and returns the list of colliding entries (ID, label, start, end) without mutating state.
   - Callers may explicitly supply `conflictResolution: "trim-existing"` (trimming or splitting colliding saved entries around the new interval) or `"replace-existing"` (deleting colliding saved entries) inside the same atomic transaction and revision so undo reverses the entire resolution cleanly.
4. **Repository interface with dual adapters (`node:sqlite` + in-memory):**
   - `TimelineStorageRepository` exposes pure domain/contract-typed methods with zero driver types or filesystem paths leaking outside `src/server/storage/`.
   - Uses Node `26.15.0`'s built-in `node:sqlite` (`DatabaseSync` and `backup`) for `SqliteTimelineRepository`, eliminating native C++ `node-gyp` / V8 ABI rebuilds across macOS, Windows, Linux, Electron, and Tauri sidecar targets (see `docs/DESKTOP-PORTABILITY.md`).
   - Enforces owner-only permissions (`0700` on created data/backup directories, `0600` on SQLite database, WAL/SHM, and backup files on POSIX).
   - Runs versioned transactional migrations (`schema_migrations` table). Before applying pending migrations to an existing non-empty database, writes a verified snapshot backup to `<dataDir>/backups/` using SQLite's online `backup()` API (with `0600` permissions) and restores/fails cleanly if a migration throws.
   - Restricts `node:sqlite` (and third-party SQLite/ORM packages) via ESLint to `src/server/storage/**`.
5. **Revisions and atomic undo:**
   - Every committed mutation increments a monotonic global `revision` counter and writes a `revision_log` record containing the exact pre-change and post-change `entries` and `hidden_spans` rows for rollback.
   - Mutations accept optional `expectedRevision`; stale writes return `409 revision-conflict`.
   - `POST /api/v1/edits/undo` atomically restores the prior state of the latest un-undone revision (including atomic restore of linked moved corrections + hidden spans and trimmed/replaced conflict entries) under a new revision number.
6. **Authenticated UI sessions from the first mutation endpoint:**
   - `src/server/auth/uiSession.ts` manages cryptographically random per-process UI sessions (`HttpOnly; SameSite=Strict; Path=/` cookie `daysplice_ui_session` paired with a bound `X-Daysplice-CSRF` header verified via `crypto.timingSafeEqual`) plus a per-process `X-Daysplice-Bootstrap` secret.
   - Top-level HTML shell navigation (`GET /` with `Accept: text/html`, `Sec-Fetch-Mode: navigate`, `Sec-Fetch-Dest: document`, `Sec-Fetch-Site` in `same-origin`/`none`, and no `Authorization`) establishes the `HttpOnly` UI session cookie automatically (in production directly in Fastify; during `npm run dev` via Vite's HTML navigation middleware exchanging the ephemeral `DAYSPLICE_UI_BOOTSTRAP_SECRET` server-to-server). `GET /api/v1/session` returns `{ authenticated: true, csrfToken, expiresAt }` only when a valid cookie is present (`401` otherwise). `POST /api/v1/session` rejects anonymous callers (`401`) unless a valid UI cookie or `X-Daysplice-Bootstrap` secret is supplied, and rejects any `Authorization` header (`403`).
   - Every mutation endpoint (`/api/v1/edits/*`) enforces loopback `Host`, mandatory exact same-origin `Origin` (missing or mismatched `Origin` returns `403`), `Sec-Fetch-Site` restricted to `same-origin`/`none`, `Cache-Control: no-store`, and `preParsing` verification that **explicitly rejects (`403`) any `Authorization` / MCP bearer token even with a valid `Origin`** and rejects anonymous callers (`401`) before JSON body parsing.
   - Private entry labels, notes, conflicts, titles, cookies, `Set-Cookie` headers, CSRF tokens, and bootstrap secrets are redacted from Pino logs.

## Risks / Trade-offs

- **In-memory session store restarts with the process:** Restarting the local Fastify service invalidates UI session cookies; the browser client transparently re-acquires a fresh UI session on reload or session bootstrap without losing any SQLite-persisted edits.
- **Built-in `node:sqlite` vs. Drizzle ORM:** Choosing built-in `node:sqlite` avoids native C++ addon builds on Node 26 LTS across macOS/Windows/Linux; keeping SQL strictly inside `SqliteTimelineRepository` allows adopting Drizzle or another driver later without touching routes, contracts, or domain code.
- **Failure recovery:** Failed writes roll back their SQLite transaction completely and leave the previous revision intact; failed migrations roll back and preserve the pre-migration backup snapshot for recovery.
