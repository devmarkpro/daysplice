## Why

A manual entry can divide one hidden interval into two fragments.
Selecting the second fragment must not lead to the first one or show an unexplained blank in Reports.

## What Changes

- Identify a selected fragment by its bounds and keep the original record for restore and continuation.
- Add optional hidden coverage bounds to the dashboard report without exposing the hidden content.

## Capabilities

### Modified Capabilities

- `reports`: preserve the time hidden in Edited when inspecting a range.

## Impact

This follows up on issue #91 and PR #101.
The dashboard and demo share the report projection and v1 parser.
MCP, CSV and storage remain unchanged.
