## 1. Contracts and domain

- [x] 1.1 Add the `name-catalog` feature, packet `groups`, the preview filter and `src/contracts/aiCatalog.ts` with a v1 fixture and contract tests.
- [x] 1.2 Build groups inside `buildAiPacket` with tests for disclosure fields, exclusions, private browsing, title suppression, registrable domains and the byte limit.
- [x] 1.3 Add `catalogIssue` with tests for unsent groups, fields, repeats, catalog names, digits and rationales.

## 2. Service

- [x] 2.1 Add `src/shared/catalogSuggestions.ts` for rows, fingerprints and current results, shared by Fastify and Demo.
- [x] 2.2 Store `catalog` rows in SQLite and memory, and accept by creating the item with provenance in one transaction.
- [x] 2.3 Add the prompt, the fixed hint and the read, generate and review routes with server tests.

## 3. Organize

- [x] 3.1 Add the client methods, the demo implementation and the names panel with suggestions on each group card.
- [x] 3.2 Accept opens the rule builder with the new item; record the design in `docs/DESIGN.md` and `docs/AI.md`.

## 4. Verification

- [x] 4.1 Cover the demo journey from preview to accept, rule builder and dismiss in a browser test.
- [x] 4.2 Check the preview on real captures without sending it, and the demo journey at desktop and phone widths in light and dark.
