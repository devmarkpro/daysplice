## Context

See proposal.md for the motivation.
Reports already computes an Unassigned total from Edited spans: active and saved-entry time missing a project or a category.
The rule engine in `src/domain/assignmentRules.ts` is pure, and the rule builder already runs a dry run over a chosen range and applies a ruleset to all history with one-step Undo.
Window titles reach the client through the Edited timeline read and are never sent anywhere else.

## Decisions

### Coverage matches Reports

Organize counts active and saved-entry time, and time missing a project or a category is unassigned, exactly as the Reports Unassigned total does.
It always uses Edited time, because rules apply there, and says so when the report is on Observed.
It follows the report's project and category filters like every other question, so filtering to an Unassigned project organizes only the time without one.
The rule it prepares still applies to all history, and the dry run shows that.
The unassigned part splits into time a rule can still change and time that needs a manual choice: saved entries, private browsing and fields someone cleared by hand.
A manual clear is an explicit choice, so no group ever counts it.

### Groups come from captures, measured by the rule engine

Active slices with different window titles merge into one Edited span, and a rule evaluates each title on its own.
Organize therefore works on each span's sources, clipped to the span so an edited end is respected.
Candidates are websites (`domain-matches`), apps whose time is mostly outside websites (`equals`) and title words (`contains`).
Each candidate is measured by compiling a one-rule ruleset and evaluating every capture, so a group's duration is what the dry run will show, including a word matched inside a longer word.
A capture counts once per group, but it can be in an app group and a title word group, and the list says so.

A title word qualifies when it repeats across at least two distinct titles, isn't a stopword or the app's or website's own name, and isn't in nearly every title, such as a browser profile name.
Counting distinct titles rather than time keeps the one project someone worked on all day.
A title word is dropped when at least half of its matched time only contains it inside longer words, since its label would then misname what the rule matches.
A title word whose captures sit inside a larger title word's captures is dropped too, such as a page name inside one project's titles.
App and website groups stay even when a title word matches the same time, because an app rule usually sets a category and a title word usually names a project.

Clustering titles by similarity was the alternative, but it gives groups that no single rule can express, and the point is to end with a rule the person can read.

### The rule builder stays the only way to apply

**Review rule** opens the existing rule builder with the prepared rule added after the saved rules, its name focused and the report range as the custom dry-run range.
Nothing applies until the person runs the dry run and applies, and explicit assignments keep priority as they always do.
The button stays enabled without a choice and explains what is missing, because a disabled button hides why.
When the applied ruleset includes the prepared rule, the builder closes and Organize shows the rule with **Undo** and takes focus.
The offer disappears once the timeline revision moves past the one the rule made, so Undo never reverts someone else's change.

### Titles stay in the tab

Organize reads the range through the same Edited timeline route as Day and Week and computes everything in the browser.
Sample titles render only after the person opens them.
No new route, contract or stored artifact is needed.

## Risks

- A very long range loads every span in it, so Organize follows the same 336-hour limit as Reports.
- A `contains` rule can match more than its label suggests; showing the measured total and the samples, and the dry run before apply, keeps that visible.
