# Agents and AI

Daysplice can use a local AI coding CLI you already have, and it can expose your activity to a local MCP client. Both are off or read-only until you turn something on.

Nothing here contacts a cloud service that Daysplice runs. It stores no API keys and bundles no model.

## Two different things

| | What it does | What it needs |
| --- | --- | --- |
| **MCP server** | Lets an external agent ask questions about your sessions, focus, projects and reports | A scoped local token, and a running service |
| **Bring-your-own AI** | Runs features inside Daysplice that generate text, using your own local CLI | A detected and enabled local CLI provider |

They are configured on the same Settings page because both involve an agent reading your activity, but they are independent. You can use one without the other.

## Preview before you send

Open **Settings → AI & MCP → Data**, choose a feature and a date, and select **Preview data**. You see the exact JSON that would leave Daysplice, locally, before any CLI runs.

Every feature that sends activity uses the same disclosure projection, so the preview is what actually goes out. Captured titles, URLs, notes and rule patterns are the sensitive fields. They are redacted unless you have granted the matching scope.

Try it with invented activity at `/demo/settings`.

## Watcher context

Captured watcher fields can add context a timeline alone cannot show: a page, a file, a document title. That is also the most sensitive data in the app, so it has its own switch.

Open **Settings → AI & MCP → Data**, choose a day and select **Choose watcher fields → Discover fields**. The scan stays local and works for newly installed watchers too.

- Fields from current and new watchers start selected for the Daily Brief, session titles and assignment suggestions.
- Turn off a whole source, turn off individual fields, or choose a transformation such as a filename, parent folder, web domain or short excerpt.
- Use **This feature only** to make one exception without changing the global choice.
- The main switch turns watcher context off everywhere.

Then use **Preview data → View packet JSON** to see the actual packet. It shows the minimized projection, not the raw inspection response.

Automatic filtering removes common credentials and identities, shortens text, minimizes paths, and respects the field gates and exclusions you already have. Free text can still hold something private, so treat an approved packet as sensitive.

Events that overlap private or excluded activity cannot lend context to another session. An instant event adds no time, and an overlapping event does not establish that you did the work. The selected day uses bounded samples, with up to twelve distinct hints per included session, subject to the packet budget. Range reviews and catalog naming keep their own narrower contracts.

Changing the selection clears remembered approvals, and a new set of disclosed fields needs a fresh decision. Standing watcher consent covers eligible fields on watchers installed later, under the saved policy. An existing Autopilot setup that never made this choice stays narrow until you change it.

## Daily brief and standup

Open **Daily brief & standup** under the Edited total in Day. Check the activity preview, generate a brief, and follow its citations back to the timeline.

Edit your draft and copy it as plain text or Markdown. Citations are local anchors into your own timeline. They are not sent to the provider as instructions, and they are verified before rendering.

Try `/demo/day/2026-03-09` without configuring a provider.

## Session titles

In **Edited → Sessions**, choose **Title my day**. Preview the unnamed sessions, request suggestions, then edit the ones you want to keep.

**Accept selected** saves the batch as one change, and **Undo** restores the previous labels. Only current, unlabeled work is offered. An AI summary is never copied into a Work Block note.

## Assignment suggestions

Open **Rules → Suggest assignments and rules** to preview a day and request suggestions from your active catalog. Check the suggested rule's sample before applying it to all history.

The catalog shown to the provider contains names only, with no durations or sessions. A name is checked against what you already have, so a suggestion cannot create a duplicate.

## New project and category names

When a large group needs a new name, choose **Reports → Organize → Suggest names**. Each accepted name opens its rule for a dry run. Accepting a name creates the item. It does not assign anything.

## Narrative reviews

Open **Reports → Narrative**, or **Narrative review** on a weekly or longer view. Preview the aggregates, generate the review and follow its citations.

Narrative reviews use the report rollup reader, so they send aggregates rather than every interval. Markdown download and copy use the same renderer, and coverage gaps stay visible in the output.

## Autopilot

**Autopilot starts off.** In **Settings → AI & MCP → Autopilot**, choose the actions and schedule, then preview the first run. Standing consent, the first preview, per-call budgets and a final revision check all apply before anything is committed.

- **Pause** stops future work.
- **Undo this Autopilot run** reverts changes that are still untouched.
- A manual edit after a run is preserved. Rollback does not overwrite it.

Try it offline at `/demo/settings`.

For scheduled scripts, provision a trigger file and call the running service:

```sh
daysplice ai autopilot token create
daysplice ai autopilot run --date yesterday --json
daysplice ai autopilot status --json
daysplice ai autopilot pause
daysplice ai autopilot resume
```

## Connecting an external agent

Run setup for your client, or use **Settings → AI & MCP → MCP** to copy the same instructions:

```sh
daysplice mcp setup claude
daysplice mcp setup codex
daysplice mcp setup agy
daysplice mcp setup opencode
```

The default scopes let an agent ask about sessions, focus and calendar totals. Granting `read:ai` adds saved reports and Autopilot run summaries. It does not let an agent trigger Autopilot.

Work Block proposals require both write scope and approval in Daysplice. See [MCP](../reference/mcp.md) for scopes, tool schemas and the threat model.

## Supported providers

Any one of these, if it is installed and already authenticated for you:

- Claude Code (`claude`)
- OpenAI Codex (`codex`)
- Antigravity (`agy`)
- OpenCode (`opencode`)

Each request runs the CLI with the shell, apps and plugins disabled, in an empty temporary directory, with a fixed prompt on stdin. Daysplice never changes your CLI's own settings. Check what it found with:

```sh
daysplice ai doctor
daysplice ai doctor --live
daysplice ai setup
```

`doctor` makes no network or model call. `--live` sends a fixed `{"ok": true}` ping with no activity data.

If a connection test passes but generation fails, the error is reported by class rather than by dumping raw CLI output. The usual causes are a missing non-interactive flag, an expired login, or a timeout.

## What leaves the machine

Only the disclosed packet for the feature you invoked, and only after a preview. App names, window titles, URLs, notes, project names and rule names are all treated as untrusted data by the provider boundary, and Daysplice rejects unexpected tool-use output even in read-only mode.

A connected MCP client, such as Claude Desktop or Cursor, may forward tool results to whatever hosted model that client uses. Grant sensitive scopes only when you accept that.
