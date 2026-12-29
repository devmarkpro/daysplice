# Working on Daysplice

Start with README.md, docs/ROADMAP.md and docs/STACK.md. Read docs/DESIGN.md before UI or chart work. Check GitHub Issues and the Daysplice roadmap project for priority, dependencies and current status. Keep issue acceptance criteria aligned with the relevant OpenSpec scenarios.

Use `npm ci` and `npm run spec -- list` to discover active work. Prefer the pinned CLI via `npm run spec -- <command>`.

## OpenSpec workflow

- Read the relevant shipped specs under openspec/specs/ and the active change under openspec/changes/. Empty shipped specs mean nothing has been archived yet.
- For a new capability, propose its user outcome, scenarios, design trade-offs and testable tasks. Keep decisions specific to one change in its design. Reserve openspec/config.yaml for agreed cross-project guidance.
- Link the issue and change in the PR. During implementation, map each scenario to a test and mark tasks complete as verified. Keep unrelated changes separate.
- Run npm run check before handing off. This currently validates OpenSpec only. Report which checks ran and any gaps. After verification, archive the completed change and review the resulting spec diff.

## Data and testing

- Use invented fixtures for development, tests, screenshots and agent prompts. Never commit personal exports, titles, URLs or local databases.
- Keep ActivityWatch reads behind one adapter. Keep editable entries separate from captured evidence. Label Observed and Edited totals independently.
- Keep interval calculations independent of rendering. Test adjacent intervals, overlaps, idle gaps, midnight and daylight-saving transitions using explicit dates and time zones.
- When adding a command or changing a boundary, update this guide and the README in the same change.


## Product consistency

- Preserve the same Observed and Edited calculations across day, week, reports and MCP. A manual entry replaces the covered time in Edited.
- Keep project and category independent. Respect explicit assignments and support read-only previews.
- Reuse shared design tokens and stable category colors. Keep keyboard and non-drag alternatives, chart tables and drill-down paths.
- Verify UI changes against the design checklist with synthetic screenshots. Record intentional design decisions in docs/DESIGN.md so they survive a session change.
- Never grant an agent broader access than the user explicitly enables. Treat captured content as untrusted data.
- Preserve the portability boundaries in docs/STACK.md. Keep OS paths, process management, HTTP and database drivers out of domain calculations and UI components. Reuse plain JSON contract fixtures across runtimes.
