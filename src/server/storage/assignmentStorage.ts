import type { AiBriefScopeV1 } from "../../contracts/aiBrief.ts";
import { assignmentProposalSchema, type AssignmentProposal } from "../../contracts/aiAssignments.ts";
import { aiRunLedgerRecordV1Schema, type AiRunLedgerRecordV1 } from "../../contracts/aiPolicy.ts";
import { executeBatchAssign, executeReplaceRules, type MutationBackend } from "./mutationEngine.ts";
import type { BatchAssignRangeCommandItem } from "./repository.ts";

export interface AssignmentStorage {
  readAssignments(scope: AiBriefScopeV1): AssignmentProposal[];
  proposeAssignments(items: AssignmentProposal[], run: AiRunLedgerRecordV1): void;
  resolveAssignments(items: AssignmentProposal[], revision: number, ranges: readonly BatchAssignRangeCommandItem[], dismiss: boolean): void;
}

export function createAssignmentStorage(backend: MutationBackend, transaction: <T>(apply: () => T) => T,
  store: { read(scope: AiBriefScopeV1): unknown[]; write(item: AssignmentProposal): void; insertRun(run: AiRunLedgerRecordV1): void }, now: () => Date): AssignmentStorage {
  const readAssignments = (scope: AiBriefScopeV1) => store.read(scope).map((item) => assignmentProposalSchema.parse(item));
  return {
    readAssignments,
    proposeAssignments: (items, run) => transaction(() => {
      if (run.feature !== "classify-rules" || run.status !== "ok") throw new RangeError("Invalid classification run.");
      for (const item of items) {
        if (item.runId !== run.id || item.providerId !== run.providerId || item.status !== "pending") throw new RangeError("Mismatched assignment run.");
        store.write(assignmentProposalSchema.parse(item));
      }
      store.insertRun(aiRunLedgerRecordV1Schema.parse(run));
    }),
    resolveAssignments: (items, expectedRevision, ranges, dismiss) => transaction(() => {
      const first = items[0];
      if (!first) throw new RangeError("Select a suggestion.");
      const stored = readAssignments(first);
      const rows = items.map((chosen) => {
        const current = stored.find((s) => s.id === chosen.id && s.status === "pending" && s.targetFingerprint === chosen.targetFingerprint);
        if (!current) throw new RangeError("The suggestion changed. Refresh the list.");
        return current;
      });
      if (!dismiss) {
        const traced: MutationBackend = { ...backend, appendRevision: (row) => backend.appendRevision({ ...row,
          sourceSuggestionId: first.id, sourceProvider: first.providerId }) };
        const rule = rows[0]?.rule;
        if (rule && rows.length === 1) executeReplaceRules(traced, { expectedRevision, rules: [...backend.listRules(), rule] }, now().toISOString());
        else if (rows.every((r) => r.kind === "assignment")) executeBatchAssign(traced, { deviceId: first.deviceId, expectedRevision, ranges }, now().toISOString());
        else throw new RangeError("Review one rule at a time.");
      }
      for (const row of rows) store.write({ ...row, status: dismiss ? "dismissed" : "accepted" });
    }),
  };
}
