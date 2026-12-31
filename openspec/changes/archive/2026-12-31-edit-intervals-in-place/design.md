## Context

Reports deliberately omit private notes and show only the part of a saved entry that falls on a local day.

## Goals / Non-Goals

Keep the report mounted while editing and preserve the existing Observed read-only boundary.
Do not add private fields to the report payload.

## Decisions

Resolve a selected report interval against a fresh local day from the same device and revision.
Use the full saved entry by ID or a matching captured span with its source anchors.
Reuse the same draft and validation controls as Day and Week.

## Risks / Trade-offs

A stale or missing interval must never fall through to an unrelated edit.
Refresh mismatched snapshots before opening the form and keep an existing draft if a later read fails.
