import { describe, expect, it } from "vitest";
import { aiBriefV1Schema, briefArtifactV1Schema } from "../../src/contracts/aiBrief.ts";
import sample from "../../fixtures/contracts/ai-brief.v1.json";
import artifact from "../../fixtures/contracts/ai-artifact.v1.json";
import { parseAiPacketPreviewResponseV1 } from "../../src/contracts/aiPolicy.ts";
import { renderAiText, validateBrief } from "../../src/domain/aiGrounding.ts";
import { briefJsonSchema } from "../../src/server/ai/prompts/brief.v1.ts";
import preview from "../../fixtures/contracts/ai-packet-preview.v1.json";
import { computeActivityReport, createDefaultGlobalCategories, EMPTY_ORGANIZATION_FILTER, getLocalDayRange, reconstructEditedTimeline, reconstructObservedTimeline } from "../../src/domain/index.ts";
import { defaultAiPolicy } from "../../src/shared/aiPolicy.ts";
import { projectTimelinePacket } from "../../src/shared/aiTimeline.ts";

const { packet } = parseAiPacketPreviewResponseV1(preview);
const brief = aiBriefV1Schema.parse(sample);
describe("daily brief evidence and formatting", () => {
  it.each(["2026-03-08", "2026-11-01", "2026-03-09"])("matches Reports and lands on overnight evidence on %s", async (date) => {
    const reportingTimeZone = "America/New_York";
    const { start, end } = getLocalDayRange(date, reportingTimeZone);
    const deviceId = "example-device";
    const at = (offset: number) => new Date(Date.parse(start) + offset).toISOString();
    const events = [[-60_000, 600_000, "Editor"], [600_000, 620_001, "Chat"], [620_001, Date.parse(end) - Date.parse(start) + 1000, "Editor"]] as const;
    const captured = reconstructObservedTimeline({
      query: { kind: "half-open-range", deviceId, reportingTimeZone, start, end },
      windowEvents: events.map(([a, b, app], i) => ({ start: at(a), end: at(b), deviceId, eventId: String(i), bucketId: "window", app, title: "Example" })),
      idleEvents: [{ deviceId, eventId: "4", bucketId: "afk", start, end, status: "not-afk" }],
    });
    const categories = createDefaultGlobalCategories();
    const observed = { ...captured, spans: captured.spans.map((span) => span.kind === "active"
      ? { ...span, categoryId: categories[span.app === "Chat" ? 1 : 0]?.id } : span) };
    const edited = reconstructEditedTimeline({ deviceId, observed, entries: [{ id: "replacement", deviceId, kind: "manual",
      start: at(1_800_000), end: at(2_700_000), label: "Design sync", note: "", hiddenSpanId: null,
      sourceAnchors: [], createdAt: start, updatedAt: start }], hiddenSpans: [] });
    const policy = defaultAiPolicy();
    for (const basis of ["observed", "edited"] as const) {
      const report = computeActivityReport({ observed, edited, basis, rangeStart: start, rangeEnd: end, reportingTimeZone,
        rangeDurationMs: edited.rangeDurationMs, projects: [], categories, filter: EMPTY_ORGANIZATION_FILTER });
      const source = await projectTimelinePacket({ edited, reportingTimeZone, projects: [], categories, workBlocks: [], rules: [],
        query: { deviceId, date, feature: "daily-brief", basis, expectedRevision: 1 }, providerId: "codex", model: "default", now: 0,
        hiddenStrings: [deviceId], policy: { ...policy, fields: { ...policy.fields, clockTimes: false } } });
      expect(source.preview.packet.facts[0]?.durationMs).toBe(report.totals.totalActiveMs);
      const manual = source.preview.packet.sessions.find((s) => s.kind === "manual-entry");
      expect(manual?.label).toBe(basis === "edited" ? "Design sync" : undefined);
      expect(source.preview.packet.facts.find((f) => f.id === manual?.durationFactId)?.durationMs ?? 0).toBe(report.totals.manualEntryMs);
      expect(source.preview.packet.facts.some((fact) => fact.label === "s1 distractions" && fact.count === 1)).toBe(true);
      expect(source.anchors[0]).toEqual({ handle: "s1", start });
      expect(JSON.stringify(source.preview)).not.toContain(start);
    }
  });

  it("uses the shared formatter and refuses malformed or unsupported measurements", () => {
    expect(briefArtifactV1Schema.parse(artifact).brief).toEqual(brief);
    expect(briefArtifactV1Schema.safeParse({ ...artifact, facts: [] }).success).toBe(false);
    expect(briefArtifactV1Schema.safeParse({ ...artifact, citations: [] }).success).toBe(false);
    expect(renderAiText("From {f2} for {f4}", packet.facts)).toBe("From 09:00 for 1h");
    expect(renderAiText("{f1}", [{ id: "f1", kind: "duration", label: "Duration", durationMs: 60_019 }])).toBe("1m 19ms");
    expect(validateBrief(brief, packet)).toEqual([]);
    for (const text of ["Lost 12h", "{f999}", "{f01}", "{f4", "<b>ok</b>", "[Click](https://example.org)", "PR 123", "Only 1%", "12:30",
      "Spent twelve hours on the draft", "One hundred percent complete", "Finished three tasks", "Spent an hour", "twee uur", "zwei Stunden",
      "Worked for a couple of hours.", "Finished {f4} percent.", "Spent {f2} hours."]) {
      expect(validateBrief({ ...brief, highlights: [{ text, citations: ["s1"] }] }, packet), text).toBeNull();
    }
    const cited = { ...brief, highlights: [{ text: "Reviewed PR 123", citations: ["s1"] }] };
    expect(validateBrief(cited, { ...packet, sessions: packet.sessions.map((s) => ({ ...s, sanitizedTitles: ["PR 123 draft"] })) })).toEqual([]);
    expect(validateBrief({ ...brief, highlights: [{ text: "Finished", citations: ["b2"] }] }, packet)).toBeNull();
  });

  it("allows exact cited app and site names without accepting links or unsupported figures", () => {
    const source = { ...packet, sessions: packet.sessions.map((s) => ({ ...s, tools: [
      { kind: "app" as const, name: "iTerm2", durationFactId: "f5" },
      { kind: "site" as const, name: "studio.example", durationFactId: "f4" },
    ] })) };
    const answer = (text: string) => ({ ...brief, highlights: [{ text, citations: ["s1"] }] });
    const text = "Used iTerm2 for {f4} and checked studio.example.";
    expect(validateBrief(answer(text), source)).toEqual([]);
    expect(validateBrief(answer(text), packet)).toBeNull();
    for (const cited of ["Studio.example: review", "Checked (studio.example).", "Checked iTerm2's settings.", "Used ITERM2."]) {
      expect(validateBrief(answer(cited), source), cited).toEqual([]);
    }
    for (const invalid of ["iTerm3", "iTerm2 for 12h", "studio.example/path", "unrelated.studio.example", "https://studio.example",
      "[Open](studio.example)", "studio.example and {f999}", "(https://Studio.example).", "studio.example:8080"]) {
      expect(validateBrief(answer(invalid), source), invalid).toBeNull();
    }
  });

  it("uses disclosed notes for blockers and counted events for distractions", () => {
    const note = "Blocker: waiting on design feedback";
    const withNotes = { ...packet, sessions: packet.sessions.map((s) => ({ ...s, note })) };
    const withBlocker = { ...brief, blockerSources: ["s1"] };
    expect(validateBrief(withBlocker, packet)).toBeNull();
    expect(validateBrief(withBlocker, withNotes)).toEqual([note]);
    const callout = { ...brief, distractions: [{ text: "Brief interruptions: {f8}", citations: ["s1"] }] };
    expect(validateBrief(callout, packet)).toBeNull();
    expect(validateBrief(callout, { ...packet, facts: [...packet.facts,
      { id: "f8", label: "s1 distractions", kind: "count", count: 2 }] })).toEqual([]);
    expect(validateBrief({ ...brief, highlights: [{ text: "Worked for {f8} hours.", citations: ["s1"] }] },
      { ...packet, facts: [...packet.facts, { id: "f8", label: "s1 distractions", kind: "count", count: 2 }] })).toBeNull();
  });

  it("retains a portable closed schema for provider output while enforcing length in Zod", () => {
    expect(JSON.parse(briefJsonSchema)).toMatchObject({ type: "object", additionalProperties: false,
      required: ["highlights", "distractions", "nextFocus", "blockerSources"] });
    expect(briefJsonSchema).not.toMatch(/"(?:pattern|format|maxLength|maxItems)"/);
    expect(aiBriefV1Schema.safeParse({ ...brief, highlights: [{ text: "a".repeat(401), citations: ["s1"] }] }).success).toBe(false);
  });
});
