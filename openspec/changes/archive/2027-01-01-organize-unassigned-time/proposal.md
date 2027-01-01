## Why

Most reports depend on projects and categories, but with a new catalog and no rules almost nothing is assigned.
Nearly every chart in Reports is then one grey Unassigned block.
The review queue lists unassigned intervals one at a time, and AI suggestions can only choose from existing projects, so neither helps much when the catalog is mostly empty.
Issue #139 collects this.

## What Changes

- Add an **Organize** question to Reports that shows how much active time in the range has a project and a category, with the same totals as Reports.
- Group the unassigned time a rule can still change by website, app and repeated window title word, ranked by duration, with the rule each group would become and a few sample captures.
- Let a person choose an existing or new project or category for a group and open the rule builder with that rule added, the report range as the dry-run range and the usual apply and Undo.
- After the rule applies, show it in Organize with **Undo** until anything else changes the timeline.
- Offer **Organize unassigned time** from the Unassigned total.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `reports`: an Organize question shows coverage and groups unassigned time into reviewable rules.
- `rule-editor`: the rule builder accepts a rule prepared by another view and previews that view's range.

## Impact

A new pure domain module, `src/domain/organizeTime.ts`, computes coverage and groups from Edited spans and measures each group with the rule engine.
`src/client/reports/OrganizeSection.tsx` loads the range through the existing Edited timeline read, so titles stay in the tab.
`RulesPanel` gains two optional props for a prepared rule and its preview dates.
The server, contracts, MCP and CLI don't change.
