## MODIFIED Requirements

### Requirement: Restrict disclosure to the local UI
The service SHALL require a UI session, reject bearer credentials and arbitrary upstream parameters, withhold private data and strip URL credentials, queries and fragments without copying the inspection response to storage, logs, exports, AI or MCP.
The raw inspection response SHALL remain UI-only.
A separate bounded projection may share eligible fields under the applicable AI disclosure policy.

#### Scenario: Inspection is not authorized
- **WHEN** a caller lacks a UI session, supplies bearer credentials or requests an arbitrary bucket
- **THEN** the service rejects the request before querying ActivityWatch

#### Scenario: Private and public activity overlap
- **WHEN** an interval includes private browser activity or URLs containing credentials, queries or fragments
- **THEN** inspection withholds private details and minimizes public URLs even in nested data
