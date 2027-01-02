# Settings and privacy

Daysplice runs on your machine, reads your ActivityWatch history and keeps its own database next to it.
This page covers what it stores, what can leave your machine and how to remove it.

## Settings

Open **Settings** from the header, or **More** on a phone.

| Tab | What it holds |
| --- | --- |
| **Appearance** | Theme, accent, surface tone and day spacing. The same choices as the header's **Appearance** dialog. |
| **Icons & privacy** | Whether to show app and site icons, and whether to fetch missing ones online. |
| **Review** | How short an Unknown gap must be to fold in **Intervals**. |
| **Data & storage** | Where your database and settings live on disk. |
| **AI & MCP** | Your AI CLI, the data each feature may send, Autopilot and MCP setup. |

Settings that are not in the app, such as the reporting time zone, are in the [configuration reference](../reference/configuration.md).

## Where your data lives

Daysplice keeps everything in one data directory.
A source checkout uses `./data`, the Docker image uses its `/data` volume, and an installed CLI uses your system's application data folder.
**Settings → Data & storage** shows the exact paths, and [Configuration](../reference/configuration.md#data-directory) explains how to move the directory.

The directory holds:

- The SQLite database.
- Backups of the database, taken before each upgrade changes it.
- The icon cache.
- An optional `config.json` with your settings, MCP tokens and ActivityWatch key.
- An optional `autopilot.token` trigger file for scheduled Autopilot runs.
- An owner-only `web-push.json` with local signing keys and browser subscriptions if you set up Web Push.

Daysplice reads ActivityWatch through its local API and never writes to it.
That is why you can't edit Observed: the original record stays in ActivityWatch.

## What Daysplice stores

Daysplice stores what you create, not a copy of your ActivityWatch history:

- Manual entries, corrections, hidden spans and Work Blocks.
- Projects, categories, assignments and rules.
- Every change as a revision, which is what lets **Undo** reverse it.
- Agent proposals and their approvals.
- Your AI data settings, saved briefs, reviews and suggestions, Autopilot settings and a record of each run.

The icon cache lists the apps and site domains it has icons for.
Long ranges keep some totals in memory while the service runs, without titles, URLs or notes, and never write them to disk.

**Watcher details** load only when you open them, and that response stays in the app.
An AI feature can only send the smaller set of fields you choose in [watcher context](agent-and-ai.md#watcher-context).

## What can leave your machine

Daysplice has no analytics, telemetry, update check or account.
Four things can leave your machine:

1. Icon lookups: when an app or site has no cached icon, Daysplice fetches one over HTTPS and sends only the domain, never a title, URL path or query.
   This is on by default.
   Turn it off in **Settings → Icons & privacy**, or with `daysplice config set icons.fetchOnline false`.
2. Your AI CLI: after you preview a feature, Daysplice sends its packet to the CLI you enabled, and with Autopilot on it also sends packets within the limits you approved.
   That CLI may pass the packet to a hosted model under your own account.
   See [Agents and AI](agent-and-ai.md).
3. An MCP client you connected: the agent receives bounded answers to its questions, with sensitive fields hidden unless its token allows them.
4. [Web Push](agent-and-ai.md#notifications): only if you enable it, your browser's push service receives an encrypted run ID.
   It can see the subscription, your IP address and delivery timing, not your activity.
   Disable Web Push in Organize before clearing site data so Daysplice can remove that browser's subscription.

## MCP redaction

A new MCP token can't see window titles, URLs, notes, rule patterns, watcher fields or saved AI output.
Each of those needs its own scope, and URLs are shortened to `scheme://host/path` even when granted.

A hidden field comes back empty with a flag that says it was redacted, so an agent can tell "no value" apart from "not allowed".
[MCP](../reference/mcp.md#available-scopes) lists every scope and what it reveals.

## What filtering can't catch

Filtering works on known fields, not on meaning.
A title can contain a customer's name, a path can reveal how your folders are organized, and a note can contain anything you typed.
Daysplice masks common credential patterns, but it can't recognize every secret in free text.
Treat watcher details, and any title or URL scope you grant, as sensitive.

## Other programs on your machine

The session and token checks separate the browser, an MCP token and an anonymous caller.
They don't protect you from another program running as your user, which can read the database file or open the local web UI.

If that matters to you, run with `DAYSPLICE_SERVE_CLIENT=false` and a private `DAYSPLICE_UI_BOOTSTRAP_SECRET`, and keep sandboxing on for local agents you don't trust.
See [MCP](../reference/mcp.md) for the full threat model.

## Removing your data

**Undo** reverses one timeline change at a time.
**Forget AI history** in **Settings → AI & MCP** deletes the AI run records, and **Clear icon cache** in **Settings → Icons & privacy** (or `daysplice icons clear`) removes cached icons.
Both are permanent.

To remove everything, stop Daysplice and delete the data directory.
With Docker, remove the container and then the volume with `docker volume rm daysplice-data`.
Token files you wrote elsewhere with `--write-token-file`, and a config file set with `DAYSPLICE_CONFIG_PATH`, live outside the data directory, so delete them separately.
ActivityWatch is not affected.
