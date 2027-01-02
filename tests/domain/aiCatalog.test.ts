import { describe, expect, it } from "vitest";
import type { CatalogOutput } from "../../src/contracts/aiCatalog.ts";
import type { AiPacketV1 } from "../../src/contracts/index.ts";
import { catalogIssue, catalogNameKey } from "../../src/domain/aiCatalog.ts";
import type { EditedTimelineSpan } from "../../src/domain/index.ts";
import { defaultAiPolicy } from "../../src/shared/aiPolicy.ts";
import { projectPacket } from "../../src/shared/aiPreview.ts";

const MINUTE = 60_000;
const rangeStart = "2026-03-09T00:00:00.000Z";
const rangeEnd = "2026-03-10T00:00:00.000Z";
const policy = defaultAiPolicy();
const withTitles = { ...policy, fields: { ...policy.fields, windowTitles: true } };

let sequence = 0;
function capture(startIso: string, minutes: number, app: string, title: string,
  extra: Partial<Extract<EditedTimelineSpan, { kind: "active" }>> = {}): EditedTimelineSpan {
  const end = new Date(Date.parse(startIso) + minutes * MINUTE).toISOString();
  sequence += 1;
  const bounds = { start: startIso, end, durationMs: minutes * MINUTE, continuesBefore: false, continuesAfter: false };
  return {
    kind: "active", app, ...bounds,
    sources: [{ ...bounds, app, title, bucketId: "aw-watcher-window_synthetic", eventId: String(sequence),
      originalStart: startIso, originalEnd: end }],
    projectId: null, categoryId: null, projectSource: "unassigned", categorySource: "unassigned",
    ...extra,
  };
}

const at = (minute: number) => new Date(Date.parse("2026-03-09T09:00:00.000Z") + minute * MINUTE).toISOString();

async function packetFor(spans: readonly EditedTimelineSpan[], options: {
  policy?: typeof policy; hiddenStrings?: string[]; organizeFilter?: { projectId: string | null; categoryId: string | null };
  projects?: { id: string; name: string }[];
} = {}) {
  return projectPacket({
    policy: options.policy ?? policy, feature: "name-catalog", basis: "edited", rangeStart, rangeEnd,
    reportingTimeZone: "UTC", spans, workBlocks: [], hiddenStrings: options.hiddenStrings ?? [],
    projects: options.projects ?? [{ id: "proj-atlas", name: "Atlas" }], categories: [{ id: "cat-dev", name: "Development" }],
    ...(options.organizeFilter ? { organizeFilter: options.organizeFilter } : {}),
  }, "codex", "default", 0);
}

const week = () => [
  capture(at(0), 40, "Notebook", "Orbit plan (synthetic)"),
  capture(at(40), 30, "Notebook", "Orbit review (synthetic)"),
  capture(at(70), 25, "Web Browser", "Docs", { site: "docs.example.com" }),
  capture(at(95), 10, "Web Browser", "Mail", { site: "mail.example.com" }),
];

describe("name-catalog packet (#140)", () => {
  it("sends groups with labels the policy allows and no sessions, facts or durations", async () => {
    const { preview, catalogGroups } = await packetFor(week());
    const { packet, manifest } = preview;
    expect(packet.sessions).toEqual([]);
    expect(packet.facts).toEqual([]);
    // Window titles are off by default, so no title word group and no sample titles.
    expect(packet.groups).toEqual([
      { handle: "g1", kind: "app", label: "Notebook", unassigned: ["project", "category"] },
      { handle: "g2", kind: "site", label: "example.com", unassigned: ["project", "category"] },
    ]);
    expect(packet.catalog).toEqual([{ id: "p1", name: "Atlas" }, { id: "c1", name: "Development" }]);
    // The range bounds are clock times, so the manifest lists them while the policy shares clock times.
    expect(packet.range).toMatchObject({ start: rangeStart, end: rangeEnd });
    expect(manifest.disclosedFields.sort()).toEqual(["appNames", "categories", "clockTimes", "projects", "siteDomains"]);
    // Only the larger website under one registrable domain goes out, and its exact host stays local.
    expect(catalogGroups.get("g2")?.condition).toEqual({ field: "site", operator: "domain-matches", value: "docs.example.com" });
    expect(JSON.stringify(packet.groups)).not.toMatch(/docs\.|mail\./);
  });

  it("leaves the range bounds and clock times out when the policy keeps clock times local", async () => {
    const { preview } = await packetFor(week(), { policy: { ...policy, fields: { ...policy.fields, clockTimes: false } } });
    expect(preview.packet.range).not.toHaveProperty("start");
    expect(preview.packet.range).not.toHaveProperty("end");
    expect(preview.manifest.disclosedFields).not.toContain("clockTimes");
  });

  it("adds title word groups and cleaned sample titles only when titles may be shared", async () => {
    const { preview } = await packetFor(week(), { policy: withTitles });
    const orbit = preview.packet.groups?.find((group) => group.kind === "title");
    // Ties rank by key, so the Notebook app group comes first.
    expect(orbit).toEqual({ handle: "g2", kind: "title", label: "Orbit",
      titles: ["Orbit plan (synthetic)", "Orbit review (synthetic)"], unassigned: ["project", "category"] });
    expect(preview.manifest.disclosedFields).toContain("windowTitles");
  });

  it("cleans titles before grouping, so a word split out of an address can't become a label", async () => {
    const spans = [
      capture(at(0), 20, "Notebook", "Call alice@example.com re budget"),
      capture(at(20), 20, "Notebook", "Notes alice@example.com draft"),
      capture(at(40), 20, "Notebook", "Open ~/work/acme-secret/plan.ts"),
      capture(at(60), 20, "Notebook", "Close ~/work/acme-secret/plan.ts"),
    ];
    const { preview } = await packetFor(spans, { policy: withTitles });
    expect(JSON.stringify(preview.packet)).not.toMatch(/alice|acme-secret|example\.com/);
  });

  it("leaves out hidden strings, excluded apps and private browsing", async () => {
    const spans = [
      ...week(),
      capture(at(120), 30, "synthetic-host-87 Console", "Console"),
      capture(at(150), 30, "Vault", "Vault"),
      capture(at(180), 30, "Web Browser", "Private", { site: "secret.example.org", privateBrowsing: true }),
    ];
    const { preview } = await packetFor(spans, {
      hiddenStrings: ["synthetic-host-87"],
      policy: { ...policy, exclusions: [{ id: "vault", targetKind: "app", mode: "omit", pattern: "Vault" }] },
    });
    expect(JSON.stringify(preview.packet)).not.toMatch(/synthetic-host|Vault|secret/);
    expect(preview.manifest.excludedDurationMs).toBe(60 * MINUTE);
  });

  it("asks only for the kinds of items the policy shares", async () => {
    const { preview } = await packetFor(week(), { policy: { ...policy, fields: { ...policy.fields, projects: false } } });
    expect(preview.packet.groups?.map((group) => group.unassigned)).toEqual([["category"], ["category"]]);
    expect(preview.packet.catalog).toEqual([{ id: "c1", name: "Development" }]);
    const none = await packetFor(week(), { policy: { ...policy, fields: { ...policy.fields, projects: false, categories: false } } });
    expect(none.preview.packet.groups).toEqual([]);
  });

  it("follows the report filter but keeps the policy's blocked words from the whole range", async () => {
    const spans = [
      capture(at(0), 30, "Notebook", "Orbit plan", { projectId: "proj-atlas", projectSource: "manual" }),
      capture(at(30), 30, "Notebook", "Orbit review", { projectId: "proj-atlas", projectSource: "manual" }),
      capture(at(60), 45, "Team Chat", "General"),
    ];
    const { preview } = await packetFor(spans, { organizeFilter: { projectId: "proj-atlas", categoryId: null } });
    // Inside Atlas only the category is missing, and Team Chat is outside the filter.
    expect(preview.packet.groups).toEqual([{ handle: "g1", kind: "app", label: "Notebook", unassigned: ["category"] }]);
  });

  it("drops sample titles, then the smallest groups, to fit a small packet", async () => {
    const letters = "abcdefgh";
    const spans = [...letters].flatMap((letter, index) => ["alpha", "beta", "gamma"].map((word, slot) =>
      capture(at(index * 30 + slot * 10), 9 - index, `Tool ${letter}`, `${word} ${letter} ${"synthetic wording ".repeat(6)}`)));
    // The catalog may fill up to a quarter of the packet, which leaves too little room for every title.
    const projects = Array.from({ length: 30 }, (_, index) => ({ id: `proj-${String(index)}`, name: `Project ${"abcdefghijklmnopqrstuvwxyzABCD"[index] ?? ""}` }));
    const { preview } = await packetFor(spans, { projects, policy: { ...withTitles, maxPacketBytes: 4_096 } });
    expect(preview.manifest.utf8Bytes).toBeLessThanOrEqual(4_096);
    expect(preview.manifest.compactionSteps[0]).toBe("dropped-titles");
    expect(preview.packet.groups?.every((group) => group.titles === undefined)).toBe(true);
  });
});

const packet = {
  schemaVersion: 1, feature: "name-catalog", deviceLabel: "Device A", basis: "edited", reportingTimeZone: "UTC",
  range: { localDates: ["2026-03-09"] }, facts: [], sessions: [],
  catalog: [{ id: "p1", name: "Atlas" }, { id: "c1", name: "Development" }],
  groups: [
    { handle: "g1", kind: "title", label: "Orbit", titles: ["Orbit plan", "Sprint 12 review"], unassigned: ["project", "category"] },
    { handle: "g2", kind: "app", label: "Notebook", unassigned: ["category"] },
  ],
} satisfies AiPacketV1;

const name = (group: string, field: "project" | "category", value: string, rationale = "Titles in this group mention Orbit.") =>
  ({ group, field, name: value, rationale });
const check = (...suggestions: CatalogOutput["suggestions"]) => catalogIssue({ suggestions }, packet);

describe("name-catalog grounding (#140)", () => {
  it("accepts new names for sent groups and missing fields", () => {
    expect(check(name("g1", "project", "Orbit"), name("g2", "category", "Writing", "The app is Notebook."))).toBeNull();
    // Projects and categories are separate lists, so a category may share a project's name.
    expect(check(name("g1", "category", "Atlas"))).toBeNull();
  });

  it("rejects unsent groups, fields that aren't missing, repeats and shared catalog names", () => {
    expect(check(name("g3", "project", "Nova"))).toBe("catalog");
    expect(check(name("g2", "project", "Nova", "The app is Notebook."))).toBe("catalog");
    expect(check(name("g1", "project", "Orbit"), name("g1", "project", "Orbit Plan"))).toBe("catalog");
    expect(check(name("g1", "project", " atlas "))).toBe("catalog");
  });

  it("rejects invented figures, addresses and markup", () => {
    expect(check(name("g1", "project", "Orbit 2027"))).toBe("measurement");
    expect(check(name("g1", "project", "Orbit", "About three hours of Orbit titles."))).toBe("measurement");
    expect(check(name("g1", "project", "orbit@team"))).toBe("prose");
    expect(check(name("g1", "project", "Orbit", "See **Orbit** notes."))).toBe("prose");
  });

  it("compares names the way storage rejects duplicates", () => {
    expect(catalogNameKey("  Orbit Launch ")).toBe(catalogNameKey("orbit launch"));
  });
});
