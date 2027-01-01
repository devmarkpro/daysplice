# projects-and-categories Specification

## Purpose

Organize Day and Week timeline entries and captured spans with independent flat projects and reusable global categories (with room for future project-specific scope and zero client or billing fields), store per-field overrides on captured source spans in Edited without freezing manual entries or altering Observed automatic classification, persist filters and high-contrast category colors across reload, and protect privacy with atomic undo and failed-write recovery.

## Requirements

### Requirement: Manage projects and reusable global categories without losing history
The service and workspace SHALL allow creating, renaming, recoloring, and archiving projects and reusable global categories using stable IDs, reserving room for future project-specific category scope and rejecting client or billing fields.

#### Scenario: Create, rename, recolor, and archive without losing historical references
- **WHEN** a person creates a project and a global category, assigns them to entries and captured spans, and later renames, recolors, and archives them
- **THEN** historical entries and span overrides retain their references and display the updated name, updated color, and archived marker without losing history, archived items can be unarchived, all changes persist across reload and support undo, and requests containing client or billing fields are rejected

### Requirement: Assign project and category independently across Day and Week
The workspace SHALL allow assigning a project, a category, or both independently on saved entries and captured intervals from both Day and Week views, reusing the same global category across multiple projects and unassigned work.

#### Scenario: Reuse one global category across two projects and an unassigned entry
- **WHEN** a person assigns the same global `Meeting` category to an entry in project `Atlas`, an entry in project `Orbit`, and an entry with no project across Day and Week views
- **THEN** all three entries share the same global `Meeting` category ID and category color while keeping independent project assignments (`Atlas`, `Orbit`, and `Unassigned`) across Day, Week, and reload

### Requirement: Store captured field overrides without creating fixed time entries and isolate Observed
Assigning a project or category to a captured active interval SHALL store a device-scoped per-field override on that span without creating a saved manual entry, applying it only in Edited while keeping Observed on automatic classification.

#### Scenario: Captured span field override applies only in Edited and persists across reload
- **WHEN** a person assigns a project and/or category to a captured active span in Day or Week view, reloads, switches between Edited and Observed, and resets the override to automatic
- **THEN** Edited reflects the override with its category color and project label without adding a saved manual entry or increasing `manualEntryMs`, adjacent same-app spans split at project or category boundaries, Observed continues to show automatic classification only without manual overrides, and resetting to automatic removes the override cleanly

### Requirement: Persist project and category filtering with accessible category colors
The workspace SHALL support filtering Day and Week views by project and/or category with stable high-contrast category colors and text labels, preserving active filters across Day-Week switches and reload.

#### Scenario: Filter by project and category across Day, Week, and reload
- **WHEN** a person filters by a category or project (including `Unassigned`), switches between Day and Week, and reloads the page
- **THEN** matching intervals remain clearly highlighted with labels and category colors, non-matching intervals dim without losing readable text contrast, Observed and Edited totals stay accurate, and the active filter state persists across view switches and reload

### Requirement: Protect privacy, recover from failed organization writes, and undo atomically
Organization and field-override writes SHALL enforce authenticated UI session and CSRF checks, preserve private note/title concealment until explicitly revealed, leave persisted state unchanged while retaining pending drafts on failure, and support atomic Undo.

#### Scenario: Failed organization or override write preserves state and pending edits without exposing private details
- **WHEN** an unauthenticated, invalid, duplicate, or stale-revision project, category, or field-override write fails, or a person opens Week Edit or Split while a saved note is collapsed
- **THEN** persisted catalog, entry, and override state remains unchanged, failed UI writes surface an actionable alert while retaining pending drafts for retry without leaking private window titles or notes, collapsed saved notes remain hidden until explicitly revealed, and Undo atomically restores the previous revision while reconciling any deleted filter selection

### Requirement: Create assignments from the entry editor
Daysplice SHALL support creating and selecting a project or global category without leaving a new or existing entry draft.

#### Scenario: Create both assignments
- **WHEN** a person adds a project and a category in the editor and saves the entry
- **THEN** both returned identifiers are selected independently and the saved entry keeps the chosen assignments, time, label and note

#### Scenario: Recover without losing the draft
- **WHEN** creating an assignment fails or the person cancels creation
- **THEN** the draft remains editable and no entry is saved by the catalog action

#### Scenario: Refresh fails after creating an assignment
- **WHEN** creating an item succeeds but the following Day or Week refresh fails
- **THEN** the editor keeps the draft and the selected item name, blocks stale saves and lets the person retry the read without creating the item again

#### Scenario: Another tab changed the entry
- **WHEN** a catalog operation refreshes an entry that another tab changed or deleted
- **THEN** the editor warns the person and prevents the draft from overwriting the newer entry or its private note

### Requirement: Find and create assignments in place
Daysplice SHALL use a shared searchable project and category field for assignment and filtering, and SHALL create items only on explicit request in editable assignment controls.

#### Scenario: Select or dismiss without creating
- **WHEN** a person searches by part of a name, ignoring case and surrounding spaces, with a keyboard or pointer
- **THEN** matching names and colors are available, only a confirmed choice changes the selection, and Escape dismisses the list without leaving its editor

#### Scenario: Create from an assignment
- **WHEN** a person explicitly creates a project or category in a Day or Week interval, entry editor, session, interval batch, half-hour drawer, Work Block or assignment rule
- **THEN** the picker selects the returned identifier independently of the other field and keeps the existing immediate assignment or separate Save, Apply or Preview step

#### Scenario: Suggest a stable color
- **WHEN** a person enters a name for a new project or category in the picker or catalog
- **THEN** the suggested color is one that no other active item of the same kind uses, or the least used color when all are taken, the same name in the same catalog always gets the same suggestion, an explicit catalog choice takes precedence and renaming does not change the stored color

#### Scenario: Avoid accidental duplicates
- **WHEN** the name is blank, matches an existing or archived item, or a create request fails
- **THEN** the picker prevents duplicate creation, makes archived history distinguishable and preserves the existing selection and draft for recovery

#### Scenario: Search filters without editing
- **WHEN** a person searches a project or category filter in any workspace range
- **THEN** All, Unassigned and archived items remain available and filtering never creates or assigns an item

### Requirement: Point out shared colors
The catalog SHALL mark each active project or category that shares its color with another active item of the same kind, with a text label that names the other item.
When an unused color exists, it SHALL offer a one-step change to that color through the normal update and undo path, and it SHALL never recolor an item on its own.

#### Scenario: Two categories share a color
- **GIVEN** active categories Meeting and Planning are both Rose and at least one color is unused
- **WHEN** a person opens Projects & categories
- **THEN** both rows say they share a color with the other, each offers a one-step change to an unused color, choosing it recolors only that category, and Undo restores Rose

#### Scenario: Every color is in use
- **GIVEN** ten active categories that together use all nine colors
- **WHEN** a person opens Projects & categories
- **THEN** rows that share a color still say so, and no one-step change is offered

#### Scenario: Archived and cross-kind items
- **WHEN** a category shares a color only with an archived category or with a project
- **THEN** it is not marked as shared

#### Scenario: Swatches in use
- **WHEN** a person chooses a color for a new or renamed item
- **THEN** each swatch already used by another active item of the same kind shows a marker and its accessible label names that item
