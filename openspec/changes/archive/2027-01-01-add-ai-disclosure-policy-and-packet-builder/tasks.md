# AI disclosure policy and previews (#106)

- [x] 1. Split private browser evidence in Observed and Edited and verify the original duration totals in the domain and route attribution tests.
- [x] 2. Add policy, packet and history fixtures and validate them in `tests/contracts/ai-policy.contract.test.ts`.
- [x] 3. Build and compact deterministic packets in `src/domain/aiPacket.ts` and hash the serialized projection in `src/shared/aiPreview.ts`. Verify field combinations, private windows, exclusions, byte counts and DST in `tests/domain/aiPacket.test.ts`.
- [x] 4. Test migration 006, backup integrity, revision checks, approval revocation and metadata persistence in `tests/server/storage.aiPolicy.test.ts`.
- [x] 5. Test UI-only routes and session-bound preview verification in `tests/server/ai.policy.routes.test.ts`, including tampering, drift, expiry and replay.
- [x] 6. Apply UI Pro to the Data, History, Providers and MCP tabs, with local Demo previews and keyboard navigation.
- [x] 7. Exercise drafts, failed saves, the inspector and history in `e2e/ai-policy.spec.ts` and document the settings and runtime boundary.
- [x] 8. Verify the repository checks, standalone executable, independent review and local CodeRabbit review. Archive the change after verification.
