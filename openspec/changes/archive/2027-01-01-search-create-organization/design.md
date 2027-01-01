## Context

An interval assignment takes effect immediately, whereas a session, entry, Work Block or rule has a separate commit step.
A filter changes only what a person sees.

## Goals / Non-Goals

Keep those differences while sharing search, keyboard handling and creation.
Keep archived items available for history and keep the catalog as the place to rename, archive and recolor them.

## Decisions

Use an editable combobox with an explicit create option instead of free text that saves on blur.
Keep focus on the input and position the results above or below it, including inside a dialog or a sticky batch bar.
Use a deterministic name-based palette choice instead of random colors so the preview agrees with the saved item.
Store the chosen color once, so renaming never changes it.

## Risks / Trade-offs

Creating a catalog item and assigning it are separate undoable changes.
Use the returned identifier and revision, never guess an ID from the name, and keep the item if the person cancels the draft.
A stale write must not bypass an editor's conflict checks.
Keep the failed name available for retry and avoid repeating a successful create after a failed refresh.
