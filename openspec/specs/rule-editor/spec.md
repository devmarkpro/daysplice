# rule-editor Specification

## Purpose

Provide an accessible inline visual editor for deterministic assignment rules with live inline validation, an editable sample-match sandbox, keyboard-accessible priority ordering, read-only range-scoped dry-run previews, fresh-preview-gated explicit apply with stale-revision rejection, reversible undo preserving manual overrides, and transparent block-level match explanations.

## Requirements

### Requirement: Visual rule composer with live validation, sample match, and accessible ordering
The client workspace SHALL provide an inline visual rule editor where people can compose multi-condition assignment rules with synchronous inline validation feedback, test draft rules against editable sample activity inputs with live per-field match explanations, and reorder rule priority using keyboard-accessible controls without requiring drag-and-drop.

#### Scenario: Composing, validating, testing, and reordering rules
- **WHEN** a person opens the Rules panel, adds rules with conditions across supported fields and operators, enters an invalid condition (such as a URL query string or invalid domain), corrects it, tests a sample activity, and reorders rules with the accessible Move up/down controls
- **THEN** invalid conditions display immediate inline error feedback and disable preview/apply until resolved, valid drafts evaluate live against the sample inputs showing independent Project and Category winners and reasons, and reordering updates rule priorities deterministically with clear accessible names

### Requirement: Read-only dry-run preview, explicit apply, stale-preview rejection, and undo
The rule editor SHALL run read-only dry-run previews over a selectable sample range showing matched counts, changed assignments, manual-override conflicts, and before/after examples without persisting state, explain that preview dates limit only the sample while applying updates all history, require explicit apply of a fresh preview, reject stale previews on revision mismatch, support undo preserving manual overrides, and show why each block matched and how to resume automatic assignment.

#### Scenario: Dry-run preview, stale-preview rejection, explicit apply, block explanation, and undo
- **WHEN** a person runs a dry-run preview on a chosen range, edits the draft or encounters an intervening timeline revision change before applying, refreshes the preview, explicitly applies the ruleset, inspects an expanded block with a manual override, and triggers Undo
- **THEN** running preview persists nothing and leaves revision unchanged, any draft edit or server `409 revision-conflict` blocks apply until a fresh preview succeeds, applying updates live timelines across all history with match explanations and a Reset-to-automatic control on overridden blocks, and Undo restores the previous ruleset revision while preserving existing manual overrides

### Requirement: Review a rule prepared by another view
The rule builder SHALL accept a rule prepared by another view, add it after the saved rules with a unique id, focus its name and preview the preparing view's date range.
The prepared rule SHALL follow the same validation, dry run, apply and Undo as any draft.

#### Scenario: Open a prepared rule
- **GIVEN** a rule prepared from a weekly report with an id that a saved rule already uses
- **WHEN** the rule builder opens
- **THEN** the rule appears last with a new id and its name focused, and the custom dry-run range covers that week
