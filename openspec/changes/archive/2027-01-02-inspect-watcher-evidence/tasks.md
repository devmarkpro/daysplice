## 1. Inspect watcher evidence (#165)

- [x] 1.1 Wire the typed client, UI session handling and offline demo.
- [x] 1.2 Add the shared responsive inspector in Day and Week and document the interaction.
- [x] 1.3 Verify disclosure, retry, empty, partial and stale states with synthetic data.
- [x] 1.4 Check themes, accent, keyboard and phone layouts and run the full suite.

`e2e/watcher-evidence.spec.ts` covers the Day and Week inspection and offline demo scenarios.
`tests/client/watcherDetails.ui.test.tsx` covers retry, session loss and stale responses.
`tests/client/workloads.test.ts` distinguishes partial coverage from dense results.
