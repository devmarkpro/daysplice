# Design: Projects, reusable global categories, and captured span field overrides

## Key Decisions

1. **Flat independent axes — no client or billing hierarchy**
   - `Project` stores only `{ id, name, color, archivedAt, createdAt, updatedAt }`.
   - `Category` stores `{ id, name, color, scope: "global", projectId: null, archivedAt, createdAt, updatedAt }`.
   - Request schemas use `z.strictObject(...)` so stray `client`, `clientId`, `billable`, `billingRate`, or `invoice` properties are rejected deterministically with `400`.
   - Leaving `scope` and nullable `project_id` on `categories` reserves room for future project-specific categories without breaking global category IDs or requiring a destructive migration later.

2. **Stable IDs and non-destructive archiving**
   - Entries and field overrides reference `projectId` and `categoryId` by stable ID (`proj-*`, `cat-*`).
   - Renaming or recoloring a project or category updates the single catalog record; every historical entry and span override reflects the updated name and color immediately without rewriting history.
   - Archiving sets `archivedAt` instead of deleting the row, preserving historical labels, colors, and filtering while hiding archived items from default new-assignment menus (keeping an already-assigned archived value selectable on that entry).
   - Migration `002_projects_categories_overrides` seeds the five canonical global categories (`cat-development`, `cat-research`, `cat-review`, `cat-meeting`, `cat-study`) with `INSERT OR IGNORE` without bumping `current_revision` so clean timelines start with `revision: 0` and `canUndo: false`.

3. **Per-field span overrides without freezing time entries**
   - Assigning a project or category to a captured active interval writes a `SpanFieldOverride` anchored to `{ deviceId, start, end, sourceAnchors }` with independent boolean flags `projectOverridden` and `categoryOverridden` (each paired with its nullable ID so "explicitly Unassigned" stays distinct from "automatic / not overridden" for Milestone 04 rules in #15).
   - `reconstructEditedTimeline` adds field-override start/end points to interval boundaries and resolves each active slice's `project` and `category` independently (latest `updatedAt`, tie-break by `id`).
   - Adjacent active spans coalesce only when `app`, `projectId`, `categoryId`, `projectSource`, and `categorySource` all match, so same-app blocks split cleanly whenever project or category changes.
   - Field overrides NEVER touch `observed.spans`, `edited.entries`, or `edited.totals.manualEntryMs`. Switching to `Observed` always shows automatic classification only.
   - Converting a captured span to a `correction` via move/resize copies any effective project/category from covering overrides (unless explicitly provided in the request) so users do not lose assignments when moving a categorized captured block.
   - Merging two manual entries requires matching `projectId` and `categoryId` so merging never silently drops organization metadata; splitting or conflict-trimming preserves both fields on resulting halves.

4. **Shared high-contrast color tokens and persistent filters**
   - Semantic color keys (`teal`, `violet`, `sky`, `rose`, `gold`, `mint`, `indigo`, `amber`, `slate`) map to paired `--ds-color-*` border/text accents and `--ds-fill-*` fills in `src/client/styles/tokens.css`, reusing the existing showcase tokens for `teal`/`violet`/`sky`/`rose`/`gold`.
   - Category color is always paired with a text label and compact symbol/swatch; unassigned spans keep neutral slate/unassigned styling.
   - Project and category filters synchronize to URL query parameters (`project`, `category`) so Day ↔ Week switches and page reloads preserve active filters, dimming non-matching blocks (`data-muted="true"`) while keeping text contrast >= 4.5:1 and never altering Observed/Edited totals. When Undo or refresh removes a filtered project/category ID from the catalog, the filter reconciles cleanly to `All` (preserving archived IDs and `Unassigned`).

5. **Undo, privacy, and failed-write recovery**
   - **Access & privacy**: All project, category, and span-override writes live inside the authenticated Fastify `mutationApp` scope requiring the `HttpOnly` loopback UI session cookie, CSRF header, and loopback `Host`/`Origin`/`Sec-Fetch-Site` checks, with strict method allowlisting in `src/server/app.ts` and owner-only SQLite file permissions (`0o700` dir / `0o600` DB). Private window titles and saved entry notes stay absent from the DOM until explicitly expanded (including Week Edit and Split disclosures) and are never emitted in validation or error responses.
   - **Atomic Undo**: Every project, category, and override write appends a `RevisionSnapshot` containing before/after `projects`, `categories`, and `fieldOverrides` (keeping pre-v2 snapshots backward-compatible). Calling Undo reverses the exact snapshot atomically in a single SQLite `BEGIN IMMEDIATE` transaction.
   - **Failed-write recovery**: Invalid payloads, duplicate names, unknown IDs, or revision conflicts roll back the SQLite transaction completely so persisted state and revision stay unchanged; the UI displays an inline alert banner, keeps the user's pending form draft or direct-action Retry button intact, and refreshes latest catalog/timeline state on `409 revision-conflict`.

