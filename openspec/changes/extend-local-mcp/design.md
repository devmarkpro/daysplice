# Design

Use the existing scoped loopback API, shared report readers and bounded stdio client. Return compact rollup and session projections with explicit unknown time. Keep artifacts behind `read:ai` and output rendered text and citations only. Use the existing dry-run backend and revision-bound approval for Work Blocks. Print setup instructions with paths to local files, without embedding secrets or editing other applications.

Persist the run's disclosure fields on the generated Brief. Prose can repeat sensitive text, so withhold the whole artifact when any required grant is absent. Fall back to the matching run for legacy artifacts and require all sensitive grants when provenance is unavailable.

Reject hidden Work Block proposals before queuing. Show the effective note behind the private disclosure in the UI. Failed approvals leave storage unchanged. Successful approvals write one audited revision so Undo can restore the previous blocks and assignments.
