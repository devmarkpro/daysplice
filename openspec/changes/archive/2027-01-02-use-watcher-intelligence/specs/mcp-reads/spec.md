## ADDED Requirements

### Requirement: Separately grant watcher context
The service SHALL require an explicit non-default watcher scope to read minimized watcher context, enforce field restrictions and return bounded results for one device and day through both MCP transports.

#### Scenario: Existing or explicitly scoped tokens
- **WHEN** an agent requests watcher fields with a default token or a token with explicit permission
- **THEN** only the separately authorized request can receive permitted values, and neither request can choose an upstream bucket or bypass a redaction decision
