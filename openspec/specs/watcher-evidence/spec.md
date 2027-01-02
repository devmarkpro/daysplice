# watcher-evidence Specification

## Purpose

Inspect local activity across watchers without counting background work twice.

## Requirements

### Requirement: Inspect watcher events for a device and interval
The service SHALL discover valid local buckets on demand for the requested device, including unfamiliar types and secondary sources, and return bounded, typed event data with source identity and timing separately from ordinary timeline reads.

#### Scenario: A newly installed watcher overlaps foreground activity
- **WHEN** a person inspects an interval with foreground, browser, idle and additional watcher data
- **THEN** the response distinguishes contributing events from other overlapping events, preserves nested JSON and excludes other devices and adjacent intervals without changing totals

#### Scenario: A stream fails or exceeds the budget
- **WHEN** a watcher fails, returns malformed data or exceeds a limit
- **THEN** the response indicates incomplete evidence and preserves usable results from healthy streams

### Requirement: Restrict disclosure to the local UI
The service SHALL require a UI session, reject bearer credentials and arbitrary upstream parameters, withhold private data and strip URL credentials, queries and fragments without copying the inspection response to storage, logs, exports, AI or MCP.
The raw inspection response SHALL remain UI-only.
A separate bounded projection may share eligible fields under the applicable AI disclosure policy.

#### Scenario: Inspection is not authorized
- **WHEN** a caller lacks a UI session, supplies bearer credentials or requests an arbitrary bucket
- **THEN** the service rejects the request before querying ActivityWatch

#### Scenario: Private and public activity overlap
- **WHEN** an interval includes private browser activity or URLs containing credentials, queries or fragments
- **THEN** inspection withholds private details and minimizes public URLs even in nested data

### Requirement: Inspect captures in Day and Week
The dashboard SHALL request watcher details only on explicit inspection, group events by source, show event role and timing, and render arbitrary fields as inert, wrapping text with keyboard and phone access.

#### Scenario: Inspect a captured interval in either view
- **WHEN** a person opens watcher details in Day or Week and expands an event
- **THEN** the dialog shows its watcher, bucket, type, identifier, time and structured fields without changing the totals or following captured links

#### Scenario: Retry or leave an inspection
- **WHEN** an inspection fails, returns no events, is incomplete or is dismissed while loading
- **THEN** the dialog distinguishes those states, permits retry on failure and does not reveal stale data after dismissal or selection changes

#### Scenario: Offline demonstration
- **WHEN** a person uses a phone or keyboard to inspect a demo interval
- **THEN** synthetic events display with no service request, horizontal overflow or loss of focus on dismissal
