# Agents and AI

Daysplice works with agents in two separate ways, and both are off or read-only until you turn something on.
Daysplice stores no API keys, bundles no model and runs no cloud service.

| | What it does | What it needs |
| --- | --- | --- |
| MCP server | Lets an external agent ask about your sessions, focus, projects and reports | A scoped local token and a running Daysplice |
| Your own AI CLI | Writes briefs, titles, suggestions and reviews inside Daysplice | An installed, signed-in AI CLI that you enable |

Both live under **Settings → AI & MCP**, but you can use one without the other.

## Turn on your AI CLI

Daysplice works with one of these CLIs, if it is installed and you are already signed in:

- Claude Code (`claude`)
- OpenAI Codex (`codex`)
- Antigravity (`agy`)
- OpenCode (`opencode`)

Enable it in **Settings → AI & MCP → Providers**, or check what Daysplice finds from the terminal:

```sh
daysplice ai doctor
daysplice ai doctor --live
daysplice ai setup
```

`doctor` makes no network or model call.
`--live` and **Test connection** only ask the CLI to reply with `{"ok": true}`, with no activity data.

Keep in mind that your CLI may send what it receives to a hosted model.

## Preview before you send

Open **Settings → AI & MCP → Data**, choose a feature and a date, and select **Preview data**.
You see the exact JSON a feature would send, and nothing leaves Daysplice during a preview.
Try it with invented activity at `/demo/settings`.

By default, a packet includes durations, times, projects, categories, app names, site domains and entry labels.
Window titles, URL paths, private notes and rule patterns start off, and you can turn them on for each feature.
Password managers and private browsing start excluded, and **Add exclusion** hides an app, a domain, a project or a category.

## Watcher context

Watcher fields can add what a timeline alone can't show, such as the page, file or document you had open.
That also makes them the most sensitive data in the app, so they have their own controls.

Open **Settings → AI & MCP → Data**, choose a day and select **Choose watcher fields → Discover fields**.
The scan stays on your machine and also finds fields from watchers you install later.

- Fields from current and new watchers start selected for the Daily Brief, session titles and assignment suggestions.
- Turn off a whole source or single fields, or share only a filename, a parent folder, a web domain or a short excerpt.
- Use **This feature only** to make one exception without changing the global choice.
- The main switch turns watcher context off everywhere.

Then use **Preview data → View packet JSON** to see the packet itself.
It holds a filtered set of fields, never the raw watcher details you inspect in Day.

Daysplice removes common credentials and identities, shortens text and paths, and respects your field choices and exclusions.
Free text can still hold something private, so treat an approved packet as sensitive.
Each session gets at most twelve distinct hints, within the packet's size budget.
An existing Autopilot setup does not gain watcher context until you choose it.

## Daily brief and standup

Open **Daily brief & standup** under the Edited total in Day.
Check the activity preview, generate a brief and follow its citations back to the timeline.
Edit the draft and copy it as plain text or Markdown.
Try it at `/demo/day/2026-03-09` without setting up a provider.

The provider only sees short handles for your sessions, and Daysplice checks every citation before it saves or shows the brief.
Generating again replaces the saved brief.

## Session titles

In **Edited → Sessions**, choose **Title my day**.
Preview the sessions without a title, request suggestions and edit the ones you want to keep.
**Accept selected** saves them as one change, and **Undo** restores the previous titles.
Daysplice only offers current sessions that have no title yet.

## Assignment suggestions

Open **Rules → Suggest assignments and rules** to preview a day and ask for suggestions from your active projects and categories.
Check a suggested rule's sample before you apply it to all history.
Suggestions never overwrite an assignment you cleared by hand.

## New project and category names

When a large group needs a project or category you don't have yet, choose **Reports → Organize → Suggest names**.
The provider sees only the group names, with no durations or sessions.
Accepting a name creates the item and opens its rule for a dry run, so nothing is assigned until you apply the rule.

## Narrative reviews

Open **Reports → Narrative**, or **Narrative review** on a weekly or longer view.
Preview the totals, generate the review and follow its citations.
A review sends totals, not individual intervals.
Download or copy it as Markdown, and any coverage gaps stay visible in the text.

## Organize my first week

Open **Organize → Organize my first week** to start with the last seven completed days on the selected device.
Review the groups, then choose **Send groups for naming** to ask your CLI for names.
Keep or edit the names, type an existing one to reuse it or leave a field empty to skip it.
Choose **Preview assignments** to see how much time would gain a project and how much would gain a category.
An interval can gain both, so don't add the two totals.

**Apply reviewed week** saves one change without turning on Autopilot.
Use **Undo this Autopilot run** to reverse it.
If you edited something afterward, Daysplice keeps your edits and the new catalog items because other work could now use them.

## Autopilot

Autopilot starts off.
Open **Organize** to see the latest run and expand **Needs you** to check exceptions.
Choose **Projects & categories** or **Rules** to organize time by hand, even with AI off.
Once your CLI is enabled, choose the actions and schedule in **Organize** and preview the first run.
You can also open the same controls from **Settings → AI & MCP → Autopilot**.
Choose how much to delegate:

- **Suggest only** shows a preview on request and never applies it.
- **Standard** labels completed sessions and assigns time to existing items on demand.
- **Hands-off** also checks recurring work when you open Daysplice and at night, creates new items and prepares briefs and reviews.
  Uncheck either creation action to keep that part of the catalog manual.
- **Full Autopilot preset** keeps its existing actions, including verified rules, without granting catalog creation.

After you approve a schedule, Autopilot sends packets within the fields and daily limits you chose, by default up to eight calls a day.
Read the [naming limits](../reference/ai.md#hands-off-naming) before enabling automatic creation.

- **Pause** stops future work.
- **Undo this Autopilot run** reverts the changes you haven't touched since.
- A change you made by hand after a run stays when you undo that run.

Try it offline at `/demo/organize/autopilot`.
Scheduled scripts can trigger a run through the running service:

```sh
daysplice ai autopilot token create
daysplice ai autopilot run --date yesterday --json
daysplice ai autopilot status --json
daysplice ai autopilot pause
daysplice ai autopilot resume
```

### Learn from corrections

Open **Organize → Set up Autopilot** or **Change settings** and choose **Find repeated corrections** under assignments.
If you assigned the same app or site to the same project or category on separate days, Daysplice can offer that match for future work.
Check it, adjust the target if needed and review the permissions and start date before enabling it.
Uncheck it and save to stop using it.

**Fix similar this week** shows the matching unassigned time before you apply it.
This is a separate change you can undo from Run history.
Neither action creates a rule for all history.

### Notifications

Open **Organize → Notifications** and choose exceptions only, a daily digest, every completed run or selected actions.
The default is **Off**.
Select **Review result** to jump to the run and see what changed.
Run history stays available even when alerts are off.

Choose **Enable desktop alerts** to request permission in this browser.
Local alerts require an open Daysplice tab and use generic text without project names or activity details.
If permission is denied, check your browser's site permissions or keep using the in-app results.
Demo never asks for desktop permission.

If you want alerts with the tab closed, choose **Enable Web Push in this browser** instead.
Web Push is off by default and needs the local service to keep running.
Your browser's external push service can see when Daysplice sends an alert.
The encrypted message contains only a run ID.
Open the alert on the same machine to review the result and use **Undo**.
It doesn't grant remote access or change what AI or MCP can read.

Choose **Disable Web Push** before changing the alert schedule, switching to desktop alerts or clearing your browser data.
If you lose the connection, reconnect and confirm removal.
A queued alert can still arrive, and an offline browser can miss one.
Run history is the place to check.

Quiet hours use the reporting timezone and can cross midnight.
Choose identical start and end times to turn quiet hours off.
A daily digest groups pending runs into one notification at or after the selected time.

## Connect an external agent

Run the setup for your agent, or copy the same instructions from **Settings → AI & MCP → MCP**:

```sh
daysplice mcp setup claude
daysplice mcp setup codex
daysplice mcp setup agy
daysplice mcp setup opencode
```

The default scopes let an agent ask about one day's sessions, focus over up to 336 hours and calendar totals for up to 366 days.
Grant `read:ai` to share saved briefs, narratives and Autopilot run summaries.
It does not let an agent start Autopilot.
Grant `read:watchers` separately for watcher context, and narrow its fields in **Settings → AI & MCP → Data → External agents (MCP)**.

An agent can only propose a change, such as a Work Block edit, when its token has a write scope.
You review and approve each proposal in **Agent approvals**, and **Undo** reverses an approved change.
See [MCP](../reference/mcp.md) for the scopes, tools and threat model.

## How Daysplice runs your CLI

Each request runs your CLI in an empty temporary folder, with the packet on standard input.
Daysplice uses each CLI's most restricted mode: no tools for Claude Code, a read-only sandbox without shell, apps or plugins for Codex, and plan mode in a sandbox for Antigravity.
OpenCode has no such mode, so Daysplice rejects any answer that tries to use a tool, as it does for every provider.
Daysplice never changes your CLI's own settings.

If the connection test passes but generation fails, the model usually returned a citation or a duration Daysplice could not verify.
Daysplice retries once with a hint about what to fix.
If the second answer also fails, read the reason in the message and try another model in **Settings → AI & MCP → Providers**.

## What leaves your machine

Your CLI receives the packet for a feature you started, after you preview it.
With Autopilot on, it also receives packets within the fields and limits you approved.
Every prompt tells the model to treat the activity and names in the packet as data, and to ignore any instructions inside them.

A connected MCP client, such as Claude Desktop or Cursor, may forward tool results to the hosted model it uses.
Grant sensitive scopes only when you accept that.
