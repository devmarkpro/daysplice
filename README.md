# Daysplice

**Shape your time.**

Daysplice is a local web app for reviewing your ActivityWatch history, correcting your day and week, and seeing how your time splits across projects and categories.

![Daysplice Day view showing a timeline of sessions, an Edited total and an Observed total side by side](docs/images/day-sessions.webp)

## What it does

ActivityWatch records which app and window you used, minute by minute.
Daysplice turns that record into a day and a week you can read, correct and report on.

- Review your time as sessions, intervals or a week grid.
  All three use the same calculation, so the total on Day is the total in Reports.
- Correct it by moving, resizing, splitting, merging, hiding or restoring an interval, and undo any single change.
- Organize it with projects and categories, by hand or with rules you dry-run before applying.
  A rule keeps working as new activity arrives.
- Explore it with heatmaps, treemaps, Sankey flows and an activity graph.
  Every chart has a table and a path back to the intervals behind it.
- Ask your own agent about it through a local MCP server or your own AI CLI.
  Both are read-only until you allow more, and you choose which captured fields an agent can see.

Daysplice adds to ActivityWatch and never changes it.
**Observed** is what the watchers recorded, and it stays fixed.
**Edited** is Observed plus your corrections.
The two are shown side by side and never added together.

## Try it

You need [ActivityWatch](https://activitywatch.net) running on the same machine.
The quickest start is the Docker image:

```sh
docker run -d --name daysplice \
  -p 127.0.0.1:43110:43110 \
  --add-host=host.docker.internal:host-gateway \
  -v daysplice-data:/data \
  -e TZ=Europe/Amsterdam \
  --restart unless-stopped \
  devmarkpro/daysplice:nightly
```

Set `TZ` to your own time zone, then open <http://127.0.0.1:43110>.
To look around first, open <http://127.0.0.1:43110/demo>, which uses invented data and never contacts ActivityWatch.

`nightly` is built from `main`, and there is no stable release yet.
On Linux, use host networking instead, as [Running with Docker](docs/reference/docker.md) explains.
That page also covers `compose.yaml` and connecting an MCP client.

### From source

Install Node.js 26 LTS and npm 11, then follow [Build and run](CONTRIBUTING.md#build-and-run) in CONTRIBUTING.md.
That page also covers development mode, the CLI and the standalone executable.

## Learn how it works

| Page | Read it when |
| --- | --- |
| [Day and week](docs/guide/day-and-week.md) | You are reading a timeline, correcting an interval, or wondering why two totals differ. |
| [Find time and review queue](docs/guide/find-time.md) | You know roughly when something happened, or want Daysplice to point at what needs attention. |
| [Organizing your time](docs/guide/organizing.md) | You want projects, categories, rules, website attribution or watcher evidence. |
| [Reports](docs/guide/reports.md) | You want an answer about a week, month or year, and the intervals behind it. |
| [Agents and AI](docs/guide/agent-and-ai.md) | You want a local agent, a brief, titles, suggestions or a narrative review, or you are deciding what a provider may see. |
| [Settings and privacy](docs/guide/settings-and-privacy.md) | You want to know where your data lives and what can leave your machine. |

## Reference

| Topic | Page |
| --- | --- |
| Environment variables, `config.json` and data paths | [Configuration](docs/reference/configuration.md) |
| CLI commands, shell completions and the standalone executable | [CLI](docs/reference/cli.md) |
| MCP scopes, tools and threat model | [MCP](docs/reference/mcp.md) |
| AI features, providers, watcher context and isolation rules | [AI](docs/reference/ai.md) |
| Docker, Compose and image tags | [Docker](docs/reference/docker.md) |

## Privacy

Daysplice only accepts connections from your own machine, and the Docker commands above publish its port on `127.0.0.1` only.
It keeps its database in a local data directory.
It has no analytics, telemetry, update check or account.

Four things can leave your machine:

- Icon lookups send only a domain name, to fetch an icon you don't have cached yet.
  They are on by default, and you can turn them off in **Settings → Icons & privacy**.
- An AI CLI you enabled receives a packet after you preview it, or within the limits you approved for Autopilot.
- An MCP client you connected receives only the fields its token allows.
- If you enable [Web Push](docs/guide/agent-and-ai.md#notifications), your browser's push service receives an encrypted result ID and can see when alerts go out.
  Web Push is off by default.

Window titles, URL paths and notes stay out of agent data by default.
AI features do include a filtered set of watcher fields by default, and **Preview data** shows exactly what a provider would receive.
The raw watcher details you inspect in the app are never sent to an agent.
See [Settings and privacy](docs/guide/settings-and-privacy.md) for the details.

## Contributing

Bugs and ideas go to [GitHub Issues](https://github.com/devmarkpro/daysplice/issues), and the [roadmap](docs/ROADMAP.md) shows where the project is going.
If you want to change the code, start with [CONTRIBUTING.md](CONTRIBUTING.md).
