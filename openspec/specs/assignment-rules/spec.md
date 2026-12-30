# assignment-rules Specification

## Purpose

Evaluate deterministic, bounded assignment rules on read across all history without an AI model, resolving `project` and `category` independently (`manual override -> first enabled matching rule -> Unassigned`), splitting contiguous same-app cards when effective assignments change, exposing privacy-safe per-field match explanations, and supporting strictly read-only dry-run previews before explicit revision-checked application and undo.

## Requirements

### Requirement: Deterministic, bounded rule specification and validation
The domain rules engine SHALL evaluate ActivityWatch fields (`app`, `title`, `site`, `url`) with bounded linear-time operators (`equals`, `contains`, `starts-with`, `ends-with`, `domain-matches`, `glob`), documented normalization, strict length and wildcard bounds, and structured validation reporting invalid patterns, disallowed URL queries or fragments, incompatible field-operator pairs, missing targets, and unknown catalog references.

#### Scenario: ActivityWatch examples, normalization, long inputs, and invalid-input reporting
- **WHEN** rules are validated and evaluated against synthetic ActivityWatch window and sanitized browser evidence including case variations, Unicode text, missing `site`/`url` fields, 50,000-character adversarial inputs, and invalid rule definitions (such as `url` patterns containing `?` or `#`, `domain-matches` on `title`, malformed domains, >8 glob wildcards, or rules with no project/category target)
- **THEN** valid rules match deterministically in bounded linear time across repeated runs, missing fields never match or infer URLs from titles, and invalid rules return clear structured validation issues without crashing or writing state

### Requirement: Independent per-field precedence, read-time evaluation, same-app splitting, and match explanations
The system SHALL evaluate the active ruleset on read across all history without storing stale derived rule assignments, apply `manual override -> first enabled matching rule -> Unassigned` independently for `project` and `category`, split adjacent same-app active cards whenever effective project or category changes, keep Observed automatic-only, and expose the winning rule and privacy-safe matched condition reasons per field.

#### Scenario: Precedence, ties, reordered/disabled rules, same-app splitting, and read-only dry-run preview
- **WHEN** a device timeline contains contiguous same-app windows with different titles/sites, competing overlapping rules, disabled rules, manual Edited overrides on one field only, and a user runs a dry-run preview of a reordered candidate ruleset before explicitly applying or undoing it
- **THEN** each field resolves independently (manual override wins on Edited only, then first enabled matching rule by priority/id, then Unassigned), contiguous same-app slices split at project/category transitions and coalesce when assignments agree, every active span exposes its winning rule and matched-condition explanation per field, preview executes strictly read-only with zero storage writes or revision changes, applying requires matching `expectedRevision`, and undo restores the prior ruleset while preserving manual overrides
