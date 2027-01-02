import { describe, expect, it } from "vitest";
import example from "../../fixtures/contracts/watcher-context.v1.json";
import { watcherChoices, watcherHint } from "../../src/contracts/watcherContext.ts";
import type { WatcherEvidenceV1, WatcherEventV1 } from "../../src/contracts/watcherEvidence.ts";
import { approvedPolicy, standardPreferences } from "../../src/domain/autopilot.ts";
import { defaultAiPolicy } from "../../src/shared/aiPolicy.ts";
import { contextEnabled, readWatcherInput, watcherCatalog } from "../../src/shared/watcherContext.ts";
import { eventIntersects, watcherModeFor, watcherSamples } from "../../src/domain/watcherFields.ts";

const query = { deviceId: "desk", start: "2026-03-09T09:00:00.000Z", end: "2026-03-09T09:15:00.000Z" };
function event(data: WatcherEventV1["data"]): WatcherEventV1 {
  return { id: "11", start: query.start, end: query.start, role: "overlapping", data };
}
const evidence: WatcherEvidenceV1 = { contractVersion: "1.0", query, incomplete: false,
  buckets: ["first", "second"].map((bucketId) => ({ bucketId, client: "Same client", type: "extension", status: "ok",
    withheld: false, events: [event({ document: { draft: true }, auth_token: "withheld" }), event({ language: "Ink", labels: ["one", "two"] })] })) };

describe("watcher intelligence", () => {
  it("discovers all shapes and keeps same-client buckets distinct without values in the catalog", async () => {
    const { sources } = await watcherCatalog(evidence);
    expect(sources).toHaveLength(2);
    expect(sources[0]?.fields).toEqual(["document.draft", "labels[]", "language"]);
    expect(sources[0]?.key).not.toBe(sources[1]?.key);
    expect(JSON.stringify(sources)).not.toContain("Ink");
    expect(watcherSamples({ nested: [{ valid: false }, { valid: 0 }] })).toEqual([
      { path: "nested[].valid", value: false }, { path: "nested[].valid", value: 0 },
    ]);
  });
  it("starts selected, supports feature overrides and leaves older standing grants narrow", () => {
    const policy = defaultAiPolicy();
    expect(contextEnabled(policy, "daily-brief")).toBe(true);
    expect(contextEnabled(policy, "range-review")).toBe(false);
    const prefs = standardPreferences("desk", "claude");
    expect(contextEnabled(approvedPolicy(policy, prefs), "autopilot")).toBe(true);
    delete prefs.watcherContext;
    expect(contextEnabled(approvedPolicy(policy, prefs), "autopilot")).toBe(false);
    expect(watcherHint.parse(example.hint)).toEqual(example.hint);
    const choices = watcherChoices.parse([example.choice]);
    expect(contextEnabled({ ...policy, watcherChoices: choices }, "session-titles")).toBe(false);
    expect(watcherModeFor(choices, "all", "classify-rules")).toBe("auto");
    expect(watcherChoices.safeParse([...choices, ...choices]).success).toBe(false);
  });
  it("places a point on the right side of a shared boundary only", () => {
    const at = Date.parse(query.start);
    expect(eventIntersects(event({}), at - 1, at)).toBe(false);
    expect(eventIntersects(event({}), at, at + 1)).toBe(true);
  });
  it("fails closed for different devices, interrupted reads and unavailable watchers", async () => {
    const signal = new AbortController().signal;
    for (const reader of [async () => ({ ...evidence, query: { ...query, deviceId: "other" } }), async () => null]) {
      expect(await readWatcherInput(reader, query, signal)).toEqual({ sources: [], limited: true });
    }
    await expect(readWatcherInput(async () => evidence, query, AbortSignal.abort())).rejects.toThrow();
  });
});

it("rejects credential aliases and honors all-source field choices", () => {
  expect(watcherSamples({ api_key: "invented", "private-key": "example", apiKey: "sample", file: "ok" }))
    .toEqual([{ path: "file", value: "ok" }]);
  const choices = watcherChoices.parse([{ source: "all", field: "file", mode: "off" }]);
  expect(watcherModeFor(choices, "a".repeat(64), "daily-brief", "file")).toBe("off");
});

it("uses Autopilot choices for automatic briefs instead of the interactive brief settings", () => {
  const source = "c".repeat(64);
  const policy = approvedPolicy({ ...defaultAiPolicy(), watcherChoices: [
    { source, field: "file", feature: "autopilot", mode: "off" },
    { source, field: "file", feature: "daily-brief", mode: "short" },
  ] }, standardPreferences("desk", "claude"));
  expect(watcherModeFor(policy.watcherChoices ?? [], source, "daily-brief", "file")).toBe("off");
});
