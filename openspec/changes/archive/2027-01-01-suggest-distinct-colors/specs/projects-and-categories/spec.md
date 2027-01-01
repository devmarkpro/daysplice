## MODIFIED Requirements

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

## ADDED Requirements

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
