# Proposal: Organize entries with projects and reusable global categories

## Why
People reviewing a day or week need to distinguish **which effort** time supported (Project) from **what kind of work** happened (Category) without imposing a client or billing hierarchy. The same reusable global category (for example, `Meeting`) must work across multiple projects and unassigned work, and assigning a project or category to captured ActivityWatch time must not freeze a manual time entry or alter Observed classification.

## What Changes
- Introduce stable, editable **Projects** and reusable **Global Categories** (seeded with `Development`, `Research`, `Code review`, `Meeting`, and `Study` using shared semantic color tokens, with a reserved nullable `projectId` scope column for later project-specific categories) that support create, rename, recolor, and archive/unarchive without losing historical references, with strictly no client or billing fields.
- Add independent `projectId` and `categoryId` fields to saved manual/correction entries and introduce device-scoped **Span Field Overrides** (`SpanFieldOverride`) that store per-field (`project` and/or `category`) overrides on captured source spans without creating fixed time entries.
- Apply field overrides exclusively in **Edited** (splitting adjacent same-app active cards whenever effective project or category changes) while keeping **Observed** strictly limited to automatic classification.
- Add authenticated CRUD and override endpoints (`/api/v1/edits/organization`, `/api/v1/edits/projects`, `/api/v1/edits/categories`, `/api/v1/edits/overrides`), SQLite migration `002_projects_categories_overrides`, atomic revision-snapshot Undo across all organization and override changes, and typed `DayspliceClient` methods. Every write enforces UI session + CSRF + loopback origin checks, keeps private window titles and saved notes hidden until explicitly expanded (and absent from error payloads), and leaves persisted state unchanged while retaining pending drafts for retry if a write fails.
- Add workspace UI in both **Day** and **Week** views for managing projects and global categories, assigning either or both fields on saved entries and captured spans, resetting captured overrides back to automatic, showing stable category colors + labels + sidebar legend, and persisting project/category filters across view switches and reload.

## Impact
- **Domain (`src/domain/`)**: pure organization color/validation/filtering/breakdown helpers and extended `reconstructEditedTimeline` applying field overrides only in Edited and splitting adjacent active spans on project/category transitions.
- **Contracts (`src/contracts/`)**: new `organization.ts` schemas and fixtures, extended `edits.ts` request/response schemas rejecting client/billing fields via strict objects.
- **Storage (`src/server/storage/`)**: SQLite migration v2 (`projects`, `categories`, `span_field_overrides`, `entries.project_id`, `entries.category_id`) + matching in-memory backend and atomic `RevisionSnapshot` undo.
- **Client (`src/client/`)**: `OrganizationPanel`, filter controls + URL persistence, sidebar category breakdown legend, inline Day/Week assignment controls, and `EntryEditorPanel` independent project/category selectors.
- **Linked Issue**: #13
