## Context

A quiet demo day hides the cost of scrolling to a summary after thousands of captures.

## Goals / Non-Goals

Keep the working day and its active basis in the first screen.
Keep the fixed showcase independent of the working palette and avoid changing how sessions are formed or edited.

## Decisions

Use the existing timeline totals so the shortcut and breakdown agree down to the displayed unit.
Keep primary destinations directly available and make the remaining choices explicit, including when the user moves between narrow and wide layouts.
Use a shared CSS Module for button groups so the native buttons, tab semantics and existing keyboard behavior survive the change.
Use a development-only gallery instead of changing the approved showcase.

## Risks / Trade-offs

A bottom bar can cover focused controls, so reserve space for the bar and safe area and exercise the last item with a keyboard.
Keep active filters visible when hiding optional controls.
