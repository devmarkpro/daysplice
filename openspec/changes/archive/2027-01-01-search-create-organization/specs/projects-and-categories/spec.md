## ADDED Requirements

### Requirement: Find and create assignments in place
Daysplice SHALL use a shared searchable project and category field for assignment and filtering, and SHALL create items only on explicit request in editable assignment controls.

#### Scenario: Select or dismiss without creating
- **WHEN** a person searches by part of a name, ignoring case and surrounding spaces, with a keyboard or pointer
- **THEN** matching names and colors are available, only a confirmed choice changes the selection, and Escape dismisses the list without leaving its editor

#### Scenario: Create from an assignment
- **WHEN** a person explicitly creates a project or category in a Day or Week interval, entry editor, session, interval batch, half-hour drawer, Work Block or assignment rule
- **THEN** the picker selects the returned identifier independently of the other field and keeps the existing immediate assignment or separate Save, Apply or Preview step

#### Scenario: Suggest a stable color
- **WHEN** the same trimmed case-insensitive name is entered for a new project or category in the picker or catalog
- **THEN** the suggested palette color is the same, an explicit catalog choice takes precedence and renaming does not change the stored color

#### Scenario: Avoid accidental duplicates
- **WHEN** the name is blank, matches an existing or archived item, or a create request fails
- **THEN** the picker prevents duplicate creation, makes archived history distinguishable and preserves the existing selection and draft for recovery

#### Scenario: Search filters without editing
- **WHEN** a person searches a project or category filter in any workspace range
- **THEN** All, Unassigned and archived items remain available and filtering never creates or assigns an item
