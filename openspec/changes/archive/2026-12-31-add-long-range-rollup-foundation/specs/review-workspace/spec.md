## MODIFIED Requirements

### Requirement: Navigate workspace visits by path
Daysplice SHALL give Day, Week, Month, Quarter, Year, Custom, and Reports stable canonical paths, preserve selected device, reporting timezone, Observed/Edited basis, project, and category filters across horizon switches and drill-downs, and restore prior workspace visits on browser Back and Forward.

#### Scenario: Restore a visit
- **WHEN** a person switches across Day, Week, Month, Quarter, Year, Custom, and Reports and navigates Back or Forward
- **THEN** each visit restores the view, horizon period or custom dates, source, device, basis, and filters without extra history entries or clearing demo edits

#### Scenario: Open a legacy link
- **WHEN** a person visits a query-based view link or reloads a canonical path (`/day/...`, `/week/...`, `/month/YYYY-MM`, `/quarter/YYYY-Qn`, `/year/YYYY`, `/custom/YYYY-MM-DD/YYYY-MM-DD`, `/reports/...`, with or without `/demo`)
- **THEN** the same view and range open, the demo prefix stays isolated, and filter or basis changes replace the current visit

#### Scenario: Protect an open editor
- **WHEN** a person presses Back within the workspace while editing an unsaved entry
- **THEN** the draft remains available and the URL still matches the displayed workspace

#### Scenario: Switch horizons and drill down with shared filters across desktop and mobile widths
- **WHEN** a person selects a device, basis, project, or category filter, switches between Day, Week, Month, Quarter, Year, and Custom, and drills down from a month, week, or day rollup bucket into a narrower view at 1440px, 1024px, 961px, 390px, and 195px widths
- **THEN** the selected device, reporting timezone, basis, and filters remain intact across every transition, Back restores the broader horizon visit cleanly, and every viewport keeps zero horizontal page overflow
