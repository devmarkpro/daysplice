# ai-assignments Specification

## Purpose

Suggest existing catalog choices for unassigned work with a local dry run before a rule is accepted.

## Requirements

### Requirement: Evidence and catalog grounding
Suggestions SHALL use only active, disclosed project and category handles. Rationales SHALL cite an included session and pass the digit rule.

#### Scenario: Rejecting unsupported proposals
- **WHEN** a provider returns an archived or invented choice, an unknown session, invented figures or a title or URL condition without corresponding evidence
- **THEN** Daysplice rejects the result before presenting or applying it

### Requirement: Reviewed assignments
Daysplice SHALL update only unassigned fields and preserve explicit choices, including manual clears. It SHALL record selected changes as one revision with suggestion provenance.

#### Scenario: Applying and reversing a batch
- **WHEN** a person accepts assignments after another field was assigned manually
- **THEN** only fresh eligible fields change, the manual fields stay intact and one Undo restores the prior overrides

### Requirement: Suggested rules
Daysplice SHALL validate rules and show the existing engine's dry run before acceptance, including manual conflicts, examples, and the all-history warning.

#### Scenario: Reviewing recurring work
- **WHEN** a proposed rule matches at least two sample intervals and would affect unassigned work
- **THEN** the user can dismiss it, edit it in the builder or accept the reviewed rule in one reversible revision; stale previews cannot apply

#### Scenario: Local Demo
- **WHEN** a person requests and reviews suggestions in Demo
- **THEN** the same validation and dry-run calculations run in the browser with no API calls

### Requirement: Suggest new projects and categories
Daysplice SHALL let a person ask the local AI CLI for new project and category names for the top unassigned Organize groups through the `name-catalog` disclosure preview.
Each suggestion SHALL cite a group that was sent and a field that group is missing.
Daysplice SHALL reject unsent groups, repeated suggestions, unverified figures and names of shared catalog items, and SHALL drop names of any local item.

#### Scenario: Preview and request names
- **GIVEN** Organize shows unassigned groups and a provider is enabled
- **WHEN** the person previews and approves the request
- **THEN** the packet holds only the top groups with labels and titles the Data settings allow, and the suggestions cite those groups

#### Scenario: Reject an invented or duplicate name
- **GIVEN** a response that names a group that wasn't sent, repeats a field or reuses a catalog name
- **WHEN** Daysplice checks it
- **THEN** it retries once with a fixed hint and never shows the rejected suggestion

### Requirement: Accept or dismiss a suggested name
Accepting a suggested name SHALL create the project or category with a distinct color as one revision with suggestion provenance and assign nothing.
A dismissed suggestion SHALL stay dismissed for its device and range, whatever the filter or data settings.

#### Scenario: Accept a suggestion
- **GIVEN** a suggested category name for an app group
- **WHEN** the person accepts it
- **THEN** the category exists with a distinct color, one revision records the suggestion, and nothing is assigned yet

#### Scenario: Dismiss a suggestion
- **GIVEN** a dismissed suggestion for a range
- **WHEN** the person asks for names again, even after changing the data settings or the report filter
- **THEN** the same name for the same group doesn't come back for that range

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
