# Bring-your-own local AI CLIs

Daysplice integrates with your own already-authenticated local AI coding CLI (**Claude Code**, **OpenAI Codex**, **Antigravity**, or **OpenCode**) behind a hardened server-side subprocess boundary (`src/server/ai/process.ts`). Daysplice stores **zero API keys**, bundles **zero models**, runs **zero Daysplice cloud**, and keeps the standalone zero-Node SEA executable (`dist/sea/daysplice`) intact.

## Ask an external agent

Open **Settings → AI & MCP → MCP** to copy the setup for Claude Code, Codex, Antigravity or OpenCode. The default scopes let your agent ask about sessions, focus and calendar totals. To include saved Briefs, Narratives and Autopilot run counts, grant [read:ai](mcp.md#calendar-session-and-ai-tools). This does not let an agent trigger Autopilot.

## Autopilot

Autopilot starts off. To try it, enable your CLI in **Settings → AI & MCP → Providers**, then open **Autopilot**.
Choose **Set up Autopilot** for on-demand organization or **Full Autopilot preset** for all five actions, cleaned window titles, minimized URL paths, on-open runs and a nightly schedule. Private notes require a separate choice.

Review the provider, device, schedule, fields and daily limits before enabling it. Your local CLI may forward the activity to a hosted model.
**Preview first run** calls that CLI. Check the proposed changes before you apply them. The ordinary **Data → Preview data** stays local.
Changing the disclosure policy blocks further runs until you confirm the new settings. Switching providers requires matching approval.

| Action | Limit |
| --- | --- |
| Label sessions | Up to 60 unlabeled sessions that ended at least 20 minutes ago. Keep notes and manual entries intact. |
| Assign time | Up to 60 unassigned intervals. Respect explicit clears and existing assignments. |
| Add rules | Up to two lowest-priority rules. Check literal evidence across three sessions and two days, then preview 30 days locally. |
| Write a Daily Brief or Weekly Review | Generate after edits, with checked citations. Weekly reviews run on the last day of the reporting week or by request. |

Autopilot excludes private browsing, password managers and excluded activity from session details. It omits Work Block labels from later prompts.
The model cannot create entries, hide or move time, change settings or edit ActivityWatch.
Creating catalog items requires separate permission for each kind of item.

### Hands-off naming

For a completed day, Daysplice can request a separate group-only naming packet covering up to seven local dates.
It uses the same provider, the narrower of the naming and Autopilot field choices and the same daily call and byte limits.
The provider sees group labels and permitted examples, never interval membership or durations in this request.
Today’s periodic runs do not create catalog items.

A group needs at least three work periods separated by 20 minutes across at least two dates.
Only the selected day's completed, unassigned intervals can change.
Existing assignments take priority and the combined batch stays within 60 intervals.
At most one project and one category can be created per run.
An archived name stays archived.
If an unattended creation would cover more than 60% of the candidate intervals, the whole batch waits for review.
Choose **Preview again** to inspect it.
A reviewed group contributes to the concentration check only for the same device, field, target and matching intervals.
Reverting the batch invalidates that signal.
The service checks for changed evidence before committing the names and assignments together.
See `fixtures/contracts/hands-off.v1.json`.

Use **Pause** in the header or `daysplice ai autopilot pause` to stop future work. **Turn off** removes the standing approval. Both keep earlier edits and reports.
To disable all triggers in the local configuration, set `ai.autopilot.enabled` to `false` in owner-only `config.json`.
For example, if you rename one of seven generated blocks, **Undo this Autopilot run** keeps that block and reverts the other six. Use **Revert** for an individual change. Timeline Undo can restore the rollback.

The service checks yesterday about 45 seconds after opening the UI, or nightly in the reporting timezone, if you choose those triggers. Periodic runs check today every 30, 60 or 120 minutes.
The default allowance is eight calls and 512 KiB per local day. The maximum is 24 calls and 2 MiB. The service limits manual runs to 20 and automatic attempts to two per device and date.
Unusual assignment concentrations or too many rejected actions pause Autopilot. Check **Needs you** before resuming.

On macOS, you can start the service at login. Save this as `~/Library/LaunchAgents/local.daysplice.plist`, change the executable path and set `PATH` to include your CLI directory. Load it with `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.daysplice.plist`.

```xml
<plist version="1.0"><dict>
  <key>Label</key><string>local.daysplice</string>
  <key>ProgramArguments</key><array><string>/usr/local/bin/daysplice</string><string>serve</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/>
</dict></plist>
```

The UI uses `/api/v1/ai/autopilot/{settings,runs,pause,resume,status}` and `/runs/:id/rollback` under the same prefix. Rollback requires a preview hash.
The [CLI trigger file](cli.md#daysplice-ai-autopilot) can only request a run, check status, pause or resume. It cannot retrieve activity or confirm a preview. MCP tokens cannot use these routes.

## Watcher context

Daily Brief, session titles, assignment suggestions and new Autopilot setups include eligible watcher context by default.
Open **Data → Choose watcher fields → Discover fields** to see field names for the selected day.
The scan stays local and works with newly installed watchers.
Disable a source, turn off individual fields or share a filename, parent folder, web domain or short excerpt.
Use **This feature only** for exceptions to global settings.
The main switch turns off watcher context for all features.

The provider can see text from pages, editors and other watchers when you approve a packet.
Treat free text as sensitive even after automatic filtering.
The projection removes common credentials and identities, shortens text, minimizes paths and respects existing field gates and exclusions.
Events that overlap private or excluded activity cannot provide context for another session.
Instant events add no time, and overlapping events do not establish that you performed the work.
The selected day uses bounded samples, with up to twelve distinct hints per included session, subject to the packet budget.
Range reviews and catalog naming retain their existing contracts.

**View packet JSON** shows the actual provider packet, not the raw inspection response.
Changing the selection clears remembered approvals and a new set of disclosed fields requires a fresh interactive decision.
Standing watcher consent covers eligible fields on future watchers, subject to the saved policy.
Existing Autopilot settings without that choice stay narrow until you change them.

## Preview a day

Open **Settings → AI & MCP → Data** and choose a feature.
Select a date and choose **Preview data** to inspect the packet locally.
Preview uses the current device and basis, independently of project and category filters.
If you open Settings directly, Daysplice discovers the default device when you request the preview.
The CLI receives nothing during a preview.
When you use a CLI, its configured model may run on a hosted service.
See the synthetic [desktop preview](../images/ai-preview.webp) and [phone preview](../images/ai-preview-mobile.webp).

By default, the packet includes durations, times, projects, categories, app names, registrable site domains and block or entry labels.
For example, `docs.team.example.co.uk` becomes `example.co.uk`.
Window titles, URL paths, private notes and matched rule patterns start off.
You can change the defaults or edit one feature, and private notes always require a choice for that feature.
Rule patterns apply to assignments and rules and require the corresponding field.
Daysplice removes email addresses and common credential formats from titles and limits each title to 120 characters.
It also skips words with 32 consecutive printable ASCII characters to cover custom MCP tokens, so some long identifiers disappear too.
It removes URL queries and fragments and uses `Device A` in place of the hostname.

Use **Add exclusion** for an app, a domain including its subdomains, a project or a category.
Names match without regard to case.
**Omit** includes only a combined duration, while **Private** counts the time under **Private activity**.
Omit takes precedence if several rules match.
Password managers and detected private browsing start excluded.
Private browsing can also count as an unnamed duration.

The preview lists the fields actually present, the compressed session count, the exact UTF-8 size and an estimate of one token per four bytes.
If the packet exceeds 32 KiB by default, Daysplice drops titles, URLs and matched patterns first.
It then combines small sessions into a total, limits the tools per session and, if necessary, combines more sessions until the packet fits.
**View packet JSON** shows the exact serialized packet and its SHA-256 hash.

You can remember an approval for one provider and feature.
Saving data settings starts a new revision and clears remembered approvals.
The **History** tab shows up to 100 recent runs on this device.
**Forget AI history** clears all run records, including older ones, without changing your timeline or preferences.
Previews and connection tests do not create activity runs.

### Local API

The UI session can read and replace `/api/v1/ai/policy`, preview a day or up to 336 hours at `POST /api/v1/ai/packets/preview`, and read or clear `/api/v1/ai/runs`.
`POST /api/v1/ai/packets/verify` rebuilds the packet for a one-time preview receipt and updates the remembered choice.
The receipt expires after ten minutes and belongs to one UI session, provider, model and policy revision.
Refresh a changed or expired preview before using it again.
The v1 examples are `ai-policy.v1.json`, `ai-packet-preview.v1.json` and `ai-runs.v1.json` under `fixtures/contracts/`.

## Narrative reviews

Open **Reports → Narrative** or expand **Narrative review** in Week, Month, Quarter, Year or Custom.
Choose **Preview period** to check the aggregates, then **Generate review**.
For a period that includes today, generation uses the activity available when you opened the preview. Later activity appears in the next preview. Changes to the reviewed totals, provider, model or data settings still require a fresh preview.
Follow a citation to the day, week or category behind a sentence.
**Copy Markdown** and **Download .md** use the same text and labels.
See [the desktop report](../images/narrative-review.webp) and [a year on a phone](../images/narrative-review-mobile.webp).

Reviews use the current basis and filters. Daysplice compares the previous period of equal calendar length when both periods have confirmed coverage.
Missing coverage stays visible, including gaps in website evidence. Focus requires confirmed evidence and a range within both 336 elapsed hours and the configured upstream limit.
Reviews use daily totals for up to 14 calendar days, even across a fall-back clock change. Longer ranges use weekly totals. Titles, notes, URLs and entry or block labels stay out of narrative packets.

The UI reads saved results at `POST /api/v1/ai/narrative` and sends approved requests to `POST /api/v1/ai/narrative/generate`.
Regeneration replaces the saved review for that device, range and basis. Clearing history and Timeline Undo keep saved reviews.
See `fixtures/contracts/ai-narrative.v1.json` for the input period and model output.

## Assignment suggestions

In **Rules**, open **Suggest assignments and rules**, choose **Preview assignments**, then **Get suggestions**.
The packet includes active catalog choices and examples from the selected day. It uses short handles instead of stored IDs.
Projects and categories follow the Data tab. A proposed rule can use a title or URL only if that value appeared in the preview.

Select the assignments you want and choose **Apply selected**. This fills only unassigned fields, including on pinned work, and keeps explicit clears.
Use **Undo** once for the whole selection.

Daysplice runs a proposed rule locally over up to 14 days ending on the selected date.
It shows rules with at least two matches. Compare the sample changes and preserved manual conflicts, then edit the rule or confirm it for all history.
Applying a rule creates one revision. Undo restores the earlier ruleset.
See the synthetic example on [desktop](../images/suggested-rules.webp) and [phone](../images/suggested-rules-mobile.webp).

The UI uses `POST /api/v1/ai/assignments`, `/generate` and `/review` under that path. See `fixtures/contracts/ai-assignments.v1.json`.

## Local notification delivery

Alert choices, activation time and a bounded list of delivered run IDs use browser storage, separately for Live and Demo.
Only completed changes and exceptions can trigger alerts.
Desktop delivery uses the browser's notification permission and a shared lock across tabs.
A digest uses one local calendar date even when the clock repeats.
See `fixtures/contracts/notifications.v1.json` for the policy and delivery cursor.

### Optional Web Push

`POST /api/v1/ai/push` accepts `key`, `enroll`, `status` and `remove` actions.
Only `key` returns the public application key.
The browser keeps a random ID for status and removal, not the signing key or a list of subscriptions.
Enrollment copies the current alert choices to [local storage on the service](configuration.md#data-directory) and starts with new runs.
See `fixtures/contracts/web-push.v1.json`.

Once a minute the service checks the latest 30 runs with the same selection, quiet hours and digest rules as desktop alerts.
It sends only an encrypted run ID and gives the push service up to one hour to deliver it.
Offline sends, timeouts, rate limits and server errors get up to three retries after one, two and four minutes.
Retries reuse a random topic, and the worker uses one notification tag per run.
Permanent failures, including HTTP 404 and 410, remove the subscription.
Delivery is best effort, not a receipt that a person saw the alert.

## Learning from corrections

`POST /api/v1/ai/catalog/corrections` checks the last seven local dates against recorded direct field edits in the most recent 200 revisions.
It requires two separate dates with the same exact app, site and field on one device.
Older revisions without a direct choice marker, suggestions, automatic assignments and other fields carried through an edit do not count.
A conflicting choice or an explicit clear blocks a suggestion.
Private and excluded spans stay out of the check, which runs locally without a provider call.

Up to 20 selected matches belong to the standing agreement.
New matches start no earlier than the next local date and fill only eligible unassigned time.
The separate confirmation for this week covers up to 60 intervals from Monday and uses the normal rollback history.
See `fixtures/contracts/corrections.v1.json`.

## First week

The first week uses the same group-only naming packet as Organize.
Daysplice keeps the matching intervals local, skips ambiguous fields, manual overrides and Work Blocks, and requires two matching intervals for a new name.
A batch covers up to 60 intervals ending at least 20 minutes ago and creates no rules.
The UI sends the selected names to `POST /api/v1/ai/catalog/starter` for a local preview, then confirms its hash.
Changes to the approved packet, policy, provider, model, matched intervals or revision invalidate the proposal.
No trigger token or MCP scope grants access.

## New project and category names

Assignment suggestions choose from projects and categories you already have.
When a large unassigned group needs a new one, open **Reports → Organize** and choose **Suggest names**.
Check the preview, then choose **Send and get names**.
With a remembered approval, the request goes as soon as the preview is ready.

The packet has up to eight of the groups Organize lists, with the fields each one is missing and the active catalog names to avoid.
It has no durations, times or sessions, because the order already shows size.
A group goes out only when its label is allowed: app names for an app, site domains for a website and cleaned window titles for a title word.
A website goes out as its registrable domain, and each domain goes out once.
Title word groups also carry up to three cleaned sample titles.
When Data settings keep window titles on this device, the panel says title word groups weren't sent.

Each name appears on the group it names, with a short reason.
**Create and review rule** creates the project or category with a distinct color as one revision, then opens the rule builder with the group's rule and the new item.
Nothing is assigned until you apply that rule after its dry run.
**Dismiss** hides the name for that device and range, even after you change filters or data settings.
Daysplice drops a name that matches an existing project or category, archived ones included, and retries once when the answer names a group it didn't send, repeats a field, reuses a catalog name or adds figures.

The UI uses `POST /api/v1/ai/catalog`, `/generate` and `/review` under that path. See `fixtures/contracts/ai-catalog.v1.json`.
Suggestions live in `ai_suggestions` with the `catalog` kind, so they need no migration.

## Session titles

Choose **Day → Edited → Sessions → Title my day**. Select **Preview sessions** to see what your CLI would receive and **Suggest titles** to run it.
The preview skips manual entries, labeled blocks, private activity and work you already dismissed or have waiting for review.
You can leave window titles off. The model can use apps, sites and your assignments to suggest a name.

Accept, edit or dismiss a title beside its session. To keep several, check them in the list and choose **Accept selected**.
Daysplice skips sessions that changed. A new block inherits its project and category. An existing block keeps its note and assignments.
Use **Undo** once to revert the batch. Revision history shows which provider suggested it.
See the example on [desktop](../images/ai-titles.webp) and [phone](../images/ai-titles-mobile.webp).

The UI posts to `/api/v1/ai/titles`, `/api/v1/ai/titles/generate` and `/api/v1/ai/titles/review`.
Migration 008 stores suggestions separately from agent proposals. Summaries stay in private artifact storage, outside Work Block notes, exports and MCP.
See `fixtures/contracts/ai-titles.v1.json` for the preview receipt, structured output, review and result.

## Daily brief and standup

In Day, choose **Edited** and open **Daily brief & standup** under the Edited total.
On a phone, tap the active time to jump to the summary.
Try [the desktop example](../images/daily-brief.webp) or [the phone example](../images/daily-brief-mobile.webp) at `/demo/day/2026-03-09`.

1. Enable a provider in **Settings → AI & MCP → Providers**. Demo uses invented activity and needs no CLI.
2. Choose **Preview data**. Check the data and the provider, then choose **Generate brief**.
   Remembering approval lets you generate directly with that provider next time. You can still preview first.
3. Follow a citation to check the session without opening window titles or notes.
4. Edit the standup and copy it as Markdown or plain text. Copy your changes before leaving the day or generating another brief.

The brief covers the whole Edited day for the selected device. Filters only change your view.
Daysplice calculates the numbers and flags short category switches with the default Reports focus settings.
The model writes the text and cites the supporting sessions. If a number or citation fails validation, Daysplice asks for one correction.
The Blockers field starts empty unless you share a note that explicitly names a blocker, for example `Blocker: waiting for design feedback`.

**Writing preferences** saves the language, length and optional style instructions in this browser.
Daysplice sends those instructions alongside the activity packet. Use **Cancel** to stop a run.
If the activity or data settings change, the saved brief shows **Out of date** until you regenerate it.

The UI reads a saved brief at `POST /api/v1/ai/brief` and generates one at `POST /api/v1/ai/brief/generate`.
SQLite stores validated briefs separately from the run history. Clearing history keeps the briefs.
Briefs stay out of CSV, rollups and MCP. See `ai-brief.v1.json` and `ai-artifact.v1.json` in `fixtures/contracts/`.

## Supported local CLI providers

Every provider adapter verifies its required non-interactive flags via `--help` before executing and fails cleanly with `unsupported-version` if a CLI update removes or renames a flag:

| Provider ID | CLI binary | Verified non-interactive invocation | Structured output & tool-use guard |
| --- | --- | --- | --- |
| `claude` | `claude` | `-p --output-format json --json-schema <schema> --tools "" --strict-mcp-config --disable-slash-commands --no-session-persistence --permission-prompts none` (`--model`, `--effort`) | Prompt via stdin; validates `structured_output` / `result` with Zod; rejects non-empty `permission_denials` or server web tools as `policy-violation`. |
| `codex` | `codex` | `exec - --output-schema <schemaFile> -o <outFile> --json -s read-only --ephemeral --skip-git-repo-check --web-search disabled --no-read-memories --no-subagents --disable shell_tool --disable unified_exec --disable apps --disable plugins -C <emptyCwd>` (`-m`, `--effort`) | Prompt via stdin; rejects tool calls in the JSONL stream as `policy-violation` and validates final JSON with Zod. |
| `agy` | `agy` | `--input-format stream-json --output-format stream-json --json-schema <schemaFile> --disable-slash-commands --mode plan --sandbox --no-server --print-timeout <Ns>` (`--model`, `--effort`) | Prompt via stdin as one NDJSON `{"event":"user","message":{"role":"user","content":"..."}}` frame (zero prompt in `argv`); rejects unexpected tool step types as `policy-violation`; validates `structured_output` / `response` with Zod. |
| `opencode` | `opencode` | `run --format json --archived --standalone` (`-m <provider/model>`) | Prompt + schema instructions via stdin; streams NDJSON events rejecting `tool_use` / `tool` parts as `policy-violation`; strict post-parse JSON extraction and Zod validation. |

> **Demo mode (`/demo`):** Uses a labeled local **Demo provider** (`transport: "demo"`) with zero `/api/*` or external requests.

## Subprocess isolation invariants

All AI subprocess spawning is isolated inside `src/server/ai/process.ts` (enforced by ESLint across `src/server/`):

- **`shell: false` always**, refusing Windows `.cmd`, `.bat`, `.ps1`, `.vbs`, and `.js` shell shims with guidance to configure the native `.exe` path in owner-only `config.json`.
- **Isolated empty `0700` temp `cwd`** (and separate `0700` temp I/O directory for schema/output helper files), both removed unconditionally on process exit.
- **Process-group teardown** (`detached: true` on POSIX): timeouts (default `120s`, configurable `5s`–`300s`) and `AbortSignal` cancellations signal `-pid` (`SIGTERM`, escalating to `SIGKILL` after `3s`).
- **Stdin-only payload delivery:** prompt and data never appear in `argv`.
- **Strict environment allowlist:** forwards only base locale/path/proxy variables plus the selected provider's auth variables, always stripping `DAYSPLICE_*` (including `DAYSPLICE_MCP_TOKEN`, `DAYSPLICE_AW_API_KEY`, `DAYSPLICE_UI_BOOTSTRAP_SECRET`), `AW_*`, and `ACTIVITYWATCH_*`.
- **Bounded outputs & redacted stderr:** `1 MiB` stdout cap (`output-too-large`) and a `64 KiB` stderr ring buffer used strictly for internal error classification and never logged verbatim or returned to browsers.
- **Serialized priority queue (`src/server/ai/queue.ts`):** `1` active run, up to `3` queued runs, running `"interactive"` requests ahead of `"background"` requests and cancelling cleanly on service stop/restart.

## Owner-only `config.json` `ai` block

Master AI features are **OFF by default** (`ai.enabled: false`). Browser requests (`PATCH /api/v1/ai/providers`, `POST /api/v1/ai/providers/:id/test`) require an authenticated UI session, CSRF token, and same-origin loopback `Origin` header, reject MCP Bearer tokens with `403`, and strictly reject `executablePath` or non-allowlisted models with `400`.

Custom executable paths and extra allowlisted model IDs can **only** be declared in owner-only (`chmod 600`) `<dataDir>/config.json`:

```json
{
  "ai": {
    "enabled": false,
    "activeProvider": "claude",
    "timeoutMs": 120000,
    "providers": {
      "claude": {
        "executablePath": "/Users/you/.local/bin/claude",
        "model": "sonnet",
        "effort": "medium",
        "allowedModels": ["claude-sonnet-4-5"]
      },
      "opencode": {
        "allowedModels": ["anthropic/claude-sonnet-4-5"]
      }
    }
  }
}
```

## CLI diagnostics and setup

If Codex reports that your account does not support the default model, check `codex debug models`.
In **Settings → AI & MCP → Providers**, select a model listed for your account, such as `gpt-6.2-astra`, and choose **Test connection**.
Save the choice once the test succeeds.
Daysplice never switches models automatically after a failed test.

```sh
# Static capability check (paths, versions, required non-interactive flags; zero network/model calls)
daysplice ai doctor
daysplice ai doctor --json

# Live connectivity check using a fixed synthetic {"ok": true} ping (zero activity data)
daysplice ai doctor --provider claude --live

# Detect installed local CLIs and persist active provider to 0600 config.json
daysplice ai setup
daysplice ai setup --provider claude --enable --yes --json
```

## Error classes

**Test connection** and `ai doctor --live` only ask the CLI to return `{"ok": true}`.
A CLI can pass that check and still return a brief that cites the wrong session or includes a duration Daysplice can't verify.

For a brief, session titles, assignment suggestions or a narrative review, Daysplice retries invalid output once if the preview is still valid.
It sends the same approved data with a hint about what to correct, without sending back the rejected answer.
If the second answer also fails, check the reason in the message and try another model in **Settings → AI & MCP → Providers**.

| Error code | Meaning |
| --- | --- |
| `not-installed` | Binary not found on `PATH` or configured `executablePath` is missing/not executable. |
| `not-authenticated` | CLI rejected credentials or requires interactive sign-in. |
| `unsupported-version` | CLI `--help` is missing required non-interactive flags or resolved to a Windows shell shim. |
| `rate-limited` | Provider reported rate/quota limits or the local run queue is full. |
| `timeout` | Subprocess exceeded configured `timeoutMs` and its process group was terminated. |
| `cancelled` | Run was aborted by user cancellation or service shutdown. |
| `output-too-large` | Subprocess exceeded the `1 MiB` stdout cap. |
| `invalid-output` | The CLI returned unreadable JSON, invalid fields or content that failed the feature's checks. |
| `policy-violation` | Provider attempted an unexpected tool invocation during a read-only structured run; output discarded. |
| `provider-error` | The CLI failed. If Codex rejects the selected model, choose one your account supports. |
