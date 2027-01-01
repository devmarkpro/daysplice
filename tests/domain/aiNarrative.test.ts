import { describe, it, expect } from "vitest";
import { createDemoClient } from "../../src/client/day-review/demoClient.ts";
import { generateNarrativeSchema, narrativeSchema, narrativeScopeSchema } from "../../src/contracts/aiNarrative.ts";
import { narrativeMarkdown, narrativePacket, validateNarrative } from "../../src/domain/aiNarrative.ts";
import { renderAiText } from "../../src/domain/aiGrounding.ts";
import { defaultAiPolicy } from "../../src/shared/aiPolicy.ts";
import { parseRollupSummaryResponseV1 } from "../../src/contracts/index.ts";
import fixture from "../../fixtures/contracts/ai-narrative.v1.json";
import rollup from "../../fixtures/contracts/rollup-summary.v1.json";

const scope = narrativeScopeSchema.parse(fixture.scope);
describe("grounded period review", () => {
  it("bounds a leap year and verifies all citations and measurements even when detailed fields are opted in", async () => {
    const client = createDemoClient();
    const { policy } = await client.getAiPolicy();
    const input = { fields: { ...policy.fields, windowTitles: true, minimizedUrlPaths: true }, exclusions: policy.exclusions,
      privateBrowsingMode: policy.privateBrowsingMode, maxPacketBytes: 4096, featureOverrides: { "range-review": { privateNotes: true } } };
    await client.putAiPolicy({ ...input, expectedRevision: 1 }, "demo");
    const preview = await client.previewAiPacket({ ...scope, feature: "range-review", expectedRevision: 2 }, "demo");
    expect(preview.manifest.utf8Bytes).toBeLessThanOrEqual(4096);
    expect(preview.packet.sessions).toHaveLength(0);
    expect(preview.packet.facts.find((f) => f.label === "Days")?.count).toBe(366);
    expect(JSON.stringify(preview.packet)).not.toMatch(/minimizedUrls|sanitizedTitles|note"|work-block|workstation-alpha|https?:/i);
    const output = narrativeSchema.parse(fixture.output);
    expect(validateNarrative(output, preview.packet)).toBe(true);
    for (const proposal of [{ text: "Do more" }, { text: "Double 2h {f1}" }, { text: "Focus: {f1}" },
      { text: "<b>{f1}</b>" }, { text: "Time: {f5000}" }, { citation: "d:2001-02-04" }, { text: "Up from the prior period to {f1}." }]) {
      const row = { text: "Check {f1}", citation: "period", ...proposal };
      expect(validateNarrative({ ...output, suggestions: [row] }, preview.packet)).toBe(false);
    }
    expect(narrativeSchema.safeParse({ ...output, suggestions: Array(4).fill(output.suggestions[0]) }).success).toBe(false);
    const inputRun = generateNarrativeSchema.parse({ ...scope, approval: { previewId: preview.previewId, packetHash: preview.packetHash, remember: false } });
    const response = await client.generateNarrative(inputRun, "demo");
    if (!response.artifact) throw new Error("Missing artifact");
    expect(narrativeMarkdown(response.artifact)).not.toMatch(/\{f\d+\}/);
    expect((await client.readNarrative(scope, "demo")).stale).toBe(false);
    await client.putAiPolicy({ ...input, expectedRevision: 2 }, "demo");
    expect((await client.readNarrative(scope, "demo")).stale).toBe(true);
    expect((await client.readNarrative({ ...scope, basis: "observed" }, "demo")).artifact).toBeNull();
  });

  it("uses signed changes only when both periods have coverage", () => {
    const report = parseRollupSummaryResponseV1(rollup);
    const complete = { ...report, byDay: report.byDay.map((day) => ({ ...day, coverageState: "complete" as const, unknownMs: 0, incomplete: false })) };
    const previous = { ...complete, totals: { ...complete.totals, filteredActiveMs: complete.totals.filteredActiveMs + 60_000 } };
    const { packet } = narrativePacket(complete, previous, defaultAiPolicy(), null, (s) => Buffer.byteLength(s), []);
    const metric = packet.facts.find((f) => f.direction === "down");
    expect(renderAiText(`{${metric?.id}}`, packet.facts)).toBe("−1m");
    const unknown = narrativePacket(report, previous, defaultAiPolicy(), null, (s) => Buffer.byteLength(s), []);
    expect(unknown.missingCoverage).toBe(true);
    expect(unknown.packet.facts.some((f) => !!f.direction || f.label === "Focus score")).toBe(false);
  });
});
