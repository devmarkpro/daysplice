import { CONTRACT_VERSION, aiDisclosurePolicyV1Schema, aiRunLedgerRecordV1Schema,
  type AiDisclosurePolicyV1, type AiRunLedgerRecordV1 } from "../../contracts/index.ts";
import { defaultAiPolicy, revisePolicy, setInspectorPreference } from "../../shared/aiPolicy.ts";
import type { AiStorage } from "./repository.ts";
import { briefArtifactV1Schema, type BriefKey } from "../../contracts/aiBrief.ts";
import { narrativeArtifactSchema } from "../../contracts/aiNarrative.ts";
import type { NarrativeKey } from "../../shared/narrative.ts";

interface AiBackend {
  withdrawn(runId: string): boolean;
  getNarrative(key: NarrativeKey): string | undefined;
  saveNarrative(key: NarrativeKey, artifact: string): void;
  getBrief(key: BriefKey): string | undefined;
  saveBrief(key: BriefKey, artifact: string): void;
  read(): string | undefined;
  save(policy: AiDisclosurePolicyV1): void;
  insert(run: AiRunLedgerRecordV1): void;
  recent(limit: number): { totalCount: number; rows: string[] };
  clear(): number;
}

export function createAiStorage(backend: AiBackend, transaction: <T>(fn: () => T) => T, now: () => Date): AiStorage {
  function getAiPolicy() {
    const json = backend.read();
    return json === undefined ? defaultAiPolicy() : aiDisclosurePolicyV1Schema.parse(JSON.parse(json));
  }
  return {
    getAiPolicy,
    getNarrative(key) {
      const json = backend.getNarrative(key);
      const parsed = json === undefined ? null : narrativeArtifactSchema.parse(JSON.parse(json));
      return parsed && !backend.withdrawn(parsed.runId) ? parsed : null;
    },
    saveNarrative: (key, artifact, run) => transaction(() => {
      const json = JSON.stringify(narrativeArtifactSchema.parse(artifact));
      if (artifact.runId !== run.id || run.feature !== "range-review" || run.status !== "ok" ||
          artifact.policyRevision !== run.policyRevision || artifact.providerId !== run.providerId) throw new RangeError("Invalid review run.");
      backend.insert(aiRunLedgerRecordV1Schema.parse(run));
      backend.saveNarrative(key, json);
    }),
    getBrief(key) {
      const json = backend.getBrief(key);
      const parsed = json === undefined ? null : briefArtifactV1Schema.parse(JSON.parse(json));
      return parsed && !backend.withdrawn(parsed.runId) ? parsed : null;
    },
    saveBrief: (key, artifact, run) => transaction(() => {
      // Persist the actual run's disclosure even if the separate history is cleared later.
      const json = JSON.stringify(briefArtifactV1Schema.parse({ ...artifact, disclosedFields: run.disclosedFields }));
      if (artifact.runId !== run.id || run.feature !== artifact.kind || run.status !== "ok" ||
          artifact.policyRevision !== run.policyRevision || artifact.providerId !== run.providerId) {
        throw new RangeError("The brief and its run do not match.");
      }
      backend.insert(aiRunLedgerRecordV1Schema.parse(run));
      backend.saveBrief(key, json);
    }),
    putAiPolicy: (input) => transaction(() => {
      const result = revisePolicy(getAiPolicy(), input, now().toISOString());
      backend.save(result.policy);
      return result;
    }),
    rememberAiPreview: (preview, remember) => transaction(() => {
      const result = setInspectorPreference(getAiPolicy(), preview, remember, now().toISOString());
      backend.save(result.policy);
      return result;
    }),
    recordAiRun: (input) => transaction(() => backend.insert(aiRunLedgerRecordV1Schema.parse(input))),
    listAiRuns() {
      const { totalCount, rows } = backend.recent(100);
      return { contractVersion: CONTRACT_VERSION, totalCount, runs: rows.map((row) => aiRunLedgerRecordV1Schema.parse(JSON.parse(row))) };
    },
    clearAiRuns: () => transaction(() => backend.clear()),
  };
}
