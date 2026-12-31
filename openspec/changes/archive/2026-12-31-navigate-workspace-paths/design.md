## Context

Opening a different date or view should create a visit, but every filter adjustment should not.

## Goals / Non-Goals

Make Day, Week and Reports addressable without storing drafts or personal activity in history.
Keep API queries and `/design` unchanged.

## Decisions

Use the browser History API and a single path parser and serializer.
Keep the device and optional filters in the query so identifiers containing periods do not look like asset paths.
Replace old bookmarks on first load and restore history without remounting the demo client.

## Risks / Trade-offs

Guard dialog drafts when traversing within the app.
Keep the demo prefix authoritative even when a path is malformed.
