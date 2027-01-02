## 1. Local report and external access (#170)

- [x] 1.1 Test field matching and exact coverage for overlaps, instants, gaps and exclusions.
- [x] 1.2 Add the local report, match review and undoable assignment workflow.
- [x] 1.3 Gate minimized MCP context and update both transports and contract fixtures.
- [x] 1.4 Verify keyboard and phone usage, permissions, synthetic examples and repository checks.

`tests/domain/watcherReport.test.ts` covers field operators, overlaps, adjacent captures, instant observations and daylight-saving boundaries.
`e2e/watcher-report.spec.ts` covers preview, failed saves, retry, Undo and incomplete results.
`tests/mcp/mcp.client.test.ts`, `tests/mcp/mcp.http.test.ts` and `e2e/cli-mcp.spec.ts` cover scoped access, fixtures, pagination, redaction and the two transports.
