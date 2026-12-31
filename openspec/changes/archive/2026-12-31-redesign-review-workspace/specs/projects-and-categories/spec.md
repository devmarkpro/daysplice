## ADDED Requirements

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
- **THEN** the editor keeps the draft, blocks stale saves and lets the person retry the read without creating the item again
