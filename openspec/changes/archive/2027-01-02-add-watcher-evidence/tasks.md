## 1. Watcher evidence (#164)

- [x] 1.1 Add the v1 contract and synthetic fixture and verify typed fields.
- [x] 1.2 Discover device buckets and verify attribution, bounds, failures and unchanged totals against a fake upstream.
- [x] 1.3 Verify UI authentication, private activity handling and URL minimization in route tests.
- [x] 1.4 Document the boundary and run the repository checks.

Verification: `tests/contracts/activity-watch.contract.test.ts` covers the v1 fixture.
`tests/server/watcherEvidence.test.ts` covers all four scenarios, including new sources, authorization, failure limits and private overlaps.
