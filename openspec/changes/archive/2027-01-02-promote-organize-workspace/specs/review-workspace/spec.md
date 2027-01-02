## ADDED Requirements

### Requirement: Give Organize a dedicated workspace
Daysplice SHALL expose Organize on desktop and phone at `/organize/autopilot` and its Demo equivalent, with manual tools, run summaries, exceptions, Pause and reversible changes.

#### Scenario: Open Organize without AI
- **WHEN** a person opens Organize directly or from a filtered review
- **THEN** Show manual catalog and rule controls and preserve the return range, basis and filters.

#### Scenario: Inspect and reverse a run
- **WHEN** a person opens a run and reviews individual changes
- **THEN** Show outcomes, actionable exceptions and both rollback choices without making network requests in Demo.

#### Scenario: Protect setup
- **WHEN** a person leaves an unfinished setup
- **THEN** Offer to keep the draft or discard it and return to the previous visit.

#### Scenario: Keep the report shortcut
- **WHEN** a person opens the existing Reports Organize shortcut
- **THEN** Keep the filtered grouping and rule preview available at #organize.

#### Scenario: Manage the catalog without a device
- **WHEN** discovery fails or returns no devices
- **THEN** a person can still edit projects and categories, retry failed discovery and see why rule previews need a device
