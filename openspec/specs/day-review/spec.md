# day-review Specification

## Purpose

Help a person reconstruct a workday from local desktop activity while keeping the original evidence intact.

## Requirements

### Requirement: Inspect one device and date
The dashboard SHALL show chronological cards on a time ruler for the selected device between consecutive midnights in the saved reporting timezone, merging touching active intervals for the same app. Each card SHALL expose duration and expandable window details.

#### Scenario: A session crosses midnight
- **WHEN** an active editor session runs from 23:55 to 00:10 and the user selects the second date
- **THEN** the card shows ten minutes and expanding it reveals the window title

#### Scenario: Private titles
- **WHEN** a person opens a day containing a private window title
- **THEN** the title stays hidden until the person expands that card

#### Scenario: Consistent day boundaries
- **WHEN** the browser changes timezone while the saved reporting zone stays the same
- **THEN** the same date retains its original boundaries and total

#### Scenario: Several documents
- **WHEN** two consecutive five-minute windows belong to the same active app on the selected device
- **THEN** one ten-minute card exposes both windows and excludes other devices

### Requirement: Distinguish activity from uncertainty
The active total SHALL count only the union of window intervals confirmed active by the device's idle watcher. Idle and unknown periods SHALL be labeled separately.

#### Scenario: Incomplete coverage
- **WHEN** a 30-minute window has 15 minutes confirmed active, ten idle and five without status
- **THEN** the total is 15 minutes and the timeline identifies ten idle and five unknown

### Requirement: Keep review local
The dashboard SHALL read ActivityWatch without changing its data or sending activity off-device. Demo mode SHALL use only synthetic data.

#### Scenario: Demo session
- **WHEN** the user opens demo mode
- **THEN** the timeline is labeled Demo and no request reaches ActivityWatch

#### Scenario: Live review
- **WHEN** the user browses dates and expands a live card
- **THEN** only local reads occur and source events remain unchanged

### Requirement: Explain unavailable data
The dashboard SHALL distinguish an empty day, an unavailable server and a server requiring authentication.

#### Scenario: Authentication required
- **WHEN** ActivityWatch rejects the request because it requires credentials
- **THEN** the view shows an authentication message without exposing credentials or showing an empty day

#### Scenario: Connection failure
- **WHEN** ActivityWatch cannot be reached
- **THEN** the user sees a connection message and a retry action

#### Scenario: Empty day
- **WHEN** the selected device returns no events for the date
- **THEN** the dashboard shows an empty day with date navigation
