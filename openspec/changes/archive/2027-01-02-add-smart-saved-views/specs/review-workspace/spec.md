## ADDED Requirements

### Requirement: Reuse saved project and category filters
Daysplice SHALL let people name, pin, rename and dismiss saved filters, and offer up to three recurring combinations after explicit opt-in without ever switching the active selection automatically.

#### Scenario: Reuse a filter
- **WHEN** a person saves a filter and opens it from a different date or Reports
- **THEN** Restore only its project and category, retaining basis and range through reload and navigation.

#### Scenario: Limit automatic choices
- **WHEN** completed activity repeats on different local dates
- **THEN** Deduplicate combinations and exclude dismissed or manually saved views, without counting overlaps twice.

#### Scenario: Protect saved decisions
- **WHEN** an automatic suggestion disappears after a correction or a catalog item is archived
- **THEN** Keep pinned and renamed choices, distinguish missing items and allow archived references for history.

#### Scenario: Keep Demo local
- **WHEN** a person opens the saved views dialog on a phone or desktop
- **THEN** Provide keyboard, theme and narrow layout support without calling the live service in Demo.
