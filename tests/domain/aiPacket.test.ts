import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AiPacketPreviewStore, defaultAiPolicy } from "../../src/shared/aiPolicy.ts";
import { MCP_MIN_TOKEN_LENGTH } from "../../src/contracts/mcp.ts";
import { buildPacketPreview } from "../../src/shared/aiPreview.ts";
import { getLocalDayRange, reconstructObservedTimeline, sanitizeAiTitle, type EditedTimelineSpan } from "../../src/domain/index.ts";

const start = "2026-03-09T09:00:00.000Z";
const end = "2026-03-09T10:00:00.000Z";
const deviceId = "synthetic-host-87";
const instant = (i: number) => new Date(Date.parse(start) + i * 1000).toISOString();
const policy = defaultAiPolicy();
const base = {
  rangeStart: start, rangeEnd: end, reportingTimeZone: "UTC", basis: "edited", feature: "daily-brief",
  policy, projects: [{ id: "p1", name: "Hidden effort" }], categories: [{ id: "c1", name: "Sensitive category" }],
  workBlocks: [], hiddenStrings: [deviceId, "synthetic-key-value"],
} as const;

function span(index: number, app: string, title: string, site?: string) {
  const bounds = { start: instant(index), end: instant(index + 1), durationMs: 1000,
    continuesBefore: false, continuesAfter: false };
  return { kind: "active" as const, app, site, ...bounds, sources: [{ ...bounds, app, title, site,
    url: site ? `https://user:example@${site}/report/path?query-secret#fragment-secret` : undefined,
    bucketId: `window_${deviceId}`, eventId: String(index), originalStart: bounds.start, originalEnd: bounds.end }] };
}

describe("disclosure projection", () => {
  it("drops email, secret-like words and URLs before truncating Unicode titles", () => {
    const text = "Plan 工程 dev@example.test sk-test ghp_fake xoxb-fake eyJabc.def.ghi dsp_mcp_key https://example.org/path?q=private";
    expect(sanitizeAiTitle(text)).toBe("Plan 工程");
    expect(sanitizeAiTitle(`Review ${"a".repeat(40)} ${"bQ/+".repeat(12)}`)).toBe("Review");
    expect(sanitizeAiTitle("🌅 ".repeat(80)).length).toBeLessThanOrEqual(120);
    expect(sanitizeAiTitle("Example " + "a!".repeat(MCP_MIN_TOKEN_LENGTH / 2))).toBe("Example");
  });

  it("keeps a shared private title out of both neighboring slices and suppresses private windows without web evidence", async () => {
    const common = { start, end, deviceId };
    const observed = reconstructObservedTimeline({
      query: { kind: "half-open-range", reportingTimeZone: "UTC", ...common },
      windowEvents: [
        { ...common, eventId: "1", bucketId: "window", app: "Chrome", title: "Secret shared title" },
        { ...common, start: instant(2700), eventId: "2", bucketId: "window", app: "Firefox", title: "Secret Private Window" },
      ],
      idleEvents: [{ ...common, eventId: "3", bucketId: "afk", status: "not-afk" }],
      webEvents: [{ deviceId, eventId: "4", bucketId: "web", browserFamily: "chrome", incognito: true,
        start: instant(900), end: instant(1800), url: "https://private.example.org" }],
    });
    const result = await buildPacketPreview({ ...base, spans: observed.spans,
      policy: { ...policy, fields: { ...policy.fields, windowTitles: true }, privateBrowsingMode: "private" } }, "codex", "default", 0);
    expect(JSON.stringify(result.packet)).not.toMatch(/Secret|private\.example|Firefox/);
    expect(result.manifest.privateBrowsingDurationMs).toBe(1_800_000);
    expect(result.packet.facts.find((f) => f.label === "Total active time")?.durationMs).toBe(3_600_000);
  });

  it("keeps public pages about incognito mode attributed and recognizes browser window badges", () => {
    const common = { start, end, deviceId };
    for (const [title, expected] of [["How to use incognito mode", false], ["Account – Firefox (Private Browsing)", true],
      ["Draft - Incognito - Google Chrome", true], ["Draft - Incognito - Chromium", true],
      ["About private browsing in Edge", false]] as const) {
      const timeline = reconstructObservedTimeline({
        query: { kind: "half-open-range", reportingTimeZone: "UTC", ...common },
        windowEvents: [{ ...common, eventId: "1", bucketId: "window", app: "Chrome", title }],
        idleEvents: [{ ...common, eventId: "2", bucketId: "afk", status: "not-afk" }],
        webEvents: [{ ...common, eventId: "3", bucketId: "web", browserFamily: "chrome", incognito: false, url: "https://example.org" }],
      });
      const active = timeline.spans[0];
      if (active?.kind !== "active") throw new Error("Missing active span");
      expect(!!active.privateBrowsing, title).toBe(expected);
      expect(active.site).toBe(expected ? undefined : "example.org");
    }
  });

  it("protects names after cleanup and resolves excluded IDs even on days without assignments", async () => {
    const spans = ["Private dev@example.test App", "Hidden effort notes", "Sensitive category draft", "Ordinary draft"]
      .map((title, i) => span(i, "Writer", title));
    const { packet } = await buildPacketPreview({ ...base, spans, policy: { ...policy,
      fields: { ...policy.fields, windowTitles: true }, exclusions: [
        { id: "app", targetKind: "app", mode: "omit", pattern: "Private App" },
        { id: "project", targetKind: "project", mode: "omit", pattern: "P1" },
        { id: "category", targetKind: "category", mode: "private", pattern: "c1" },
      ] } }, "claude", "default", 0);
    expect(packet.sessions[0]?.sanitizedTitles).toEqual(["Ordinary draft"]);
  });

  it("keeps public milliseconds but drops shared block metadata when part of a block is excluded", async () => {
    const block = { id: "b", deviceId, label: "Shared secret", note: "Block notes", start, end,
      projectMode: "inherit", categoryMode: "inherit", categoryId: null, projectId: null,
      hidden: false, evidenceFingerprint: null, createdAt: start, updatedAt: start } as const;
    const spans = ["Writer", "1Password", "Editor"].map((app, i) => ({ ...span(i, app, "draft"), workBlockId: block.id }));
    const input = { ...base, spans, workBlocks: [block], policy: { ...policy, featureOverrides: { "daily-brief": { privateNotes: true } } } };
    const { packet } = await buildPacketPreview(input, "codex", "default", 0);
    expect(JSON.stringify(packet)).not.toMatch(/Shared secret|Block notes|1Password/);
    expect(packet.facts.find((f) => f.label === "Omitted activity")?.durationMs).toBe(1000);
    expect(packet.facts.filter((f) => /^s\d+ active/.test(f.label)).reduce((n, f) => n + (f.durationMs ?? 0), 0)).toBe(2000);
    const full = { ...input, spans: spans.filter((s) => s.app !== "1Password") };
    expect((await buildPacketPreview(full, "codex", "default", 0)).packet.sessions[0]?.note).toBe("Block notes");
    expect((await buildPacketPreview({ ...full, feature: "range-review" }, "codex", "default", 0)).packet.sessions[0]?.note).toBeUndefined();
  });

  it("applies exclusions before handles and compaction across field combinations", async () => {
    const spans: EditedTimelineSpan[] = [
      span(0, "1Password.exe", "Vault"), span(1, "Hidden app", "Hidden window"),
      span(2, "Chrome", "Hidden site", "www.bank.example.com:8443"),
      { ...span(3, "Tracker", "Hidden project"), projectId: "p1" },
      { ...span(4, "Clinic", "Hidden category"), categoryId: "c1" },
      span(5, "Browser", "Sprint notes 🌄", "team.docs.example.co.uk"),
      span(6, "Editor", "Hidden app"), span(7, "Editor", deviceId), span(8, "Editor", "synthetic-key-value"),
      { kind: "manual-entry", label: "Planning", note: "Personal journal", entryId: "raw-id", entryKind: "manual",
        start: instant(9), end: instant(10), durationMs: 1000, originalStart: instant(9), originalEnd: instant(10),
        continuesAfter: false, continuesBefore: false, hiddenSpanId: null, sourceAnchors: [], sourceStatus: "none" },
    ];
    for (let mask = 0; mask < 32; mask++) {
      const fields = { ...policy.fields, windowTitles: !!(mask & 1), minimizedUrlPaths: !!(mask & 2),
        siteDomains: !!(mask & 4), workBlockLabels: !!(mask & 8), clockTimes: !!(mask & 16) };
      const result = await buildPacketPreview({ ...base, spans, policy: { ...policy, fields,
        featureOverrides: { "session-titles": { privateNotes: true } }, exclusions: [...policy.exclusions,
          { id: "a", targetKind: "app", pattern: "hidden APP", mode: "omit" },
          { id: "b", targetKind: "domain", pattern: "bank.example.com", mode: "private" },
          { id: "c", targetKind: "project", pattern: "Hidden effort", mode: "omit" },
          { id: "d", targetKind: "category", pattern: "Sensitive category", mode: "private" },
        ] } }, "claude", "sonnet", 0);
      const raw = JSON.stringify(result.packet);
      expect(raw).not.toMatch(/1password|vault|bank\.|Hidden app|tracker|clinic|Sensitive category|Hidden effort|Hidden window|Hidden site|Hidden project|Hidden category|Personal journal|raw-id|synthetic-host|synthetic-key|team\.docs|query-secret|fragment-secret|user:example/i);
      expect(raw.includes("Sprint notes")).toBe(fields.windowTitles);
      expect(raw.includes("/report/path")).toBe(fields.siteDomains && fields.minimizedUrlPaths);
      expect(raw.includes("example.co.uk")).toBe(fields.siteDomains);
      expect(raw.includes("Planning")).toBe(fields.workBlockLabels);
      expect(raw.includes("clock-time")).toBe(fields.clockTimes);
      expect(result.manifest).toMatchObject({ excludedSpanCount: 5, excludedDurationMs: 5000,
        omittedDurationMs: 3000, privateActivityDurationMs: 2000, utf8Bytes: Buffer.byteLength(raw) });
      expect(result.packetHash).toBe(createHash("sha256").update(raw).digest("hex"));
    }
  });

  it("discloses rule patterns only for classification when the corresponding fields are enabled", async () => {
    const match = { source: "rule", valueId: "p", ruleId: "rule", ruleName: "Rule", reason: "Matched",
      matchedConditions: [
        { field: "app", operator: "contains", pattern: "Writer", summary: "app" },
        { field: "title", operator: "contains", pattern: "Changelog", summary: "title" },
      ] } as const;
    const spans = [{ ...span(0, "Writer", "Changelog draft"), assignmentExplanation: {
      project: { ...match, field: "project" as const }, category: { ...match, field: "category" as const },
    } }];
    const fields = { ...policy.fields, rulePatterns: true };
    const input = { ...base, spans, policy: { ...policy, fields } };
    const preview = (changes: Partial<typeof fields>, feature: "classify-rules" | "daily-brief" = "classify-rules") =>
      buildPacketPreview({ ...input, feature, policy: { ...policy, fields: { ...fields, ...changes } } }, "codex", "default", 0);
    expect((await preview({})).packet.sessions[0]?.rulePatterns).toEqual(["Writer"]);
    expect((await preview({ windowTitles: true })).packet.sessions[0]?.rulePatterns).toEqual(["Writer", "Changelog"]);
    expect((await preview({ appNames: false })).packet.sessions[0]?.rulePatterns).toBeUndefined();
    expect((await preview({}, "daily-brief")).packet.sessions[0]?.rulePatterns).toBeUndefined();
  });

  it("rejects a swapped provider or model even when the exact packet is unchanged", async () => {
    const store = new AiPacketPreviewStore();
    const first = await buildPacketPreview({ ...base, spans: [] }, "claude", "default", 0);
    for (const change of [{ providerId: "codex" as const }, { model: "sonnet" }]) {
      store.register("session", { deviceId, feature: first.packet.feature, date: "2026-03-09", expectedRevision: 1 }, first);
      const binding = store.consume("session", { ...first, remember: true }, 1);
      expect(() => binding.verify({ ...first, ...change }, 2)).toThrow(/changed/);
    }
  });

  it("compacts a dense day deterministically with exact active totals and valid fact references", async () => {
    const spans = Array.from({ length: 3600 }, (_, i) => span(i, `Editor ${i % 72}`, `Record ${i}`));
    const input = { ...base, spans, policy: { ...policy, maxPacketBytes: 4096, fields: { ...policy.fields, windowTitles: true } } };
    const a = await buildPacketPreview(input, "claude", "sonnet", 0);
    const b = await buildPacketPreview(input, "claude", "sonnet", 1);
    expect(a.packetHash).toBe(b.packetHash);
    expect(a.manifest.utf8Bytes).toBeLessThanOrEqual(4096);
    expect(a.manifest.compactionSteps).toEqual(["dropped-titles", "capped-top-tools"]);
    expect(a.manifest.disclosedFields).not.toContain("windowTitles");
    const compact = await buildPacketPreview(input, "claude", "sonnet", 1, { limited: true, sources: [
      { key: "a".repeat(64), client: "Browser", type: "tab", events: [
        { id: "2", start, end, role: "overlapping", data: { title: "Removed title", url: "https://example.org/removed" } },
      ] },
    ] });
    expect(compact.manifest.watcherLimited).toBe(true);
    expect(JSON.stringify(compact.packet)).not.toMatch(/Removed title|\/removed/);
    expect(compact.packet.facts).toEqual(a.packet.facts);
    const facts = new Map(a.packet.facts.map((f) => [f.id, f]));
    expect(a.packet.sessions.reduce((n, s) => n + (facts.get(s.durationFactId)?.durationMs ?? 0), 0)).toBe(3_600_000);
    for (const s of a.packet.sessions) for (const tool of s.tools) expect(facts.has(tool.durationFactId)).toBe(true);
  });

  it("reconciles every millisecond after merging many short sessions", async () => {
    const spans = Array.from({ length: 90 }, (_, i) => span(i * 2, `App ${i}`, "Short task"));
    const { packet, manifest } = await buildPacketPreview({ ...base, spans,
      policy: { ...policy, maxPacketBytes: 4096 } }, "codex", "default", 0);
    expect(manifest.compactionSteps).toContain("merged-small-sessions");
    const kept = packet.sessions.map((s) => s.durationFactId);
    const reconciled = packet.facts.filter((f) => kept.includes(f.id) || f.label === "Other sessions")
      .reduce((total, f) => total + (f.durationMs ?? 0), 0);
    expect(reconciled).toBe(90_000);
    expect(manifest.compactedSessionCount + manifest.includedSessionCount).toBe(90);
  });

  it.each(["2026-03-08", "2026-11-01"])("uses the reporting day at DST on %s", async (date) => {
    const zone = "America/New_York";
    const day = getLocalDayRange(date, zone);
    const result = await buildPacketPreview({ ...base, rangeStart: day.start, rangeEnd: day.end, reportingTimeZone: zone,
      spans: [{ kind: "active", start: day.start, end: day.end, durationMs: day.durationMs, app: "Paint",
        continuesBefore: false, continuesAfter: false, sources: [] }] }, "codex", "default", 0);
    expect(result.packet.range.localDates).toEqual([date]);
    expect(result.packet.facts.find((f) => f.label === "s1 active")?.durationMs).toBe(day.durationMs);
  });
});

it("adds bounded, transformed context without borrowing private or idle observations", async () => {
  const spans = [span(0, "Studio", "draft"), { ...span(1, "Browser", "private"), privateBrowsing: true },
    span(2, "Bitwarden", "vault"), span(4, "Studio", "draft"), {
      kind: "hidden" as const, start: instant(5), end: instant(6), durationMs: 1000, hiddenSpanId: "hidden",
      originalStart: instant(5), originalEnd: instant(6), linkedEntryId: null, sourceAnchors: [], sourceStatus: "none" as const,
      reason: "deleted" as const, continuesBefore: false, continuesAfter: false,
    }];
  const source = "a".repeat(64);
  const event = (index: number, value: string) => ({ id: String(index), start: instant(index), end: instant(index),
    role: "overlapping" as const, data: { name: value, path: "/fixtures/Workspace/Sketch.md" } });
  const watchers = { limited: false, sources: [{ key: source, client: "Extension", type: "notes", events: [
    event(0, "Visible"), event(1, "Redacted"), event(2, "Vault"), event(3, "Between"),
    { ...event(0, "Straddles"), end: instant(2) },
    { ...event(4, "HiddenMirror"), end: instant(6) },
    ...Array.from({ length: 50 }, (_, i) => event(4, `Comment ${i} ${"word ".repeat(40)}`)),
  ] }] };
  const options = { ...base, spans, policy: { ...policy, maxPacketBytes: 4096,
    watcherChoices: [{ source, field: "path", mode: "directory" as const }] } };
  const baseline = await buildPacketPreview(options, "claude", null, 0);
  const result = await buildPacketPreview(options, "claude", null, 0, watchers);
  const json = JSON.stringify(result.packet);
  expect(json).toContain("Visible");
  expect(json).toContain("Workspace");
  expect(json).not.toMatch(/Redacted|Straddles|Between|Vault|HiddenMirror|fixtures|Sketch.md/);
  expect(result.packet.facts).toEqual(baseline.packet.facts);
  expect(result.manifest.watcherLimited).toBe(true);
  expect(result.manifest.utf8Bytes).toBe(Buffer.byteLength(json));
  expect(result.manifest.utf8Bytes).toBeLessThanOrEqual(4096);
});

it("requires a new scope for another bucket and blocks title aliases and source opt-outs", async () => {
  const source = { key: "a".repeat(64), client: "Observer", type: "notebook.page", events: [
    { id: "1", start, end: instant(1), role: "overlapping" as const,
      data: { tabTitle: "Never share", "window-title": "Never share", language: "Graphite" } },
  ] };
  const options = { ...base, spans: [span(0, "Studio", "draft")] };
  const read = (sources: (typeof source)[], current = policy) => buildPacketPreview({ ...options, policy: current }, "claude", null, 0, { limited: false, sources });
  const first = await read([source]);
  expect(JSON.stringify(first.packet)).not.toContain("Never share");
  expect(first.manifest.watcherScope).toBeTruthy();
  const legacy = { ...policy, rememberedApprovals: [{ providerId: "claude" as const, feature: "daily-brief" as const,
    policyRevision: 1, approvedAt: start }] };
  expect((await read([source], legacy)).rememberedApprovalActive).toBe(false);
  expect((await read([], legacy)).rememberedApprovalActive).toBe(true);
  const remembered = { ...policy, rememberedApprovals: legacy.rememberedApprovals.map((a) => ({ ...a, watcherScope: first.manifest.watcherScope })) };
  expect((await read([source], remembered)).rememberedApprovalActive).toBe(true);
  const second = { ...source, key: "b".repeat(64), events: source.events.map((e) => ({ ...e, data: { ...e.data, language: "Ink" } })) };
  expect((await read([source, second], remembered)).rememberedApprovalActive).toBe(false);
  for (const key of ["all", source.key]) {
    const off = await read([source], { ...policy, watcherChoices: [{ source: key, mode: "off" },
      { source: source.key, field: "language", mode: "short" }] });
    expect(off.packet.sessions[0]?.watcherContext).toBeUndefined();
  }
});
