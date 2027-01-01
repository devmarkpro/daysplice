# Organize completed work automatically (#113)

## Why

People who repeatedly approve the same kinds of labels and assignments should be able to approve a narrow set of actions once and reverse them later.

## What changes

- Add an off-by-default Autopilot tab. Confirm actions, provider, device, disclosure, schedule and limits together.
- Preview the first run, then run on demand or on a schedule while the local service is active.
- Save one timeline revision per run. Let people revert individual items and keep later manual changes.
- Offer a scoped CLI trigger and a file-level switch to stop future work.

## Scope

Autopilot may name unlabeled work, fill unassigned fields, append narrowly matched rules and generate private reports. It cannot change the catalog, move work, write notes, add entries or hide time.
