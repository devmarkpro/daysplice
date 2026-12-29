# Daysplice

**Shape your time.** Daysplice is a planned local-first web app for reviewing ActivityWatch history, editing your day and week, and exploring how your time divides across projects and categories.

[Roadmap](docs/ROADMAP.md) · [Design principles](docs/DESIGN.md) · [Technology decisions](docs/STACK.md) · [Issues](https://github.com/devmarkpro/daysplice/issues) · [Milestones](https://github.com/devmarkpro/daysplice/milestones)

## Project status

Planning stage. The first implementation task is [the application skeleton](https://github.com/devmarkpro/daysplice/issues/1). This repository currently contains documentation and OpenSpec tooling. There is no running dashboard yet.

## Start here

Use Node.js with npm. The initial setup was tested with Node 26.

```sh
npm ci
npm run spec -- list
npm run spec -- status --change add-day-review
npm run check
```

The check validates all current specs and changes in strict mode. Read [AGENTS.md](AGENTS.md) for the development workflow and [day review](openspec/changes/add-day-review/proposal.md) for the first proposed behavior.

## Product direction

| Reference | What to borrow |
| --- | --- |
| [Dayflow](https://github.com/JerryZLiu/Dayflow) | A readable day of activity cards. Start with app and window events, without taking screenshots. |
| [Timing](https://timingapp.com/help/quick-start) and [reports](https://timingapp.com/help/reports) | Turn a timeline selection into a project entry. Let users choose the source of report totals. |
| [Memtime](https://www.memtime.com/how-it-works) | Keep private activity alongside the timesheet and offer different levels of detail. |
| [Toggl Track](https://support.toggl.com/en-us/article/the-timeline-feature-1txzwm1/) | Create an entry from captured activity in a calendar view. |
| [ActivityWatch](https://docs.activitywatch.net/en/latest/features/user-interface.html) | Reuse existing capture and device history. Focus this UI on reviewing and correcting the day. |
