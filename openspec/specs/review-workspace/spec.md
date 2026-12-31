# review-workspace Specification

## Purpose

Help a person find and correct an interval without losing their place, using a layout and color scheme that work on their screen.

## Requirements

### Requirement: Navigate and edit the visible timeline
Daysplice SHALL use the available desktop workspace for Day and Week and preserve the position of the underlying timeline while editing.

#### Scenario: Wide display and narrow display
- **WHEN** a person views Day or Week on a wide desktop and then a phone
- **THEN** the timeline grows with the desktop width and height and the phone has no page-level horizontal overflow or nested Day scroller

#### Scenario: Find and correct an interval
- **WHEN** a person navigates from the day overview to an interval and opens its edit action
- **THEN** the row has a visible landing marker and the editor shows the interval without shifting the timeline or revealing private details automatically and cancellation returns focus to the trigger

#### Scenario: Escape while saving a draft
- **WHEN** an entry, catalog item or rule update is still saving and the person presses Escape repeatedly
- **THEN** the editor stays open, a failed request leaves the draft and error visible, and Escape works again once the request settles

#### Scenario: Keep or discard entry changes
- **WHEN** a person opens a blank entry, types a label and presses Escape or Cancel
- **THEN** the blank label initially explains why Save is disabled and the changed draft stays open unless the person confirms discarding it

#### Scenario: Change the color key
- **WHEN** a person switches from tool to category colors and changes from Day to Week
- **THEN** the strip, Day rows and Week blocks use the same selected color key

#### Scenario: Explore sample data
- **WHEN** a person opens Demo from the unavailable service screen and reloads
- **THEN** the demo stays labeled until they exit it and the regular header has no data source switch

### Requirement: Navigate report sections
Daysplice SHALL let a person jump between report sections without losing the selected filters or their place as charts load.

#### Scenario: Jump between sections and change a filter
- **WHEN** a person follows the links for distribution, weekly pattern, focus, tools, time flow and breakdown, then changes a category filter
- **THEN** each link reaches its section, loading the charts keeps the selected section in view, and Back, Forward and reload keep the report filters consistent with the URL

### Requirement: Choose a local appearance
Daysplice SHALL offer system, light and dark modes, presets and a customizable accent with readable contrast.

#### Scenario: Customize and reset
- **WHEN** a person chooses a mode and custom color and reloads the browser
- **THEN** the saved surface applies before the client bundle runs and the appearance persists across review views until the person changes it or restores the system defaults

#### Scenario: Read heatmap markers across themes
- **WHEN** a heatmap cell contains a transition count or mixed-category marker and the person switches between light and dark themes
- **THEN** the marker has at least 4.5:1 contrast against the cell in both themes

### Requirement: Navigate workspace visits by path
Daysplice SHALL give Day, Week and Reports stable paths and restore prior workspace visits on browser Back and Forward.

#### Scenario: Restore a visit
- **WHEN** a person switches from Day to Week to Reports and navigates Back or Forward
- **THEN** each visit restores the view, date, source, device, basis and filters without extra history entries or clearing demo edits

#### Scenario: Open a legacy link
- **WHEN** a person visits a query-based view link or reloads its canonical path
- **THEN** the same view and range open, the demo prefix stays isolated and filter changes replace the current visit

#### Scenario: Protect an open editor
- **WHEN** a person presses Back within the workspace while editing an unsaved entry
- **THEN** the draft remains available and the URL still matches the displayed workspace

### Requirement: Edit an interval where it appears
The Edited workspace SHALL offer the same entry editor from Week and supporting report intervals, preserving context without switching to Day.

#### Scenario: Correct a captured interval
- **WHEN** a person edits an active interval from a report or the Week inspector
- **THEN** saving updates Edited in place, retains the view and filters, and leaves Observed unchanged

#### Scenario: Edit a saved interval across midnight
- **WHEN** a person opens a saved interval from a daily report slice
- **THEN** the editor uses the complete saved entry with its private note hidden and preserves unchanged fields on save

#### Scenario: Stale or unavailable detail
- **WHEN** the day is unavailable or no longer matches the report
- **THEN** editing cannot target a different interval and the person can retry or return without losing the report

### Requirement: Select intervals on a dense timeline
The workspace SHALL reuse unchanged interval time labels during local selection without dropping intervals or changing their boundaries.

#### Scenario: Expand and collapse a busy day
- **WHEN** a person repeatedly expands and collapses different intervals on an already loaded day
- **THEN** each chosen row reflects the action, the other intervals remain available and the browser does not reformat the whole day on each click

#### Scenario: Inspect a busy week
- **WHEN** a person selects different blocks on an already loaded week
- **THEN** the inspector follows the chosen block, its original bounds remain editable and the browser does not reformat the whole week on each click

### Requirement: Review busy timelines at two scales
The workspace SHALL offer grouped and exact views of the same resolved basis without changing or rounding the underlying evidence.

#### Scenario: Review a fragmented day
- **WHEN** a person opens a busy day with active captures separated by one-millisecond watcher gaps
- **THEN** the default feed groups work, accounts separately for unknown time and lets the person reach the original interval without exposing private evidence by default

#### Scenario: Inspect a busy week by clock time
- **WHEN** the week has many short captures
- **THEN** the overview is bounded by clock slots rather than event count and the user can inspect and edit individual members without leaving Week

#### Scenario: Assign without replacing activity
- **WHEN** a person changes only the project or category on a captured interval in the editor
- **THEN** the assignment applies to Edited without replacing tool attribution, and Observed remains unchanged
