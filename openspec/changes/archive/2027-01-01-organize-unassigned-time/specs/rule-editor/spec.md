## ADDED Requirements

### Requirement: Review a rule prepared by another view
The rule builder SHALL accept a rule prepared by another view, add it after the saved rules with a unique id, focus its name and preview the preparing view's date range.
The prepared rule SHALL follow the same validation, dry run, apply and Undo as any draft.

#### Scenario: Open a prepared rule
- **GIVEN** a rule prepared from a weekly report with an id that a saved rule already uses
- **WHEN** the rule builder opens
- **THEN** the rule appears last with a new id and its name focused, and the custom dry-run range covers that week
