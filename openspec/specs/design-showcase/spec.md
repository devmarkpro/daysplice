# design-showcase Specification

## Purpose

Give contributors a repeatable way to review Daysplice screens and catch visual regressions without exposing anyone's activity.

## Requirements

### Requirement: Inspect synthetic examples locally
The showcase SHALL identify its examples as synthetic and work without contacting ActivityWatch, calling a service API or loading external resources.

#### Scenario: Open a clean example
- **WHEN** a contributor opens the showcase directly and reloads it
- **THEN** both visits show the same labeled synthetic day, device, reporting zone and initial selection
- **AND** only local static resources load and window titles stay hidden

### Requirement: Compare the same activity across views
Day and Week SHALL use a common time ruler, category colors and text labels. Switching views SHALL preserve the selected date, interval and filter, with the same Observed total for that date.

#### Scenario: Inspect a dense day
- **WHEN** a contributor selects a block on Monday 9 March 2026 and switches to Week and back
- **THEN** the same interval remains selected with its start, end and duration visible
- **AND** Monday's Observed total and the category names and colors agree across both views and the chart legend

#### Scenario: Inspect midnight and sparse activity
- **WHEN** a contributor compares the overnight example on 10 and 11 March in America/New_York
- **THEN** Tuesday shows five minutes before midnight and Wednesday shows ten minutes after midnight with a continuation indicated on both dates
- **AND** selecting Saturday 14 March shows 45 minutes of sparse activity in both views

#### Scenario: Identify gaps
- **WHEN** a contributor inspects partial coverage
- **THEN** idle time has a label, unknown time has a label and hatch, and neither contributes to Observed time
- **AND** an unassigned active block is distinct from both gaps

### Requirement: Review controls without dragging
The showcase SHALL give each interactive control an accessible name, a keyboard path and visible focus distinct from selection. It SHALL show the start and end resize handles as a visual example without changing activity.

#### Scenario: Select a block with the keyboard
- **WHEN** a contributor selects a block by keyboard and moves focus to another control
- **THEN** the selected block retains its outline and both handles, and the newly focused control has its own focus ring
- **AND** the handles are identified as a preview and do not appear as actionable controls to assistive technology

#### Scenario: Filter by category
- **WHEN** a contributor chooses a category with the keyboard
- **THEN** the matching blocks are distinguishable without relying on color and the filter stays active when switching views
- **AND** clearing the filter restores the full example

### Requirement: Distinguish unavailable activity
Contributors SHALL be able to hold each example state on screen until they choose another state or a recovery action.

#### Scenario: Compare loading, empty and offline
- **WHEN** a contributor selects loading, empty and offline in turn
- **THEN** loading announces progress, empty identifies a date with no activity, and offline explains the connection failure
- **AND** retrying the offline example restores synthetic activity locally

### Requirement: Keep the showcase legible
The showcase SHALL maintain at least 4.5:1 contrast for normal text and 3:1 for essential boundaries and focus indicators against adjacent colors. It SHALL respect reduced motion and remain usable at 200% zoom.

#### Scenario: Inspect contrast and motion
- **WHEN** a contributor with reduced motion enabled moves focus and changes the selection
- **THEN** the change appears without animation and the text, focus ring, selection and essential edges meet the contrast thresholds

#### Scenario: Navigate a narrow layout
- **WHEN** a contributor reviews Day and Week at 1440, 1024 and 390 px widths and at 200% zoom
- **THEN** long labels remain readable, the selection and filters remain reachable and the page has no horizontal overflow
- **AND** the time labels stay visible while scrolling through dates within Week

### Requirement: Compare approved reference images
Contributors SHALL be able to reproduce the approved Day and Week images at 1440, 1024 and 390 px and review differences before replacing them.

#### Scenario: Detect a visual regression
- **WHEN** a contributor runs the documented comparison with a visible change to the selected block
- **THEN** the check identifies the affected view and width and provides a visual diff
- **AND** the approved images remain unchanged until an explicit update

### Requirement: Inspect the working workspace with synthetic cases
The development gallery SHALL offer deterministic workload and failure examples without querying a service, loading personal data or changing the fixed showcase.

#### Scenario: Explore different workloads
- **WHEN** a contributor chooses a quiet, fragmented, dense, long session, unassigned, irregular week, long-label, large catalog, empty or incomplete example
- **THEN** the workspace presents only invented activity and the example can be reset without saving edits to a service

#### Scenario: Keep an example isolated
- **WHEN** a contributor opens a gallery example, changes view, edits an interval and returns to the gallery
- **THEN** no API or external requests occur and the example never changes into a live workspace

#### Scenario: Recover from a failed connection
- **WHEN** a contributor chooses Offline and retries the failed connection
- **THEN** the sample timeline loads locally and reloading the page restores the failure

#### Scenario: Open a development link in a built client
- **WHEN** someone follows a gallery link outside development
- **THEN** the fixed synthetic showcase opens instead of the live workspace

#### Scenario: Compare working layouts
- **WHEN** a contributor runs the working UI checks
- **THEN** the checks exercise light and dark modes, a saved accent, keyboard focus, reduced motion, text scaling and narrow screen bounds separately from the fixed showcase
