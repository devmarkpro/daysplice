## Context

The Day card and Week inspector already show window details.
Long text and unfamiliar fields need more room than a narrow side panel offers.

## Goals / Non-Goals

Let someone inspect a capture without changing it.
Do not load watcher context in the background, turn URLs into links or add watcher fields to the rule builder.

## Decisions

Use the shared workspace dialog and group events by watcher.
Show provenance before values and make each event expandable to keep dense intervals usable on a phone.
Use the reporting timezone and retain machine-readable timestamps.
Use local component state and cancel pending work on close or a change of scope.

## Risks / Trade-offs

A reader might mistake concurrent activity for extra tracked time.
Label each event by its role and explain that related events do not add time.
Use wrapping text and a bounded page of events to avoid unmanageable output from unfamiliar schemas.
