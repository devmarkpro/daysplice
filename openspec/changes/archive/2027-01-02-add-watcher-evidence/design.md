## Context

An ActivityWatch bucket describes a stream, not necessarily time spent by the person.
Several streams may cover the same instant.

## Goals / Non-Goals

Discover new streams without a watcher registry.
Do not import raw history, extend agent permissions or change how a day is counted.

## Decisions

Use a separate read for details instead of adding arbitrary fields to every timeline response.
The adapter chooses buckets from the local inventory, never from a caller-supplied path.
Use the timeline's own winners for attribution rather than guessing from equal titles or sites.
Keep the response in the UI session and outside storage and exports.

## Risks / Trade-offs

A dense interval can exceed the read budget, so expose limits and let the person narrow the range.
Treat captured JSON as untrusted, limit its size and depth, suppress private activity and minimize URLs before sending anything to the browser.
Watcher data can change after a review, so inspection describes the current source rather than an immutable snapshot.
