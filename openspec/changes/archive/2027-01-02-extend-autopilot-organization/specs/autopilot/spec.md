## ADDED Requirements

### Requirement: Choose the level of automatic organization
Autopilot SHALL offer on-demand previews without writes, standard assignment and explicitly approved hands-off catalog creation, leaving existing approvals unchanged.

#### Scenario: Choose actions
- **WHEN** a person chooses a preset
- **THEN** Show all enabled actions before consent and preview the first write. Suggest only must not commit changes.

#### Scenario: Organize recurring work
- **WHEN** eligible activity repeats across local dates
- **THEN** Create at most one project and one category per run, use active items first, flag archived names and rule conflicts and keep overrides reversible.

#### Scenario: Keep concentration checks
- **WHEN** a single project dominates the week
- **THEN** Recognize only the reviewed group and target while pausing unrelated concentrated assignments.

#### Scenario: Respect limits
- **WHEN** the naming step would exceed a budget or work changes during generation
- **THEN** Reject stale or over-budget work before saving and skip replayed actions.

## MODIFIED Requirements

### Requirement: Additive organization
Runs SHALL process completed work only and preserve manual assignments and labels, notes, entries, hidden spans, existing catalog items and captured activity.
They SHALL only append rules supported by repeated evidence and a qualifying dry run.
New projects and categories SHALL each require their own creation permission and the separately minimized naming packet.

#### Scenario: Anomalous output
- **WHEN** an answer exceeds the rejected-action or assignment concentration limit
- **THEN** the run is quarantined before writing and unattended work pauses
