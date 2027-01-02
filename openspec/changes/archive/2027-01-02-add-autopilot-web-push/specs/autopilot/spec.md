## ADDED Requirements

### Requirement: Enroll a browser for closed-tab alerts
Daysplice SHALL require separate per-browser consent, keep all activity details local and deliver a generic notice only to an enrolled browser through an approved push service.

#### Scenario: Choose Web Push
- **WHEN** a person enables closed-tab alerts after reading the timing disclosure
- **THEN** Request browser permission on that action only and do not enroll Demo, MCP or trigger-token callers.

#### Scenario: Deliver a local result
- **WHEN** the service completes an eligible run with no tab open
- **THEN** Send only an encrypted opaque reference, open the local run for inspection and never approve changes from the notification.

#### Scenario: Recover and unsubscribe
- **WHEN** the push service is unavailable or a subscription is revoked
- **THEN** Retry transient failures with a bounded delay, deduplicate deliveries and stop on explicit removal or expired subscriptions.
