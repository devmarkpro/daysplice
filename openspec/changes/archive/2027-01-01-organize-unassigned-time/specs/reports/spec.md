## ADDED Requirements

### Requirement: Organize unassigned time
Reports SHALL offer an Organize question that shows how much Edited active time in the range has a project and a category, with the same filters and totals as Reports.
It SHALL group the unassigned time a rule can still change by website, app and repeated window title word, ranked by duration, without counting a capture twice in one group.
Each group SHALL show its duration, the rule it would become and sample captures, and titles SHALL stay in the browser.

#### Scenario: See coverage and groups
- **GIVEN** a week where most active time has no project or category
- **WHEN** the person chooses **Organize unassigned time** from the Unassigned total
- **THEN** Organize shows the organized share with the same unassigned total as Reports, and lists groups such as a title word with its duration, rule and samples

#### Scenario: Leave explicit choices alone
- **GIVEN** time with a manually cleared category, private browsing or a saved entry
- **WHEN** Organize groups the unassigned time
- **THEN** that time counts as needing a manual choice and no group includes it

#### Scenario: Prepare a rule from a group
- **GIVEN** a group for a repeated title word
- **WHEN** the person chooses an existing or new project and presses **Review rule**
- **THEN** the rule builder opens with that rule added and the report range as the dry-run range, and nothing changes until the person applies it

#### Scenario: Undo a rule applied from Organize
- **GIVEN** the person applied a rule prepared in Organize
- **WHEN** Organize returns
- **THEN** it names the rule with **Undo**, the coverage reflects the rule, and Undo restores the previous coverage
