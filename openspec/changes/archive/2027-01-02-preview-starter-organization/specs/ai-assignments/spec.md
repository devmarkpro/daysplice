## ADDED Requirements

### Requirement: Organize a completed week in one reviewed batch
Daysplice SHALL preview at most seven completed local days on one device and apply a reviewed selection of names and only-unassigned changes as one undoable revision without enabling unattended writes.

#### Scenario: Disclose before naming
- **WHEN** a person opens the first week preview
- **THEN** Show the approved groups before sending and keep interval membership local.

#### Scenario: Skip uncertain assignments
- **WHEN** two groups disagree or the evidence is thin
- **THEN** Keep ambiguous and manually cleared fields unchanged and show coverage separately for each field.

#### Scenario: Apply once
- **WHEN** a person adjusts the selection and confirms a current preview
- **THEN** Reuse active names, create only supported new items and reject stale or replayed previews.

#### Scenario: Reverse the batch
- **WHEN** a person reverses the first week after editing an assignment
- **THEN** Keep later manual work and undo untouched assignments on both repositories.
