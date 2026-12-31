## ADDED Requirements

### Requirement: Select intervals on a dense timeline
The workspace SHALL reuse unchanged interval time labels during local selection without dropping intervals or changing their boundaries.

#### Scenario: Expand and collapse a busy day
- **WHEN** a person repeatedly expands and collapses different intervals on an already loaded day
- **THEN** each chosen row reflects the action, the other intervals remain available and the browser does not reformat the whole day on each click

#### Scenario: Inspect a busy week
- **WHEN** a person selects different blocks on an already loaded week
- **THEN** the inspector follows the chosen block, its original bounds remain editable and the browser does not reformat the whole week on each click
