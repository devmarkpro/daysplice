import { randomUUID } from "node:crypto";
import { aiRunLedgerRecordV1Schema, type AiRunLedgerRecordV1 } from "../../contracts/aiPolicy.ts";
import type { AiBriefScopeV1 } from "../../contracts/aiBrief.ts";
import { titleSuggestionSchema, type TitleReview, type TitleSuggestion } from "../../contracts/aiTitles.ts";
import { planTitleBlocks, selectTitles, type TitleTarget } from "../../domain/aiTitles.ts";
import { checkExpectedRevision, commitRevision, type MutationBackend } from "./mutationEngine.ts";

export interface AiTitleStorage {
  listTitles(scope: AiBriefScopeV1): TitleSuggestion[];
  saveTitles(items: readonly TitleSuggestion[], run: AiRunLedgerRecordV1): void;
  reviewTitles(request: TitleReview, targets: readonly TitleTarget[], revision: number): number;
}

export function createTitleStorage(backend: MutationBackend, transaction: <T>(apply: () => T) => T,
  store: { read(scope: AiBriefScopeV1): unknown[]; write(row: TitleSuggestion): void; insertRun(run: AiRunLedgerRecordV1): void }, now: () => Date): AiTitleStorage {
  function listTitles(scope: AiBriefScopeV1) {
    return store.read(scope).map((row) => titleSuggestionSchema.parse(row));
  }
  return {
    listTitles,
    saveTitles(items, run) {
      const validated = items.map((item) => titleSuggestionSchema.parse(item));
      if (run.feature !== "session-titles" || run.status !== "ok" || !validated.length ||
        validated.some((s) => s.runId !== run.id || s.providerId !== run.providerId || s.status !== "pending")) {
        throw new RangeError("Title proposals do not match the run.");
      }
      transaction(() => {
        for (const item of validated) store.write(item);
        store.insertRun(aiRunLedgerRecordV1Schema.parse(run));
      });
    },
    reviewTitles(request, targets, revision) {
      return transaction(() => {
        const { accepted, dismissed } = selectTitles(request, listTitles(request), targets);
        for (const row of dismissed) store.write(row);
        const first = accepted[0]?.suggestion;
        if (!first) return dismissed.length;
        const { deviceId } = request;
        const currentRevision = checkExpectedRevision(backend, revision);
        const createdAt = now().toISOString();
        const { before, after } = planTitleBlocks(accepted, backend.listWorkBlocksForDevice(deviceId), createdAt, () => `blk-${randomUUID()}`);
        for (const block of after) backend.upsertWorkBlock(block);
        for (const { suggestion } of accepted) store.write(suggestion);
        commitRevision({ ...backend, appendRevision: (record) => backend.appendRevision({ ...record,
          sourceSuggestionId: first.id, sourceProvider: first.providerId }) }, {
          currentRevision, operation: "accept-ai-suggestions", deviceId, createdAt,
          entry: null, hiddenSpan: null, beforeEntries: [], afterEntries: [], beforeHiddenSpans: [], afterHiddenSpans: [],
          beforeWorkBlocks: before, afterWorkBlocks: after, affectedEntryIds: [], affectedHiddenSpanIds: [],
          affectedWorkBlockIds: after.map((b) => b.id),
        });
        return after.length;
      });
    },
  };
}
