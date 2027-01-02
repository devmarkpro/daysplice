## ADDED Requirements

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
- **GIVEN** a suggested project name for a title word group
- **WHEN** the person accepts it
- **THEN** the project exists with a distinct color, one revision records the suggestion, and nothing is assigned yet

#### Scenario: Dismiss a suggestion
- **GIVEN** a dismissed suggestion for a range
- **WHEN** the person asks for names again, even after changing the data settings or the report filter
- **THEN** the same name for the same group doesn't come back for that range
