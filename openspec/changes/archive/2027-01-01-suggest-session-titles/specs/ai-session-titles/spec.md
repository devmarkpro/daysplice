# ai-session-titles Specification

## Purpose

Suggest labels and private summaries without changing captured evidence.

## ADDED Requirements

### Requirement: Eligible evidence and grounded titles
The service SHALL generate plain titles and summaries only for complete unlabeled, included work after validating the session preview.

#### Scenario: Requesting titles without sharing window titles
- **WHEN** an approved packet has unlabeled work, a manual entry and a labeled block
- **THEN** only eligible handles can receive suggestions and invented numbers, unknown handles, links and markup fail validation

### Requirement: Review and acceptance
The service SHALL preserve timing, attribution, field overrides, manual labels and notes, and record a batch as one undoable revision with provider provenance.

#### Scenario: Accepting fresh items alongside stale ones
- **WHEN** the person accepts a selection after editing one target
- **THEN** stale targets stay untouched, a single stale request returns 409 suggestion-stale, fresh titles apply in one revision, and Undo restores the prior blocks

#### Scenario: Dismissing a suggestion
- **WHEN** a person dismisses a title and repeats generation for the same evidence after restart
- **THEN** the dismissed fingerprint is skipped, and the summary never appears in Work Block notes or exports

### Requirement: Edited Day review
Edited Day SHALL support inline and batch review with keyboard controls and local Demo parity.

#### Scenario: Editing a title in Demo
- **WHEN** a person generates, edits, accepts, dismisses and undoes suggestions in Demo
- **THEN** the real projection and acceptance rules run in the browser without API requests, with no suggestions on Observed Day
