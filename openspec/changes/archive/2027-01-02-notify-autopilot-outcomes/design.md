## Context

Checking a settings page after every run defeats the purpose of automatic organization.

## Goals / Non-Goals

Choose how to hear about completed runs.
Keep existing approvals and manual choices intact.

## Decisions

Use the existing local results as the inbox and derive alert timing from the reporting clock, keeping browser permissions separate from Autopilot consent.

## Risks / Trade-offs

Operating systems can deny delivery, so keep all results available in the app and never put activity details in system notifications.
