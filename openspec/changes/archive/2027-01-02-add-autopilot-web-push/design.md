## Context

An open tab is required for desktop alerts, even when the local service finishes a scheduled job overnight.

## Goals / Non-Goals

Enroll a browser for closed-tab alerts.
Keep existing approvals and manual choices intact.

## Decisions

Offer separate per-browser enrollment and use the browser push service to deliver an encrypted, opaque reference to a fixed local result page.
The local service runs the existing alert planner even when the browser has no Daysplice tab open.
Keep the subscription, schedule, cursor and pending attempt together in an owner-only file so a restart doesn't reset delivery progress.
Use a random topic for retries rather than sending the local run ID in a visible header.
Choose either desktop alerts or Web Push in one browser to avoid two notices for the same result.

## Risks / Trade-offs

Push services can observe timing, so explain this before enrollment, keep it off by default and use only approved HTTPS providers with owner-only local storage.
An alert may expire while the browser is offline.
Keep details and Undo in local Run history, independent of delivery.
