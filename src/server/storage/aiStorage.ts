import { CONTRACT_VERSION, aiDisclosurePolicyV1Schema, aiRunLedgerRecordV1Schema,
  type AiDisclosurePolicyV1, type AiRunLedgerRecordV1 } from "../../contracts/index.ts";
import { defaultAiPolicy, revisePolicy, setInspectorPreference } from "../../shared/aiPolicy.ts";
import type { AiStorage } from "./repository.ts";
import { briefArtifactV1Schema, type BriefKey } from "../../contracts/aiBrief.ts";

interface AiBackend {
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
    getBrief(key) {
      const json = backend.getBrief(key);
      return json === undefined ? null : briefArtifactV1Schema.parse(JSON.parse(json));
    },
    saveBrief: (key, artifact, run) => transaction(() => {
      const json = JSON.stringify(briefArtifactV1Schema.parse(artifact));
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
