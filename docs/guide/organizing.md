# Organizing your time

Projects and categories turn a timeline into answers, such as how long a project took or how much of the week went to meetings.
Daysplice shows you what a rule would match before it changes any of your history.

Open **Organize** for [Autopilot](agent-and-ai.md#autopilot), **Projects & categories** and **Rules**.
You can manage the catalog without a connected device or AI provider.
Rule previews need activity from a device.

## Projects and categories

A project answers "which effort?", and a category answers "what kind of work?".
They are independent, and either can stay empty.
A meeting for one project and a meeting for another can share the same **Meeting** category.

Categories are global and reusable.
Daysplice starts with Research, Development, Code review, Meeting and Study, and you can add your own.
An archived item no longer appears when you assign work, but it stays on the intervals that already use it, and filters can still find it.

## How an assignment is decided

For each field, one order decides the assignment:

1. An assignment you made by hand wins.
2. Otherwise, the first enabled rule that matches fills the field.
3. Otherwise, the interval stays **Unassigned**.

Assigning a project or category to captured time saves an override for that device and time span.
It does not create a new time entry.
**Edited** includes your overrides, while **Observed** keeps the original time and the automatic assignment.

Expanded Day rows and the Week inspector show which rule won and which pattern matched.
Use **Reset to automatic** to remove your override.

## Saved views

Choose a project or category in Review or Reports and open **Saved views → Save current filters**.
Name the combination once, then use **Open** to apply it to another range without changing the dates or the Observed or Edited basis.
You can always reach **Saved views** in Organize.

Choose **Create up to three automatic views** to look for recurring combinations when you open the list.
Daysplice checks the last seven completed days of Edited time on this device, including assignments made by Autopilot.
It never switches filters for you or sends this request to an AI provider.
Pin or rename an automatic view to keep it, even if the combination stops recurring.
Dismiss one to keep it out of future suggestions.

Names, filters, pins and dismissals live in this browser for this device, separate from Demo.
Clearing site data removes them.
A saved view can still find an archived item, but a removed item makes the view unavailable.

## Rules

Open **Rules** to build a rule.
The builder checks each condition as you type and lets you test it on a sample right away.

Before you apply anything, run a dry run over a day, a week or a custom range.
It shows counts, conflicts and before and after examples, without showing private window titles.
The dry-run range only limits the preview.
**Apply ruleset to all history** changes all past and future activity, and Daysplice tells you so before you confirm.

Rules run whenever Daysplice reads your activity, so a rule keeps working as new activity arrives.
**Undo** restores the previous set of rules and keeps your manual overrides.

To preview rules on another date without leaving the day you are reviewing, change the preview date inside **Rules**.

## Organize unassigned work

Most charts need projects and categories.
When a lot of time is unassigned, open **Reports → Organize** to see how much is organized and the largest unassigned groups by app, website and repeated title word.

Pick a project or category for a group, then choose **Review rule** to dry-run it in the rule builder.
Nothing is assigned until you apply the rule there.

## Websites in the browser

When ActivityWatch's web watcher matches the active browser on the same device, Day and Week show the site instead of the browser, with a quiet "via <browser>" note.
The summary then lists **Apps & sites**, and each site's time replaces the browser's time instead of adding to it.

Private or incognito tabs, non-web pages such as `about:` and `file:`, and devices without a web watcher fall back to the browser name.
Daysplice never guesses a URL from a window title.
URLs lose their query, fragment and any credentials, stay hidden until you expand the window details, and appear as plain text, never as links.

## Watcher details

Expand a session or interval in Day, or select a block in Week, then choose **Watcher details**.
Expand an event to see its ID, its timestamps and the fields that watcher recorded.
Try it with the notebook example at `/demo/day/2026-03-09`.

- **Contributing** means the event helped explain the Observed time in this interval.
- **Overlapping** means it happened at the same time, not that the work took longer.
- **Unverified** means Daysplice could not tell which events contributed.

An overlapping event adds context, not time.
Daysplice reads up to 26 hours, 32 watcher buckets and 100 events per bucket for one request.
A partial result means some details were limited or unavailable, so narrow the interval to inspect a busy stream.

Treat watcher details as sensitive.
They can include page content, workspace paths and any text a watcher recorded.
Daysplice withholds events marked private, shortens web URLs and masks common credential fields, but it can't recognize every secret in free text.

What you inspect here stays in the app and is never sent to an agent.
To let an AI provider see some of these fields, choose them in [watcher context](agent-and-ai.md#watcher-context).
