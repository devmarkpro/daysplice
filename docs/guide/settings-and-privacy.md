# Settings and privacy

Daysplice runs on your machine, against your ActivityWatch history, and keeps its own database next to it. This page describes what it stores, what it can send, and how to make it smaller.

## Where your data lives

Daysplice writes a SQLite database, an icon cache and an optional `config.json` into one data directory. A source checkout uses `./data`. An installed CLI or executable uses the OS application data directory.

See [Configuration](../reference/configuration.md#data-directory) for the exact path per platform and how to move it.

ActivityWatch keeps its own database. Daysplice reads it through a bounded adapter and never writes to it. That is why Observed cannot be edited: the source of truth stays where it is.

## What Daysplice adds

Daysplice stores what you create:

- Manual entries and corrections.
- Hidden spans and moved blocks.
- Project and category assignments.
- Rule revisions.
- Saved AI output, such as Daily Briefs and Narrative reviews, with their runs kept separately.

Every change is a revision, which is what makes **Undo** atomic. Edit history stays local.

## Read only what you opened

Daysplice does not copy ActivityWatch history into its own database. Reads are bounded and on demand, and cached aggregates cover durations only: no titles, URLs or notes. Closing the app leaves no second copy of your activity behind.

**Watcher details** show raw captured fields, so they load only when you ask for them and only in a UI session. That inspection response stays local and is never forwarded to an agent. A separate, smaller projection is what an AI feature can send, and only for the fields you select in [watcher context](../guide/agent-and-ai.md#watcher-context).

## What can leave the machine

Nothing by default. There are exactly three paths out, and each needs you to enable it:

1. **Icon lookup.** When an app or site has no cached icon, Daysplice can fetch one over HTTPS. It sends only the domain, never a title, URL path or query. Turn it off in **Settings → Icons & privacy**, or with `daysplice config set icons.fetchOnline false`.
2. **Bring-your-own AI.** After a preview, Daysplice sends the disclosed packet for the feature you asked for to the local CLI you chose. That CLI may itself be an authenticated cloud client. That decision and that account are yours. See [Agents and AI](agent-and-ai.md).
3. **An MCP client you connected.** The agent calls tools and receives bounded results that are redacted by default. Granting a scope releases a specific field class.

Daysplice has no analytics, no telemetry, no update check and no Daysplice cloud account.

## Redaction

Sensitive fields are redacted unless you grant the matching scope to a specific token:

| Field | What it can contain |
| --- | --- |
| `titles` | Window titles |
| `urls` | Full web URLs |
| `notes` | Manual entry and correction notes, Work Block notes |
| `rulePatterns` | Assignment rule patterns |

A redacted field comes back as `null` with an explicit `*Redacted: true` flag, so an agent can tell the difference between "no value" and "not permitted".

## Leaks free text cannot avoid

Filtering handles known fields, not meaning. A title can contain a customer name, a workspace path can contain a directory structure, and a note can contain anything you typed.

Treat watcher details and any granted title or URL scope as sensitive. Daysplice masks common credential patterns, but it cannot identify every secret in free text.

## Local process boundary

The UI-session and token checks separate the browser, an MCP token, and an anonymous API caller. They do not isolate another process running as you on the same machine. A shell command can read the database file or navigate the loopback UI.

If that matters for your threat model, run with `DAYSPLICE_SERVE_CLIENT=false` and a private `DAYSPLICE_UI_BOOTSTRAP_SECRET`, and keep sandboxing enabled for untrusted local agents. See [MCP](../reference/mcp.md) for the full boundary.

## Deleting things

**Undo** reverses one change at a time. To remove the whole local store, stop the service and delete the data directory. The next start creates a fresh one and reads ActivityWatch again. ActivityWatch itself is untouched.
