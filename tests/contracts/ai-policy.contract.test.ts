import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONTRACT_VERSION,
  DEFAULT_AI_DISCLOSURE_FIELDS_V1,
  parseAiPacketPreviewRequestV1,
  parseAiPacketPreviewResponseV1,
  parseAiPolicyResponseV1,
  parseAiRunsClearResponseV1,
  parseAiRunsListResponseV1,
  parsePutAiDisclosurePolicyRequestV1,
} from "../../src/contracts/index.ts";

describe("AI disclosure policy, packet preview, and run ledger v1 contracts (#106)", () => {
  it("parses ai-policy.v1.json and verifies default-minimal field defaults", () => {
    const raw: unknown = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), "fixtures/contracts/ai-policy.v1.json"), "utf8"),
    );
    const parsed = parseAiPolicyResponseV1(raw);
    expect(parsed.contractVersion).toBe(CONTRACT_VERSION);
    expect(parsed.policy.fields).toEqual(DEFAULT_AI_DISCLOSURE_FIELDS_V1);
    expect(parsed.policy.fields.windowTitles).toBe(false);
    expect(parsed.policy.fields.minimizedUrlPaths).toBe(false);
    expect(parsed.policy.fields.privateNotes).toBe(false);
    expect(parsed.policy.fields.rulePatterns).toBe(false);
  });

  it("parses ai-packet-preview.v1.json and rejects non-Device-A hostnames", () => {
    const raw: unknown = JSON.parse(
      fs.readFileSync(
        path.resolve(process.cwd(), "fixtures/contracts/ai-packet-preview.v1.json"),
        "utf8",
      ),
    );
    const parsed = parseAiPacketPreviewResponseV1(raw);
    expect(parsed.packet.deviceLabel).toBe("Device A");
    const serialized = JSON.stringify(parsed.packet);
    expect(parsed.manifest.utf8Bytes).toBe(Buffer.byteLength(serialized));
    expect(parsed.packetHash).toBe(createHash("sha256").update(serialized).digest("hex"));

    const badHost = structuredClone(raw) as { packet: { deviceLabel: string } };
    badHost.packet.deviceLabel = "work-macbook.corp";
    expect(() => parseAiPacketPreviewResponseV1(badHost)).toThrow();
  });

  it("parses ai-runs.v1.json and rejects raw payload/output/stderr fields on ledger entries", () => {
    const raw: unknown = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), "fixtures/contracts/ai-runs.v1.json"), "utf8"),
    );
    const parsed = parseAiRunsListResponseV1(raw);
    expect(parsed.totalCount).toBe(1);
    expect(parsed.runs[0]?.outputHash).toHaveLength(64);

    for (const forbiddenField of ["packetText", "outputText", "stderr", "rawPayload"]) {
      const bad = structuredClone(raw) as { runs: Record<string, unknown>[] };
      if (bad.runs[0] !== undefined) {
        bad.runs[0][forbiddenField] = "should-fail";
      }
      expect(() => parseAiRunsListResponseV1(bad)).toThrow();
    }

    expect(
      parseAiRunsClearResponseV1({ contractVersion: CONTRACT_VERSION, removedCount: 3 }),
    ).toEqual({ contractVersion: CONTRACT_VERSION, removedCount: 3 });
  });

  it("validates PUT policy and POST preview requests strictly", () => {
    expect(
      parsePutAiDisclosurePolicyRequestV1({
        expectedRevision: 1,
        fields: DEFAULT_AI_DISCLOSURE_FIELDS_V1,
        privateBrowsingMode: "private",
        exclusions: [],
      }).privateBrowsingMode,
    ).toBe("private");

    expect(() =>
      parseAiPacketPreviewRequestV1({
        expectedRevision: 1,
        feature: "daily-brief",
        deviceId: "dev-1",
      }),
    ).toThrow();
    expect(() =>
      parseAiPacketPreviewRequestV1({
        expectedRevision: 1,
        feature: "daily-brief",
        deviceId: "dev-1",
        date: "2026-03-09",
        start: "2026-03-09T00:00:00.000Z",
        end: "2026-03-10T00:00:00.000Z",
      }),
    ).toThrow();
    expect(
      parseAiPacketPreviewRequestV1({
        expectedRevision: 1,
        feature: "daily-brief",
        deviceId: "dev-1",
        date: "2026-03-09",
      }).date,
    ).toBe("2026-03-09");
  });
});
