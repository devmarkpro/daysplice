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
| [15 · Organize my day automatically](https://github.com/devmarkpro/daysplice/milestone/15) | Start with an empty project list and let Autopilot organize completed work, learn from corrections and report what changed. |
| [16 · Optional Web Push](https://github.com/devmarkpro/daysplice/milestone/16) | Receive a generic notification in an enrolled browser with the tab closed, without granting remote access to the service. |

## Where the detail lives

The milestones describe outcomes, not behavior.
The settled behavior lives in the shipped specs under [`openspec/specs/`](../openspec/specs/), which are the normative description of what the app does:

| Question | Spec |
| --- | --- |
| How does editing work, and what do Observed and Edited each promise? | [timeline-editing](../openspec/specs/timeline-editing/spec.md) |
| How does moving work across days, midnight and daylight-saving changes behave? | [weekly-timeline](../openspec/specs/weekly-timeline/spec.md) |
| How are projects, categories and overrides stored? | [projects-and-categories](../openspec/specs/projects-and-categories/spec.md) |
| How does a rule decide an assignment? | [assignment-rules](../openspec/specs/assignment-rules/spec.md) |
| What does each report answer, and what may it never merge? | [reports](../openspec/specs/reports/spec.md) |
| What does a day review show? | [day-review](../openspec/specs/day-review/spec.md) |

A capability that has not shipped yet has its own change under [`openspec/changes/`](../openspec/changes/), and that change is where its design trade-offs live.

Across every milestone, Daysplice keeps one reporting timezone for all clients.

## Agent boundary

A local MCP server exposes bounded ActivityWatch reads and Daysplice operations through shared services. It starts read-only. Write permissions come later, and only with approval of each preview by the person in the Daysplice UI, conflict checks, audit history and undo.

Warn that a client may forward results to a hosted model. Treat titles and URLs as untrusted private data. There is no arbitrary ActivityWatch proxy and no raw watcher write. See the [MCP reference](reference/mcp.md) for the current boundary.

## Desktop compatibility now, optional installer later

Keep a single-install experience possible on macOS, Windows and Linux. The skeleton must separate the UI, time calculation, service transport, storage and capture lifecycle. After the first working day view, check those boundaries before committing to a database driver. This review can conclude with continued web delivery. No desktop framework or Rust rewrite is scheduled.

A future installer should reuse an existing ActivityWatch instance, or offer to manage a bundled copy after explicit consent. Guide the person through OS permissions. Make capture visible, pausable and removable. Preserve existing activity history and never start duplicate watchers.

Both the decision and the audited trade-offs are in [Technology decisions](engineering/stack.md#desktop-options) and the [desktop portability review](engineering/desktop-portability.md).

## Product direction

| Reference | What to borrow |
| --- | --- |
| [Dayflow](https://github.com/JerryZLiu/Dayflow) | A readable day of activity cards. Start with app and window events, without taking screenshots. |
| [Timing](https://timingapp.com/help/quick-start) and [reports](https://timingapp.com/help/reports) | Turn a timeline selection into a project entry. Let users choose the source of report totals. |
| [Memtime](https://www.memtime.com/how-it-works) | Keep private activity alongside the timesheet and offer different levels of detail. |
| [Toggl Track](https://support.toggl.com/en-us/article/the-timeline-feature-1txzwm1/) | Create an entry from captured activity in a calendar view. |
| [ActivityWatch](https://docs.activitywatch.net/en/latest/features/user-interface.html) | Reuse existing capture and device history. Focus this UI on reviewing and correcting the day. |

## Later or outside the current plan

Revisit project-specific categories and merging multiple devices after the core workflows are reliable. Milestone `09 · Bring-your-own AI` includes [reversible Autopilot](reference/ai.md#autopilot) for one device.

Hosted or bundled AI models, Daysplice cloud accounts, clients, billing, invoicing, hosted sync, and screen capture remain outside these milestones.
