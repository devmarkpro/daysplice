# external-agent-tools Specification

## Purpose

Answer questions using canonical Daysplice data through the local MCP interface.

## ADDED Requirements

### Requirement: Bounded tool reads
The service SHALL authorize each MCP read, reuse the UI calculations and return bounded v1 responses with untrusted-data guidance.

#### Scenario: Long periods and focused sessions
- **WHEN** a stdio client requests rollups, sessions or focus with the relevant report or timeline grant
- **THEN** calendar periods up to 366 days use aggregate rollups, session chapters preserve exact durations and drift, and focus preserves coverage and comparisons without exposing ungranted fields

#### Scenario: Missing history
- **WHEN** either comparison period contains no recorded active or idle time
- **THEN** focus returns no numeric comparison

### Requirement: Explicit access to AI results
The service SHALL exclude `read:ai` from default tokens and require it to read saved AI results or Autopilot summaries.

#### Scenario: Reading a saved result
- **WHEN** an agent asks for saved reports or run metadata
- **THEN** ordinary tokens get insufficient scope and explicitly authorized tokens can read rendered text, citations, staleness or metadata without raw provider input or logs

#### Scenario: Sensitive input to a Brief
- **WHEN** a Brief used titles, URL paths, private notes or rule patterns
- **THEN** the service withholds the entire Brief without the matching grants, including after history is cleared

### Requirement: Work Block review
Agents SHALL only propose Work Block changes with write proposals enabled, `write:entries` and `read:timeline`. Approval SHALL require the UI and the current preview hash and revision.

#### Scenario: Proposed Work Block edit
- **WHEN** an agent requests creation, update, split, merge or deletion
- **THEN** the UI can inspect impact, reject conflicts or approve a single audited, undoable revision

#### Scenario: Inspecting a merge and reversing an approval
- **WHEN** the agent proposes a merge of visible Work Blocks with notes
- **THEN** the UI offers the effective note in a collapsed disclosure, MCP redacts it without the notes grant, a failed approval makes no edit, and Undo restores both blocks after approval

#### Scenario: Protecting hidden activity
- **WHEN** an agent tries to delete a hidden Work Block
- **THEN** the service rejects the proposal before it can alter the visibility of captured activity

### Requirement: Setup guidance
The CLI and Settings SHALL provide secret-free setup for Claude Code, Codex, Antigravity and OpenCode.

#### Scenario: Offline onboarding
- **WHEN** a person copies connection details in Demo or asks the CLI for setup instructions
- **THEN** instructions use a token file and Demo makes no API requests
