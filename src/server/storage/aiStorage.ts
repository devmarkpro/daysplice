import { CONTRACT_VERSION, aiDisclosurePolicyV1Schema, aiRunLedgerRecordV1Schema,
  type AiDisclosurePolicyV1, type AiRunLedgerRecordV1 } from "../../contracts/index.ts";
import { defaultAiPolicy, revisePolicy, setInspectorPreference } from "../../shared/aiPolicy.ts";
import type { AiStorage } from "./repository.ts";

interface AiBackend {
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
