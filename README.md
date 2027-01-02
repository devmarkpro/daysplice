# Daysplice

**Shape your time.**

Daysplice is a local-first web app for reviewing your ActivityWatch history, correcting your day and week, and seeing how your time divides across projects and categories.

![Daysplice Day view showing a timeline of sessions, an Edited total and an Observed total side by side](docs/images/day-sessions.webp)

## What it does

Daysplice reads your ActivityWatch history and turns a day of window switches into a week you can understand and correct.

**Review.** Sessions, intervals and a week grid read the same calculation, so the number on Day is the number in Reports. Move, resize, split, merge, hide or restore an interval, and undo any single change.

**Organize.** Assign projects and categories by hand, or write rules and dry-run them over your history before applying them. A rule keeps working as new activity arrives.

**Ask better questions.** Heatmaps, treemaps, Sankey flows and an activity graph answer where the week went and when you were focused. Every chart has a table and a path back to the intervals behind it.

**Bring your own agent.** A local MCP server and your own AI CLI can answer questions about your time, read-only until you grant more. You choose which captured fields an agent may ever see.

Daysplice adds to ActivityWatch. It does not change it. **Observed** is what the watchers recorded and stays fixed. **Edited** is Observed plus your corrections. The two are never added together.

## Try it

The fastest way to look around is the synthetic demo, which uses invented data and makes no ActivityWatch requests:

```sh
docker run -d --name daysplice \
  -p 127.0.0.1:43110:43110 \
  -v daysplice-data:/data \
  devmarkpro/daysplice:latest
```

Open <http://127.0.0.1:43110/demo>. To read your real history, start it with access to ActivityWatch:

```sh
docker run -d --name daysplice \
  -p 127.0.0.1:43110:43110 \
  --add-host=host.docker.internal:host-gateway \
  -v daysplice-data:/data \
  -e TZ=Europe/Amsterdam \
  --restart unless-stopped \
  devmarkpro/daysplice:latest
```

Also published at `ghcr.io/devmarkpro/daysplice`. See [Running with Docker](docs/reference/docker.md) for Linux networking, `compose.yaml` and MCP client setup.

### From source

Requires Node.js 26 LTS and npm 11.

```sh
npm ci
npm run build
npm start
```

Or use the structured CLI:

```sh
daysplice serve --open
daysplice status
```

There is also a self-contained executable with no Node.js dependency. See [the CLI](docs/reference/cli.md#standalone-zero-node-executable-node-26-sea).

## Learn how it works

| Page | Read it when |
| --- | --- |
| [Day and week](docs/guide/day-and-week.md) | You are reading a timeline, correcting an interval, or wondering why two totals differ. |
| [Find time and review queue](docs/guide/find-time.md) | You know roughly when something happened, or want Daysplice to point at what needs attention. |
| [Organizing your time](docs/guide/organizing.md) | You want projects, categories, rules, website attribution or watcher evidence. |
| [Reports](docs/guide/reports.md) | You want an answer about a week, month or year, and the intervals behind it. |
| [Agents and AI](docs/guide/agent-and-ai.md) | You want a local agent, a brief, titles, suggestions or a narrative review, or you are deciding what a provider may see. |
| [Settings and privacy](docs/guide/settings-and-privacy.md) | You want to know where your data lives and what can leave the machine. |

## Reference

| Topic | Document |
| --- | --- |
| Environment variables, `config.json`, data paths | [Configuration](docs/reference/configuration.md) |
| CLI commands, shell completions, standalone binary | [CLI](docs/reference/cli.md) |
| MCP scopes, tools and threat model | [MCP](docs/reference/mcp.md) |
| AI features, providers, watcher context and isolation rules | [AI](docs/reference/ai.md) |
| Docker, Compose and publishing | [Docker](docs/reference/docker.md) |
| Design principles and the Daybreak theme | [Design](docs/DESIGN.md) |
| Per-feature UI decisions | [UI features](docs/engineering/ui-features.md), [Reports UI](docs/engineering/reports-ui.md) |
| Testing, CI and the visual baseline | [Testing](docs/engineering/testing.md) |
| Technology decisions and boundaries | [Stack](docs/engineering/stack.md) |
| Desktop portability review | [Desktop](docs/engineering/desktop-portability.md) |
| Milestones and direction | [Roadmap](docs/ROADMAP.md) |

## Privacy

Daysplice listens on loopback only, keeps its database in a local data directory, and has no analytics, telemetry, update check or cloud account. Three things can leave the machine, and each needs you to enable it. An icon lookup sends only a domain. An AI CLI you configured receives one disclosed packet after a preview. A connected MCP client receives the fields you grant it.

Captured titles, URLs and notes are redacted for agents by default, and the raw watcher inspection response is never forwarded to one. See [Settings and privacy](docs/guide/settings-and-privacy.md).

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) for setup, the check suite, the OpenSpec workflow and how to work with coding agents.

- [Issues](https://github.com/devmarkpro/daysplice/issues) for bugs and proposals.
- [Milestones](https://github.com/devmarkpro/daysplice/milestones) for delivery order.
- [AGENTS.md](AGENTS.md) for the rules that apply to humans and agents alike.
