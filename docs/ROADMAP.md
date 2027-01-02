# Daysplice roadmap

**Turn a day of window switches into a week you can understand and correct.** Daysplice is a local web app for one person using ActivityWatch. Start with one selected device at a time. Make the everyday experience fast enough to use between meetings.

[GitHub Issues](https://github.com/devmarkpro/daysplice/issues) holds the backlog and acceptance criteria. The [project](https://github.com/users/devmarkpro/projects/6) tracks status. These milestones describe outcomes in delivery order. No dates are promised.

| Milestone | What you can do at the end |
| --- | --- |
| [01 · Foundation](https://github.com/devmarkpro/daysplice/milestone/1) | Launch the skeleton locally, inspect the design system and run repeatable checks with synthetic data. |
| [02 · Daily timeline](https://github.com/devmarkpro/daysplice/milestone/2) | Review a day, fill a gap, correct a captured block and undo an accidental change. |
| [03 · Weekly timeline](https://github.com/devmarkpro/daysplice/milestone/3) | Move work between days, resize it and see the same result in both views. |
| [04 · Projects and rules](https://github.com/devmarkpro/daysplice/milestone/4) | Organize entries by project and category, preview matching rules and explain each assignment. |
| [05 · Visual reports](https://github.com/devmarkpro/daysplice/milestone/5) | Explore where time went, drill down to supporting intervals and export the filtered result. |
| [06 · Agent access](https://github.com/devmarkpro/daysplice/milestone/6) | Use a local MCP client to inspect activity and make authorized, reversible changes. |
| [07 · Standalone CLI & packaging](https://github.com/devmarkpro/daysplice/milestone/7) | Run Daysplice from a structured CLI with shell completions or a self-contained zero-Node executable. |
| [08 · Extended time horizons](https://github.com/devmarkpro/daysplice/milestone/8) | Explore activity across Month, Quarter, Year, and adaptive Custom ranges up to 366 days with Observed/Edited parity and direct drill-down. |
| [09 · Bring-your-own AI](https://github.com/devmarkpro/daysplice/milestone/9) | Connect your own authenticated local Claude Code, Codex, Antigravity, or OpenCode CLI for grounded Daily Briefs, session titles, project/category/rule suggestions, long-range narrative reviews, opt-in reversible Autopilot (#113), and full MCP data access (#114). |
| [11 · Activity graph](https://github.com/devmarkpro/daysplice/milestone/11) | See how apps, sites, projects and categories connect through direct switches, find the groups of tools you work in and follow the graph across a range. |
| [13 · Watcher evidence](https://github.com/devmarkpro/daysplice/milestone/13) | Inspect what each watcher recorded for an interval without counting overlapping work twice. |
| [14 · Watcher intelligence](https://github.com/devmarkpro/daysplice/milestone/14) | Use fields from any installed watcher to understand and organize captured work. |

## How editing works

ActivityWatch provides read-only evidence. Daysplice keeps its own entries and corrections. The shipped [day-review spec](../openspec/specs/day-review/spec.md) (archived in [2026-12-30-add-day-review](../openspec/changes/archive/2026-12-30-add-day-review/proposal.md)) covers the first read path. Daily editing and later milestones get their own change proposals. Scaffold once in the foundation milestone. The first usable release is read-only day review. Use a single reporting timezone across clients. Day review reads it from local service settings.

- **Observed** shows the original confirmed active intervals. Keep idle and missing coverage distinct. Preserve links to the source behind a grouped card.
- **Edited** starts with that timeline. A correction replaces its original span in this view. A manual entry takes priority over captured activity it covers. Deleting a captured block hides it in Edited. Deleting a manual entry reveals underlying activity. Make restore and undo easy to find.
- Moving captured time leaves a marked gap at its original location until restored. Resizing keeps removed portions hidden. A saved entry wins over a hidden span, which wins over observed activity. Saved entries never overlap on the same device. Manual entries, hidden spans and corrections belong to the selected device. Restoring a moved block removes its replacement and releases its original span together in one operation. Anchor the original span to fixed instants and minimal source references so later watcher updates cannot shift the correction.
- Use one interval calculation in day, week, reports and MCP. Never sum Observed and Edited. Preview collisions with other saved entries and require explicit resolution. Reject invalid or ambiguous times with an explanation.
- Drag a block to move it. Drag either edge to resize. Show the proposed start, end and duration before release. Offer exact time fields and keyboard controls. Support creating a new entry in an empty range, splitting, merging and deleting.
- Week uses the same controls across seven dates. Preserve elapsed duration when moving, prompt when a local time is ambiguous and keep overnight entries intact across day boundaries.

**Example.** An editor is active from 09:00 to 10:00. Add a meeting from 09:15 to 09:30. Edited now shows 45 minutes of development and 15 minutes of meeting. Move the meeting to Tuesday and Monday shows the whole hour of development again. Observed stays unchanged throughout.

## What the work was

Project answers “which effort?” Category answers “what kind of work?” Allow either to be unassigned. Research, Development, Code review, Meeting and Study are reusable global categories. A meeting for Atlas and a meeting for Orbit share the same category. Use stable IDs and leave room for project-specific categories later.

A visual rule builder validates inputs as you type. Show a sample match and an explanation, then dry-run over a selected range with counts, conflicts and before/after examples. Nothing changes until the user applies it. Explicit user assignments win per field, followed by the first matching enabled rule for that field, then Unassigned. Preserve a clear way to return to automatic assignment.

Assigning a category or project to captured time saves a field override for that device and span without freezing a new time entry. Edited includes those overrides. Observed uses the original time and automatic classification only.

The dry-run range limits the preview only. Before applying, explain that the new ruleset applies to all history and future activity. Evaluate it at read time. Undo restores the previous revision. Split adjacent same-app cards at project or category changes. Website rules use optional web watcher data aligned to active browser time. If missing, keep the app label.

## What the reports answer

| Question | View | Interaction |
| --- | --- | --- |
| Where did my week go? | Category distribution ring and duration list | Select a category to filter and see its share. |
| When did I do each kind of work? | Weekly category heatmap | Inspect a cell and open that time range. |
| When was I focused? | Focus heatmap and daily lines for context shifts and distractions | See the metric definition and the transitions counted. |
| Which tools dominated each category? | Treemap with apps and sites nested inside categories | Expand small groups into a sorted list. |
| How did my time divide across tools? | Sankey from range to categories to apps or sites | Follow one path and inspect its intervals. |

Use the same range, timezone, device, project, category and Observed/Edited selection across reports. Show unattributed time explicitly. Do not infer distraction from every app switch. Define focus labels, thresholds and counting examples before implementing those metrics. A missing signal stays unknown. See the [design guide](DESIGN.md).

## Agent boundary

A local MCP server exposes bounded ActivityWatch reads and Daysplice operations through shared services. Start read-only. Add explicit write permissions, approval of each preview by the person in the Daysplice UI, conflict checks, audit history and undo. Warn that a client may forward results to a hosted model. Treat titles and URLs as untrusted private data. No arbitrary ActivityWatch proxy or raw watcher writes.

## Desktop compatibility now, optional installer later

Keep a single-install experience possible on macOS, Windows and Linux. The skeleton must separate the UI, time calculation, service transport, storage and capture lifecycle. After the first working day view, check those boundaries before committing to a database driver. This review can conclude with continued web delivery. No desktop framework or Rust rewrite is scheduled.

A future installer should reuse an existing ActivityWatch instance or offer to manage a bundled copy after explicit consent. Guide the user through OS permissions. Make capture visible, pausable and removable. Preserve existing activity history and never start duplicate watchers. See the [desktop trade-offs](STACK.md#desktop-options).

## Later or outside the current plan

Revisit project-specific categories and merging multiple devices after the core workflows are reliable. Milestone `09 · Bring-your-own AI` includes [reversible Autopilot](AI.md#autopilot) for one device. Hosted or bundled AI models, Daysplice cloud accounts, clients, billing, invoicing, hosted sync, and screen capture remain outside these milestones.
