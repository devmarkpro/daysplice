## Context

The strip is good at showing order and duration but poor at selecting short intervals.
Widening short marks would misrepresent the time they cover.

## Goals / Non-Goals

Make precise lookup work at phone and desktop sizes without replacing direct selection, the weekly grid or the existing editors.
Keep private evidence behind its original disclosure.

## Decisions

Use the same dialog for keyboard handling and focus restoration, positioned as a bottom sheet on phones.
Use the reporting zone for local time entry and instants for the ruler and clipping.
Resolve repeated times explicitly and reject nonexistent times.
Keep the agenda local until the person asks to reveal a selection.
Use the current report snapshot for the trip to Day and back.

## Risks / Trade-offs

Dense days can contain thousands of rows, so only format a page of the agenda at a time.
A filtered report cannot explain every blank minute, so distinguish missing matches from known idle or unknown coverage.
