## 1. Contextual editing

- [x] 1.1 Test opening and saving captures from Week and Reports without changing paths.
- [x] 1.2 Verify full saved entry times, concealed notes, inline assignment and draft safety.
- [x] 1.3 Check stale and failed reads, keyboard and phone layouts and run the full suite.

`e2e/contextual-edit.spec.ts` covers the three scenarios with synthetic captures, a saved overnight entry, and failed and mismatched reads.
The tests check the selected view, keyboard focus and unchanged private note after saving.
`tests/client/organization.test.tsx` checks Week assignment and note behavior.
