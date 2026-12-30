# Tasks

## 1. Contracts and pure domain model (#13)

- [x] 1.1 Define pure organization domain types and helpers in `src/domain/organization.ts` (projects, global categories with reserved `scope`/`projectId`, semantic color tokens, independent filter matching, category breakdown totals) and extend `src/domain/editedTimeline.ts` with `projectId`/`categoryId` on saved entries and per-field `SpanFieldOverride` evaluation in Edited only (splitting same-app active spans when project or category changes).
- [x] 1.2 Add versioned Zod schemas in `src/contracts/organization.ts`, extend `src/contracts/edits.ts` and `src/contracts/intervalVectors.ts` with strict validation (no client/billing fields), add contract fixtures (`fixtures/contracts/organization.v1.json`), and add contract + domain unit tests.

## 2. Storage, migrations, and authenticated API routes (#13)

- [x] 2.1 Add SQLite migration `002_projects_categories_overrides` (seeding the five global categories without bumping revision) and implement full project, global category, and span field override persistence + atomic `RevisionSnapshot` undo in both `sqliteRepository.ts` and `inMemoryRepository.ts`.
- [x] 2.2 Register authenticated `/api/v1/edits/organization`, `/api/v1/edits/projects`, `/api/v1/edits/categories`, and `/api/v1/edits/overrides` routes, return `projects`, `categories`, and `edited.fieldOverrides` atomically in `/api/v1/edits/timeline`, and add storage + route integration tests (including migration upgrade from v1 DB with pre-migration backup).

## 3. Client transport, Day/Week UI, filtering, and verification (#13)

- [x] 3.1 Extend `src/client/styles/tokens.css`, `DayspliceClient`, `demoClient`, and `useDayReview` with organization CRUD, span field override mutations, and URL-persisted project/category filter state across Day and Week.
- [x] 3.2 Build `OrganizationPanel` (create/rename/recolor/archive/unarchive projects and global categories), add independent Project & Category selectors to `EntryEditorPanel`, `TimelineCardList` (Day), and `WeekTimelineGrid` (Week Inspector) with `Reset to automatic` for captured overrides, render category colors + labels + project pills + filter dimming, and add the sidebar category breakdown legend.
- [x] 3.3 Update `docs/DESIGN.md`, write Vitest client tests and Playwright E2E tests covering every acceptance criterion (create/rename/color/archive history, Meeting across two projects + unassigned, captured override without fixed entry + Edited vs Observed isolation, filter/color/override persistence on reload, undo), inspect synthetic screenshots at 1440/1024/390px, and pass `npm run check`, Air review, and CodeRabbit review.
