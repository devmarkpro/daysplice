# ai-assignments Specification

## Purpose

Suggest existing catalog choices for unassigned work with a local dry run before a rule is accepted.

## ADDED Requirements

### Requirement: Evidence and catalog grounding
Suggestions SHALL use only active, disclosed project and category handles. Rationales SHALL cite an included session and pass the digit rule.

#### Scenario: Rejecting unsupported proposals
- **WHEN** a provider returns an archived or invented choice, an unknown session, invented figures or a title or URL condition without corresponding evidence
- **THEN** Daysplice rejects the result before presenting or applying it

### Requirement: Reviewed assignments
Daysplice SHALL update only unassigned fields and preserve explicit choices, including manual clears. It SHALL record selected changes as one revision with suggestion provenance.

#### Scenario: Applying and reversing a batch
- **WHEN** a person accepts assignments after another field was assigned manually
- **THEN** only fresh eligible fields change, the manual fields stay intact and one Undo restores the prior overrides

### Requirement: Suggested rules
Daysplice SHALL validate rules and show the existing engine's dry run before acceptance, including manual conflicts, examples, and the all-history warning.

#### Scenario: Reviewing recurring work
- **WHEN** a proposed rule matches at least two sample intervals and would affect unassigned work
- **THEN** the user can dismiss it, edit it in the builder or accept the reviewed rule in one reversible revision; stale previews cannot apply

#### Scenario: Local Demo
- **WHEN** a person requests and reviews suggestions in Demo
- **THEN** the same validation and dry-run calculations run in the browser with no API calls
