# review-workspace Specification

## Purpose

Help a person find and correct an interval without losing their place, using a layout and color scheme that work on their screen.

## Requirements

### Requirement: Navigate and edit the visible timeline
Daysplice SHALL use the available desktop workspace for Day and Week and preserve the position of the underlying timeline while editing.

#### Scenario: Wide display and narrow display
- **WHEN** a person views Day or Week on a wide desktop and then a phone
- **THEN** the timeline grows with the desktop width and height and the phone has no page-level horizontal overflow

#### Scenario: Find and correct an interval
- **WHEN** a person navigates from the day overview to an interval and opens its edit action
- **THEN** the editor shows the interval without shifting the timeline or revealing private details automatically and cancellation returns focus to the trigger

#### Scenario: Escape while saving a draft
- **WHEN** an entry, catalog item or rule update is still saving and the person presses Escape repeatedly
- **THEN** the editor stays open, a failed request leaves the draft and error visible, and Escape works again once the request settles

### Requirement: Navigate report sections
Daysplice SHALL let a person jump between report sections without losing the selected filters or their place as charts load.

#### Scenario: Jump between sections and change a filter
- **WHEN** a person follows the links for distribution, weekly pattern, focus, tools, time flow and breakdown, then changes a category filter
- **THEN** each link reaches its section, loading the charts keeps the selected section in view, and Back, Forward and reload keep the report filters consistent with the URL

### Requirement: Choose a local appearance
Daysplice SHALL offer system, light and dark modes, presets and a customizable accent with readable contrast.

#### Scenario: Customize and reset
- **WHEN** a person chooses a mode and custom color and reloads the browser
- **THEN** the appearance persists across review views until the person changes it or restores the system defaults

#### Scenario: Read focus transitions across themes
- **WHEN** a focus heatmap cell contains a transition count and the person switches between light and dark themes
- **THEN** the marker has at least 4.5:1 contrast against the cell in both themes
