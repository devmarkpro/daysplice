## ADDED Requirements

### Requirement: Control watcher context separately from the timeline
Eligible watcher context SHALL start selected for interactive session packets and support per-source, field and feature controls.
Existing approvals SHALL NOT authorize new watcher fields or silently broaden Autopilot consent.

#### Scenario: Watcher selections and approval changes
- **WHEN** a person previews context, edits how to share a field or installs another watcher
- **THEN** the local preview reflects the minimized packet, stale approval cannot widen disclosure, and the provider sees only the verified packet
