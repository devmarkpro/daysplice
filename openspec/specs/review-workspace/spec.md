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

### Requirement: Choose a local appearance
Daysplice SHALL offer system, light and dark modes, presets and a customizable accent with readable contrast.

#### Scenario: Customize and reset
- **WHEN** a person chooses a mode and custom color and reloads the browser
- **THEN** the appearance persists across review views until the person changes it or restores the system defaults
