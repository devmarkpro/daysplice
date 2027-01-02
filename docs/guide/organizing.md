# Organizing your time

Assignment is what turns a timeline into an answer. Daysplice keeps it explicit and previewable: nothing is applied to your history until you see what it matches.

## Projects and categories

**Project** answers "which effort?". **Category** answers "what kind of work?".

They are independent, and either can be empty. A meeting for one project and a meeting for another project can share a single **Meeting** category.

Categories are reusable and global. Research, Development, Code review, Meeting and Study work as defaults, and you can add your own. Archived items stop appearing in pickers but stay attached to the intervals that already use them.

## Explicit assignments, then rules

One order decides every assignment:

1. An explicit assignment you made wins, per field.
2. Otherwise the first matching enabled rule fills that field.
3. Otherwise the interval stays **Unassigned**.

Assigning a category or project to captured time saves a field override for that device and span. It does not freeze a new time entry. **Edited** includes those overrides. **Observed** keeps the original time and automatic classification only.

## Browser website attribution

When ActivityWatch's web watcher matches a confirmed-active browser on the same device, Day cards and Week blocks show the site's host as the main label, with a quiet "via <browser>" note. The sidebar switches from **Applications** to **Apps & sites**, and each site replaces the matching browser app's duration instead of adding to it.

Unmatched intervals, private or incognito tabs, non-web schemes and devices without a web watcher fall back to the browser's app name. Daysplice never infers a URL from a window title. Full URLs stay out of the page until you expand window details, and even then they appear as plain text, never as links.

## Rules

Open **Rules**. A visual builder validates inputs as you type and shows a sample match with an explanation.

Before applying, you dry-run the ruleset over a range and see counts, conflicts and before/after examples. The dry-run range limits only the preview. Applying the ruleset changes all history and future activity, so Daysplice says so first.

Evaluation happens at read time, so a rule keeps working as new activity arrives. **Undo** restores the previous revision.

## Organize

Most charts need projects and categories. When a lot of time is unassigned, open **Organize** to see how much is organized and the biggest unassigned groups by app, website and repeated title word.

Pick a project or category for a group, then choose **Review rule** to dry-run it in the rule builder. The rule builder is still the last step. Accepting a group does not assign anything by itself.

## Watcher evidence

Expand a session or interval in Day, or select a block in Week, then choose **Watcher details**. Each event shows its ID, timestamps and the fields that watcher supplied.

- **Contributing** means the event helped explain Observed time during this interval.
- **Overlapping** means it happened at the same time, not that the work took longer.
- **Unverified** means Daysplice could not establish which events contributed.

An overlapping event adds context, not time. Events without a stable ID, or without a reliable timeline match, are marked unverified. The service reads up to 26 hours, 32 buckets and 100 events per bucket, with a 64 KiB budget per bucket. A partial result means some details were unavailable or limited. Narrow the interval to inspect a busy stream.

This is the most sensitive screen in the app. Details can include page content, workspace paths and arbitrary text. Daysplice withholds marked private events, minimizes web URLs and masks common credential fields, but it cannot identify every secret in free text.

The inspection response stays local. It is never forwarded to an agent, and it is not what an AI feature sends. If you want a provider to see some of these fields, choose them deliberately in [watcher context](agent-and-ai.md#watcher-context), where the packet is a minimized projection you can preview field by field.
