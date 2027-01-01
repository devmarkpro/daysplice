import { describe, expect, it } from "vitest";
import {
  computeActivityReport,
  EMPTY_ORGANIZATION_FILTER,
  organizeUnassignedTime,
  type EditedTimelineSpan,
} from "../../src/domain/index.ts";

const MINUTE = 60_000;
const at = (iso: string) => Date.parse(iso);
const toIso = (ms: number) => new Date(ms).toISOString();

interface Slice {
  readonly title: string;
  readonly minutes: number;
}

let sequence = 0;
function capture(
  startIso: string,
  app: string,
  slices: readonly Slice[],
  extra: Partial<Extract<EditedTimelineSpan, { kind: "active" }>> = {},
): Extract<EditedTimelineSpan, { kind: "active" }> {
  const startMs = at(startIso);
  let cursor = startMs;
  const sources = slices.map(({ title, minutes }) => {
    const from = cursor;
    cursor += minutes * MINUTE;
    sequence += 1;
    return {
      eventId: `event-${String(sequence)}`,
      bucketId: "aw-watcher-window_synthetic",
      app,
      title,
      start: toIso(from),
      end: toIso(cursor),
      durationMs: cursor - from,
      originalStart: toIso(from),
      originalEnd: toIso(cursor),
      continuesBefore: false,
      continuesAfter: false,
    };
  });
  return {
    kind: "active",
    start: toIso(startMs),
    end: toIso(cursor),
    durationMs: cursor - startMs,
    app,
    continuesBefore: false,
    continuesAfter: false,
    sources,
    projectId: null,
    categoryId: null,
    projectSource: "unassigned",
    categorySource: "unassigned",
    ...extra,
  };
}

const keys = (spans: readonly EditedTimelineSpan[]) =>
  organizeUnassignedTime(spans).groups.map((group) => `${group.key}=${String(group.durationMs / MINUTE)}`);

describe("organize unassigned time (#139)", () => {
  it("matches the Reports totals for organized and unassigned time", () => {
    const spans: EditedTimelineSpan[] = [
      capture("2026-03-09T09:00:00Z", "Code Studio", [{ title: "meridian — api.ts", minutes: 30 }], {
        projectId: "proj-meridian",
        categoryId: "cat-dev",
        projectSource: "rule",
        categorySource: "rule",
      }),
      capture("2026-03-09T09:30:00Z", "Code Studio", [{ title: "meridian — ui.ts", minutes: 20 }], {
        projectId: "proj-meridian",
        projectSource: "rule",
      }),
      capture("2026-03-09T09:50:00Z", "Terminal", [{ title: "foundry build", minutes: 10 }]),
    ];
    const { coverage } = organizeUnassignedTime(spans);
    const totals = { activeMs: 60 * MINUTE, idleMs: 0, unknownMs: 0 };
    const report = computeActivityReport({
      basis: "edited",
      reportingTimeZone: "UTC",
      rangeStart: "2026-03-09T00:00:00.000Z",
      rangeEnd: "2026-03-10T00:00:00.000Z",
      rangeDurationMs: 24 * 60 * MINUTE,
      observed: { spans: [], totals },
      edited: { spans, totals } as unknown as Parameters<typeof computeActivityReport>[0]["edited"],
      projects: [],
      categories: [],
      filter: EMPTY_ORGANIZATION_FILTER,
    });
    expect(coverage).toEqual({
      activeMs: 60 * MINUTE,
      organizedMs: 30 * MINUTE,
      unassignedMs: 30 * MINUTE,
      ruleReadyMs: 30 * MINUTE,
    });
    expect(coverage.unassignedMs).toBe(report.totals.unassignedAnyMs);
  });

  it("ranks apps, websites and repeated title words without counting a capture twice in a group", () => {
    const spans = [
      capture("2026-03-09T09:00:00Z", "Code Studio", [
        { title: "Meridian — api.ts — Meridian", minutes: 40 },
        { title: "Foundry — build.ts", minutes: 10 },
      ]),
      capture("2026-03-09T10:00:00Z", "Terminal", [{ title: "~/src/meridian", minutes: 15 }]),
      capture("2026-03-09T10:15:00Z", "Web Browser", [{ title: "Pull request · Meridian", minutes: 20 }], {
        site: "git.example.test",
        url: "https://git.example.test/org/meridian/pull/7",
      }),
    ];
    // "Foundry", "api" and "pull" each appear in one title only, so they don't name a group.
    expect(keys(spans)).toEqual([
      "title:meridian=75",
      "app:code studio=50",
      "site:git.example.test=20",
      "app:terminal=15",
    ]);
    const meridian = organizeUnassignedTime(spans).groups[0];
    expect(meridian?.condition).toEqual({ field: "title", operator: "contains", value: "Meridian" });
    expect(meridian?.captureCount).toBe(3);
    expect(meridian?.samples.map((sample) => sample.durationMs / MINUTE)).toEqual([40, 20, 15]);
  });

  it("measures a title group with the rule engine, so a word inside a longer word still counts", () => {
    const spans = [
      capture("2026-03-09T09:00:00Z", "Notebook", [{ title: "Atlas planning", minutes: 10 }]),
      capture("2026-03-09T09:10:00Z", "Notebook", [{ title: "Atlas roadmap", minutes: 4 }]),
      capture("2026-03-09T09:14:00Z", "Notebook", [{ title: "Atlassian board", minutes: 5 }]),
    ];
    const atlas = organizeUnassignedTime(spans).groups.find((group) => group.key === "title:atlas");
    // The dry run of "title contains Atlas" also matches Atlassian, so the group says so up front.
    expect(atlas?.durationMs).toBe(19 * MINUTE);
    expect(atlas?.captureCount).toBe(3);
  });

  it("drops a title word that the rule mostly matches inside longer words", () => {
    const spans = [
      capture("2026-03-09T09:00:00Z", "Notebook", [{ title: "Nova plan", minutes: 5 }]),
      capture("2026-03-09T09:05:00Z", "Notebook", [{ title: "Nova sync", minutes: 5 }]),
      capture("2026-03-09T09:10:00Z", "Notebook", [{ title: "Novalink board", minutes: 60 }]),
      capture("2026-03-09T10:10:00Z", "Notebook", [{ title: "Novalink roadmap", minutes: 30 }]),
    ];
    // "Title contains Nova" would match 100 minutes, but only 10 of them say "Nova" on its own.
    expect(keys(spans)).toEqual(["app:notebook=100", "title:novalink=90"]);
  });

  it("leaves out manual clears, private browsing and words that describe everything", () => {
    const spans = [
      capture("2026-03-09T09:00:00Z", "Code Studio", [{ title: "Orbit draft (synthetic)", minutes: 30 }], {
        projectSource: "manual",
        categorySource: "manual",
      }),
      capture("2026-03-09T09:30:00Z", "Web Browser", [{ title: "Orbit docs (synthetic)", minutes: 30 }], {
        site: "docs.example.test",
        privateBrowsing: true,
      }),
      capture("2026-03-09T10:00:00Z", "Terminal", [{ title: "Foundry deploy (synthetic)", minutes: 5 }]),
      capture("2026-03-09T10:05:00Z", "Notebook", [{ title: "Foundry notes (synthetic)", minutes: 10 }]),
    ];
    const result = organizeUnassignedTime(spans);
    expect(result.coverage.unassignedMs).toBe(75 * MINUTE);
    expect(result.coverage.ruleReadyMs).toBe(15 * MINUTE);
    // "synthetic" is a stopword, and "Orbit" only appears in time a rule may not change.
    expect(result.groups.map((group) => group.key)).toEqual(["title:foundry", "app:notebook", "app:terminal"]);
  });

  it("counts only the missing field and keeps explicit assignments out", () => {
    const spans = [
      capture("2026-03-09T09:00:00Z", "Code Studio", [{ title: "Meridian api", minutes: 20 }], {
        projectId: "proj-meridian",
        projectSource: "manual",
      }),
      capture("2026-03-09T09:20:00Z", "Code Studio", [{ title: "Meridian ui", minutes: 10 }]),
    ];
    const meridian = organizeUnassignedTime(spans).groups.find((group) => group.key === "title:meridian");
    expect(meridian?.durationMs).toBe(30 * MINUTE);
    expect(meridian?.missingProjectMs).toBe(10 * MINUTE);
    expect(meridian?.missingCategoryMs).toBe(30 * MINUTE);
  });

  it("keeps exact time across midnight and a daylight-saving change", () => {
    // Europe/Amsterdam falls back on 2026-10-25, so local 02:00 to 03:00 happens twice.
    const spans = [
      capture("2026-10-24T21:50:00Z", "Code Studio", [{ title: "Meridian night", minutes: 30 }]),
      capture("2026-10-25T00:30:00Z", "Code Studio", [{ title: "Meridian repeated hour", minutes: 60 }]),
      capture("2026-10-25T01:30:00Z", "Code Studio", [{ title: "Meridian after", minutes: 30 }]),
    ];
    const meridian = organizeUnassignedTime(spans).groups.find((group) => group.key === "title:meridian");
    expect(meridian?.durationMs).toBe(120 * MINUTE);
    expect(organizeUnassignedTime(spans).coverage.ruleReadyMs).toBe(120 * MINUTE);
  });

  it("clips sources to a span that an edit trimmed", () => {
    const span = capture("2026-03-09T09:00:00Z", "Code Studio", [{ title: "Meridian api", minutes: 60 }]);
    const trimmed = { ...span, end: "2026-03-09T09:20:00.000Z", durationMs: 20 * MINUTE };
    const studio = organizeUnassignedTime([trimmed]).groups.find((group) => group.key === "app:code studio");
    expect(studio?.durationMs).toBe(20 * MINUTE);
    expect(studio?.samples[0]?.end).toBe("2026-03-09T09:20:00.000Z");
  });

  it("skips a word that appears in nearly every title, such as a browser profile", () => {
    const spans = Array.from({ length: 12 }, (_, index) =>
      capture(`2026-03-09T${String(index + 8).padStart(2, "0")}:00:00Z`, "Web Browser", [
        { title: `${index % 2 === 0 ? "Meridian" : "Foundry"} ${String(index)} — Personal`, minutes: 5 },
      ]),
    );
    expect(organizeUnassignedTime(spans).groups.map((group) => group.key)).toEqual([
      "app:web browser",
      "title:foundry",
      "title:meridian",
    ]);
  });

  it("drops a title word that only repeats a larger title word, but keeps one with its own time", () => {
    const spans = [
      capture("2026-03-09T09:00:00Z", "Design Canvas", [{ title: "Orbit - Empty States", minutes: 20 }]),
      capture("2026-03-09T09:20:00Z", "Design Canvas", [{ title: "Orbit - Error States", minutes: 10 }]),
      capture("2026-03-09T09:30:00Z", "Design Canvas", [{ title: "Orbit - Onboarding", minutes: 30 }]),
      capture("2026-03-09T10:00:00Z", "Notebook", [{ title: "Orbit review", minutes: 5 }]),
      capture("2026-03-09T10:05:00Z", "Notebook", [{ title: "Beacon review", minutes: 5 }]),
    ];
    // "States" would assign time the Orbit rule already covers. "Review" is a stopword.
    expect(keys(spans)).toEqual(["title:orbit=65", "app:design canvas=60", "app:notebook=10"]);
    const withOwnTime = [
      ...spans,
      capture("2026-03-09T11:00:00Z", "Notebook", [{ title: "Onboarding checklist", minutes: 40 }]),
    ];
    // Most of "Onboarding" happens outside Orbit titles, so it stays a group of its own.
    expect(keys(withOwnTime)).toContain("title:onboarding=70");
  });

  it("groups apps that differ only in case, as a rule compares them", () => {
    const spans = [
      capture("2026-03-09T09:00:00Z", "Notebook", [{ title: "a", minutes: 0.5 }]),
      capture("2026-03-09T09:01:00Z", "notebook", [{ title: "b", minutes: 0.25 }]),
      capture("2026-03-09T09:02:00Z", "Notebook", [{ title: "c", minutes: 0.5 }]),
    ];
    // Each spelling alone is under a minute, but "App equals Notebook" matches all 75 seconds.
    const [group] = organizeUnassignedTime(spans).groups;
    expect(group?.key).toBe("app:notebook");
    expect(group?.label).toBe("Notebook");
    expect(group?.durationMs).toBe(75_000);
  });

  it("names a website with a port or an IPv6 address by an exact match, and a hostname by its domain", () => {
    const visit = (startIso: string, site: string, minutes: number) =>
      capture(startIso, "Web Browser", [{ title: "", minutes }], { site });
    const groups = organizeUnassignedTime([
      visit("2026-03-09T09:00:00Z", "localhost:5173", 10),
      visit("2026-03-09T09:10:00Z", "[2001:db8::1]:8443", 6),
      visit("2026-03-09T09:20:00Z", "docs.example.test", 4),
    ]).groups;
    expect(groups.map((group) => [group.condition.operator, group.condition.value, group.durationMs / MINUTE])).toEqual([
      ["equals", "localhost:5173", 10],
      ["equals", "[2001:db8::1]:8443", 6],
      ["domain-matches", "docs.example.test", 4],
    ]);
  });

  it("drops small groups and caps the list", () => {
    const spans = Array.from({ length: 20 }, (_, index) =>
      capture(`2026-03-09T${String(index).padStart(2, "0")}:00:00Z`, `Tool ${String(index)}`, [
        { title: "x", minutes: index + 1 },
      ]),
    );
    const result = organizeUnassignedTime(spans, { maxGroups: 5, minGroupMs: 3 * MINUTE });
    expect(result.groups.map((group) => group.label)).toEqual(["Tool 19", "Tool 18", "Tool 17", "Tool 16", "Tool 15"]);
    expect(organizeUnassignedTime(spans, { minGroupMs: 18 * MINUTE }).groups).toHaveLength(3);
  });
});
