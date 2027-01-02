## 1. Watcher context (#169)

- [x] 1.1 Add portable policy, discovery, transforms and projection contracts with fixtures.
- [x] 1.2 Verify interval correlation, exclusions, byte budgets and provider approval binding.
- [x] 1.3 Wire Fastify, Demo and Autopilot and test with a synthetic upstream and CLI.
- [x] 1.4 Add Data settings and preview controls and check keyboard, phone and both themes.
- [x] 1.5 Update the boundaries and run the repository checks.

`tests/domain/watcherContext.test.ts` covers discovery, times, policy scope and the versioned fixture.
`tests/domain/aiPacket.test.ts` and `tests/server/ai.policy.routes.test.ts` cover exclusions, compaction, stale previews and unavailable sources.
`tests/server/ai.brief.test.ts` exercises fake Claude and Codex providers and scheduled consent.
`e2e/watcher-context.spec.ts` covers settings, reset and offline responsive behavior.
