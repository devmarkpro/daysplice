import { describe, expect, it } from "vitest";
import {
  buildActivityGraph,
  categoryNodeId,
  createDefaultGlobalCategories,
  dayRibbons,
  deriveActivityGraphInsights,
  detectGraphCommunities,
  projectNodeId,
  selectActivityGraphView,
  switchLinkId,
  toolNodeId,
  type ActivityGraphViewOptions,
  type ReportCoverageSpan,
  type ReportSourceInterval,
} from "../../src/domain/index.ts";
import {
  buildEditedActivityReport,
  loadDenseWeekWorkstationAlpha,
  STANDARD_TEST_CATEGORY_RULES,
} from "../helpers/reportFixtures.ts";

const DAY = "2026-03-09";

interface CaptureOptions {
  readonly id?: string;
  readonly kind?: "site" | "app" | "manual";
  readonly viaApp?: string | null;
  readonly projectId?: string | null;
  readonly categoryId?: string | null;
  readonly localDate?: string;
}

/** Builds a report interval with explicit UTC instants, so tests never read the machine clock. */
function capture(label: string, start: string, end: string, options: CaptureOptions = {}): ReportSourceInterval {
  const kind = options.kind ?? "app";
  const id = options.id ?? `${label}@${start}`;
  const startMs = Date.parse(start);
  const endMs = Date.parse(end);
  return {
    id,
    selectionKey: id,
    kind: kind === "manual" ? "manual-entry" : "active",
    entryId: kind === "manual" ? id : null,
    localDate: options.localDate ?? DAY,
    start: new Date(startMs).toISOString(),
    end: new Date(endMs).toISOString(),
    durationMs: endMs - startMs,
    label,
    attributionKind: kind === "manual" ? "unattributed" : kind,
    attributionKey: kind === "manual" ? "unattributed" : `${kind}:${label}`,
    viaApp: options.viaApp ?? null,
    projectId: options.projectId ?? null,
    categoryId: options.categoryId ?? null,
  };
}

function at(time: string): string {
  return `${DAY}T${time}Z`;
}

function unknown(start: string, end: string): ReportCoverageSpan {
  return { kind: "unknown", localDate: DAY, start, end, durationMs: Date.parse(end) - Date.parse(start) };
}

function graph(intervals: readonly ReportSourceInterval[], coverageSpans: readonly ReportCoverageSpan[] = []) {
  return buildActivityGraph({ intervals, coverageSpans, projects: [], categories: [] });
}

const EDITOR = toolNodeId("app:Editor");
const TERMINAL = toolNodeId("app:Terminal");
const CHAT = toolNodeId("app:Chat");

describe("activity graph switches", () => {
  it("counts one directed switch between directly linked captures of different tools", () => {
    const model = graph([
      capture("Terminal", at("09:10:00"), at("09:12:00")),
      capture("Editor", at("09:00:00"), at("09:10:00")),
    ]);

    expect(model.switchLinks).toHaveLength(1);
    const [link] = model.switchLinks;
    expect(link?.id).toBe(switchLinkId(EDITOR, TERMINAL));
    expect(link?.sourceId).toBe(EDITOR);
    expect(link).toMatchObject({ forwardCount: 1, backwardCount: 0, totalCount: 1 });
    expect(link?.transitions).toEqual([
      expect.objectContaining({ fromId: EDITOR, toId: TERMINAL, at: "2026-03-09T09:10:00.000Z" }),
    ]);
    const byId = new Map(model.tools.map((tool) => [tool.id, tool]));
    expect(byId.get(EDITOR)).toMatchObject({ switchesOut: 1, switchesIn: 0, partnerCount: 1 });
    expect(byId.get(TERMINAL)).toMatchObject({ switchesOut: 0, switchesIn: 1, partnerCount: 1 });
  });

  it("breaks the link across idle, unknown, hidden or filtered-out time and manual entries", () => {
    const gap = graph([
      capture("Editor", at("09:00:00"), at("09:10:00")),
      capture("Terminal", at("09:15:00"), at("09:20:00")),
    ]);
    const unknownGap = graph(
      [capture("Editor", at("09:00:00"), at("09:10:00")), capture("Terminal", at("09:10:30"), at("09:20:00"))],
      [unknown(at("09:10:00"), at("09:10:30"))],
    );
    const manual = graph([
      capture("Editor", at("09:00:00"), at("09:10:00")),
      capture("Standup", at("09:10:00"), at("09:25:00"), { kind: "manual" }),
      capture("Terminal", at("09:25:00"), at("09:30:00")),
    ]);

    expect(gap.switchLinks).toEqual([]);
    expect(unknownGap.switchLinks).toEqual([]);
    expect(manual.switchLinks).toEqual([]);
    expect(manual.totals).toMatchObject({ unattributedMs: 15 * 60_000, switchCount: 0 });
  });

  it("keeps the link across a one-millisecond watcher seam", () => {
    const model = graph(
      [
        capture("Editor", at("09:00:00.000"), at("09:10:00.000")),
        capture("Terminal", at("09:10:00.001"), at("09:20:00.000")),
      ],
      [unknown(at("09:10:00.000"), at("09:10:00.001"))],
    );

    expect(model.switchLinks.map((link) => link.id)).toEqual([switchLinkId(EDITOR, TERMINAL)]);
  });

  it("links a website to the previous tool across sub-second browser flicker", () => {
    const model = graph([
      capture("Terminal", at("09:20:00.000"), at("09:30:00.000")),
      capture("Firefox", at("09:30:00.000"), at("09:30:00.500")),
      capture("example.org", at("09:30:00.500"), at("09:40:00.000"), { kind: "site", viaApp: "Firefox" }),
    ]);
    const site = toolNodeId("site:example.org");
    const firefox = model.tools.find((tool) => tool.id === toolNodeId("app:Firefox"));

    expect(model.switchLinks.map((link) => link.id)).toEqual([switchLinkId(TERMINAL, site)]);
    expect(firefox).toMatchObject({ durationMs: 500, switchesIn: 0, switchesOut: 0, flickerOnly: true });
    expect(model.tools.find((tool) => tool.id === site)?.viaApps).toEqual(["Firefox"]);
    // The flicker keeps its time but never reads as a tool used on its own.
    expect(deriveActivityGraphInsights(model).unlinked.toolCount).toBe(0);
    const view = selectActivityGraphView(model, {
      maxTools: null,
      minSwitches: 1,
      showProjects: false,
      showCategories: false,
      hideUnlinked: false,
      focus: null,
      keepNodeId: null,
    });
    expect(view.nodes.map((node) => node.id)).toEqual([TERMINAL, site]);
  });

  it("never counts a capture split at local midnight as a switch", () => {
    const model = buildActivityGraph({
      intervals: [
        capture("Editor", "2026-03-09T22:30:00Z", "2026-03-10T00:00:00Z", { id: "a", localDate: "2026-03-09" }),
        capture("Editor", "2026-03-10T00:00:00Z", "2026-03-10T00:30:00Z", { id: "b", localDate: "2026-03-10" }),
        capture("Terminal", "2026-03-10T00:30:00Z", "2026-03-10T00:40:00Z", { id: "c", localDate: "2026-03-10" }),
      ],
      projects: [],
      categories: [],
    });

    expect(model.totals.switchCount).toBe(1);
    expect(model.tools.find((tool) => tool.id === EDITOR)?.durationMs).toBe(2 * 60 * 60_000);
  });

  it("counts a switch that lands exactly on midnight once, where day ribbons leave it out of both days", () => {
    const intervals = [
      capture("Editor", "2026-03-09T23:40:00Z", "2026-03-10T00:00:00Z", { localDate: "2026-03-09" }),
      capture("Terminal", "2026-03-10T00:00:00Z", "2026-03-10T00:20:00Z", { localDate: "2026-03-10" }),
    ];
    const model = buildActivityGraph({ intervals, projects: [], categories: [] });
    const day = (localDate: string) => ({
      localDate,
      filteredActiveMs: 0,
      shareRatio: 0,
      percent: 0,
      totalActiveMs: 0,
      idleMs: 0,
      unknownMs: 0,
      hiddenMs: 0,
    });
    const ribbons = dayRibbons(
      { reportingTimeZone: "UTC", byDay: [day("2026-03-09"), day("2026-03-10")], intervals },
      "tool",
    );

    expect(model.switchLinks).toEqual([expect.objectContaining({ forwardCount: 1, totalCount: 1 })]);
    expect(ribbons.map((row) => row.switches)).toEqual([0, 0]);
  });

  it("counts a switch once across the repeated hour when clocks fall back", () => {
    // America/New_York repeats 01:00 on 2026-11-01. 06:30Z is the second 01:30.
    const model = buildActivityGraph({
      intervals: [
        capture("Editor", "2026-11-01T05:10:00Z", "2026-11-01T06:30:00Z", { localDate: "2026-11-01" }),
        capture("Terminal", "2026-11-01T06:30:00Z", "2026-11-01T06:40:00Z", { localDate: "2026-11-01" }),
        capture("Editor", "2026-11-01T06:40:00Z", "2026-11-01T07:00:00Z", { localDate: "2026-11-01" }),
      ],
      projects: [],
      categories: [],
    });

    expect(model.switchLinks).toEqual([
      expect.objectContaining({ forwardCount: 1, backwardCount: 1, totalCount: 2 }),
    ]);
  });

  it("reconciles tool time and unattributed time with the filtered active total", () => {
    const model = graph([
      capture("Editor", at("09:00:00"), at("09:40:00")),
      capture("Lunch", at("12:00:00"), at("12:45:00"), { kind: "manual" }),
      capture("Terminal", at("13:00:00"), at("13:05:00")),
    ]);
    const toolSum = model.tools.reduce((sum, tool) => sum + tool.durationMs, 0);

    expect(toolSum + model.totals.unattributedMs).toBe(model.totals.filteredActiveMs);
    expect(model.totals).toMatchObject({ filteredActiveMs: 90 * 60_000, unattributedMs: 45 * 60_000 });
    expect(model.tools.map((tool) => tool.id)).toEqual([EDITOR, TERMINAL]);
    expect(model.tools[0]?.shareRatio).toBeCloseTo(40 / 90);
  });
});

describe("activity graph quick visits", () => {
  function visit(chatMinutes: number) {
    const chatEnd = `10:${String(20 + chatMinutes).padStart(2, "0")}:00`;
    return buildActivityGraph({
      intervals: [
        capture("Editor", at("10:00:00"), at("10:20:00")),
        capture("Chat", at("10:20:00"), at(chatEnd)),
        capture("Editor", at(chatEnd), at("10:40:00")),
      ],
      projects: [],
      categories: [],
      briefVisitMaxMs: 3 * 60_000,
    });
  }

  it("records a visit shorter than the brief threshold between two runs of the same tool", () => {
    const model = visit(2);
    const byId = new Map(model.tools.map((tool) => [tool.id, tool]));

    expect(model.quickVisits).toEqual([{ hostId: EDITOR, visitedId: CHAT, count: 1 }]);
    expect(byId.get(CHAT)?.quickVisitsReceived).toBe(1);
    expect(byId.get(EDITOR)?.quickVisitsHosted).toBe(1);
    const link = model.switchLinks[0];
    expect(link?.sourceId).toBe(CHAT);
    expect(link).toMatchObject({ quickVisitsForward: 0, quickVisitsBackward: 1, totalCount: 2 });
    expect(model.totals.quickVisitCount).toBe(1);
  });

  it("does not record a visit that reaches the threshold", () => {
    expect(visit(4).quickVisits).toEqual([]);
    expect(visit(3).quickVisits).toEqual([]);
  });
});

describe("activity graph organization", () => {
  it("links tools to projects and categories by assigned time and counts manual time on the nodes", () => {
    const model = buildActivityGraph({
      intervals: [
        capture("Editor", at("09:00:00"), at("09:30:00"), { projectId: "atlas", categoryId: "dev" }),
        capture("Editor", at("09:30:00"), at("09:40:00")),
        capture("Planning", at("10:00:00"), at("10:20:00"), { kind: "manual", projectId: "atlas" }),
      ],
      projects: [{ id: "atlas", name: "Atlas", color: "teal", archivedAt: null }],
      categories: [{ id: "dev", name: "Development", color: "sky", archivedAt: "2026-01-01T00:00:00Z" }],
    });

    expect(model.projects).toEqual([
      expect.objectContaining({
        id: projectNodeId("atlas"),
        label: "Atlas",
        color: "teal",
        durationMs: 50 * 60_000,
        toolDurationMs: 30 * 60_000,
      }),
    ]);
    expect(model.categories[0]).toMatchObject({
      id: categoryNodeId("dev"),
      label: "Development (Archived)",
      archived: true,
      durationMs: 30 * 60_000,
    });
    expect(model.projectLinks).toEqual([
      expect.objectContaining({ sourceId: EDITOR, targetId: projectNodeId("atlas"), durationMs: 30 * 60_000 }),
    ]);
    expect(model.categoryLinks).toHaveLength(1);
    const editor = model.tools[0];
    expect(editor?.categoryMix).toEqual([
      { id: "dev", durationMs: 30 * 60_000 },
      { id: null, durationMs: 10 * 60_000 },
    ]);
    expect(editor?.dominantCategoryId).toBe("dev");
  });

  it("labels a project that is missing from the catalog", () => {
    const model = buildActivityGraph({
      intervals: [capture("Editor", at("09:00:00"), at("09:30:00"), { projectId: "gone" })],
      projects: [],
      categories: [],
    });

    expect(model.projects[0]).toMatchObject({ label: "Unknown project", color: "slate", archived: false });
  });
});

/** Alternates between tools in each list so both sets are tightly connected. */
function alternating(labels: readonly string[], startMinute: number, rounds: number): ReportSourceInterval[] {
  const intervals: ReportSourceInterval[] = [];
  let minute = startMinute;
  for (let round = 0; round < rounds; round += 1) {
    for (const label of labels) {
      const start = `2026-03-09T${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:00Z`;
      minute += 5;
      const end = `2026-03-09T${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:00Z`;
      intervals.push(capture(label, start, end));
    }
  }
  return intervals;
}

describe("activity graph groups", () => {
  const intervals = [
    ...alternating(["Editor", "Terminal", "Docs"], 8 * 60, 4),
    // A single bridge from Docs (end of the first block) into Chat.
    ...alternating(["Chat", "Mail", "Calendar"], 9 * 60, 4),
  ];

  it("separates two tightly connected sets joined by one switch", () => {
    const model = graph(intervals);

    expect(model.groups).toHaveLength(2);
    const members = model.groups.map((group) => [...group.toolIds].sort());
    expect(members).toContainEqual([toolNodeId("app:Docs"), EDITOR, TERMINAL].sort());
    expect(members).toContainEqual([toolNodeId("app:Calendar"), CHAT, toolNodeId("app:Mail")].sort());
    expect(model.groups.every((group) => group.externalSwitches === 1)).toBe(true);
  });

  it("returns the same groups every time for the same report", () => {
    expect(graph(intervals).groups).toEqual(graph([...intervals].reverse()).groups);
  });

  it("detects communities deterministically from weighted edges", () => {
    const edges = [
      { a: "a", b: "b", weight: 5 },
      { a: "b", b: "c", weight: 5 },
      { a: "a", b: "c", weight: 5 },
      { a: "c", b: "d", weight: 1 },
      { a: "d", b: "e", weight: 5 },
      { a: "e", b: "f", weight: 5 },
      { a: "d", b: "f", weight: 5 },
    ];
    const communities = detectGraphCommunities(["a", "b", "c", "d", "e", "f"], edges);

    expect([...communities.values()]).toEqual([0, 0, 0, 1, 1, 1]);
    expect(detectGraphCommunities(["x", "y"], [])).toEqual(new Map([["x", 0], ["y", 1]]));
  });
});

describe("activity graph insights", () => {
  it("cites connected tools, frequent pairs, unlinked tools and unassigned neighbors", () => {
    const model = buildActivityGraph({
      intervals: [
        ...alternating(["Editor", "Terminal"], 8 * 60, 3),
        capture("Editor", at("08:30:00"), at("08:40:00"), { id: "hub-1" }),
        capture("design.example", at("08:40:00"), at("08:45:00"), { kind: "site" }),
        capture("Editor", at("08:45:00"), at("08:50:00"), { id: "hub-2", categoryId: "dev" }),
        capture("design.example", at("08:50:00"), at("08:55:00"), { kind: "site", id: "site-2" }),
        capture("Editor", at("08:55:00"), at("09:30:00"), { id: "hub-3", categoryId: "dev" }),
        capture("Notes", at("11:00:00"), at("11:20:00")),
      ],
      projects: [],
      categories: [{ id: "dev", name: "Development", color: "teal", archivedAt: null }],
    });
    const insights = deriveActivityGraphInsights(model);
    const site = toolNodeId("site:design.example");

    // Six Editor/Terminal switches, including Terminal into the next Editor capture, plus four with the site.
    expect(insights.hubs).toEqual([{ toolId: EDITOR, partnerCount: 2, switchCount: 10 }]);
    expect(insights.frequentPairs[0]?.id).toBe(switchLinkId(EDITOR, TERMINAL));
    expect(insights.unlinked).toEqual({
      toolCount: 1,
      durationMs: 20 * 60_000,
      toolIds: [toolNodeId("app:Notes")],
    });
    // Editor spends most of its time in Development, so both unassigned partners point there.
    expect(insights.unassignedBesideCategory).toEqual([
      { toolId: TERMINAL, unassignedShare: 1, categoryId: "dev", categorySwitches: 6, switchCount: 6 },
      { toolId: site, unassignedShare: 1, categoryId: "dev", categorySwitches: 4, switchCount: 4 },
    ]);
  });
});

describe("activity graph view", () => {
  const model = graph([
    ...alternating(["Editor", "Terminal", "Docs"], 8 * 60, 2),
    capture("Chat", at("10:00:00"), at("10:01:00")),
    capture("Mail", at("10:01:00"), at("10:02:00")),
    capture("Notes", at("11:00:00"), at("11:01:00")),
  ]);
  const base: ActivityGraphViewOptions = {
    maxTools: null,
    minSwitches: 1,
    showProjects: false,
    showCategories: false,
    hideUnlinked: false,
    focus: null,
    keepNodeId: null,
  };

  it("keeps the longest tools and reports what the limits leave out", () => {
    const view = selectActivityGraphView(model, { ...base, maxTools: 3 });

    // The three alternating tools tie at ten minutes, so the node id breaks the tie.
    expect(view.nodes.map((node) => node.id)).toEqual([toolNodeId("app:Docs"), EDITOR, TERMINAL]);
    expect(view.hidden).toEqual({ toolCount: 3, toolDurationMs: 3 * 60_000, switchLinkCount: 1 });
  });

  it("limits a dense week of 120 tools to the 50 longest and the chosen minimum", () => {
    // Tool n lasts n minutes, and each adjacent pair switches n % 5 + 1 times.
    const intervals: ReportSourceInterval[] = [];
    let cursor = Date.parse("2026-03-09T00:00:00Z");
    for (let n = 1; n <= 120; n += 1) {
      const switches = (n % 5) + 1;
      const pieceMs = Math.floor((n * 60_000) / switches);
      for (let round = 0; round < switches; round += 1) {
        for (const label of [`Tool ${String(n).padStart(3, "0")}`, `Tool ${String((n % 120) + 1).padStart(3, "0")}`]) {
          intervals.push(capture(label, new Date(cursor).toISOString(), new Date(cursor + pieceMs).toISOString(), { id: `${label}-${String(cursor)}` }));
          cursor += pieceMs;
        }
      }
      cursor += 10 * 60_000;
    }
    const dense = graph(intervals);
    const kept = toolNodeId("app:Tool 001");
    const view = selectActivityGraphView(dense, { ...base, maxTools: 50, minSwitches: 3, keepNodeId: kept });
    const tools = view.nodes.filter((node) => node.kind === "tool");

    expect(dense.tools).toHaveLength(120);
    expect(tools).toHaveLength(50);
    expect(tools.map((node) => node.id)).toContain(kept);
    expect(view.switchLinks.every((link) => link.totalCount >= 3)).toBe(true);
    expect(view.hidden.toolCount).toBe(70);
    expect(view.hidden.toolDurationMs).toBe(
      dense.tools.filter((tool) => !tools.includes(tool)).reduce((sum, tool) => sum + tool.durationMs, 0),
    );
  });

  it("keeps the selected tool visible inside the cap", () => {
    const view = selectActivityGraphView(model, { ...base, maxTools: 2, keepNodeId: CHAT });

    expect(view.nodes.map((node) => node.id)).toEqual([toolNodeId("app:Docs"), CHAT]);
  });

  it("drops weak links and, on request, tools left without a visible link", () => {
    const strong = selectActivityGraphView(model, { ...base, minSwitches: 2 });
    const linkedOnly = selectActivityGraphView(model, { ...base, minSwitches: 2, hideUnlinked: true });

    expect(strong.switchLinks.every((link) => link.totalCount >= 2)).toBe(true);
    expect(strong.nodes).toHaveLength(6);
    expect(linkedOnly.nodes.map((node) => node.id).sort()).toEqual(
      [toolNodeId("app:Docs"), EDITOR, TERMINAL].sort(),
    );
  });

  it("keeps a selected tool visible when only linked tools are shown", () => {
    const view = selectActivityGraphView(model, { ...base, minSwitches: 2, hideUnlinked: true, keepNodeId: toolNodeId("app:Notes") });

    expect(view.nodes.map((node) => node.id)).toContain(toolNodeId("app:Notes"));
    expect(view.nodes.map((node) => node.id)).not.toContain(CHAT);
  });

  it("limits the local graph to the chosen number of steps", () => {
    const chain = graph([
      capture("A", at("09:00:00"), at("09:10:00")),
      capture("B", at("09:10:00"), at("09:20:00")),
      capture("C", at("09:20:00"), at("09:30:00")),
      capture("D", at("09:30:00"), at("09:40:00")),
    ]);
    const a = toolNodeId("app:A");
    const oneStep = selectActivityGraphView(chain, { ...base, focus: { nodeId: a, depth: 1 } });
    const twoSteps = selectActivityGraphView(chain, { ...base, focus: { nodeId: a, depth: 2 } });

    expect(oneStep.nodes.map((node) => node.id)).toEqual([a, toolNodeId("app:B")]);
    expect(twoSteps.nodes).toHaveLength(3);
    expect(twoSteps.focusNodeId).toBe(a);
  });

  it("adds project nodes for visible tools and ignores a focus on a hidden layer", () => {
    const organized = buildActivityGraph({
      intervals: [
        capture("Editor", at("09:00:00"), at("09:10:00"), { projectId: "atlas" }),
        capture("Terminal", at("09:10:00"), at("09:20:00")),
      ],
      projects: [{ id: "atlas", name: "Atlas", color: "teal", archivedAt: null }],
      categories: [],
    });
    const withProjects = selectActivityGraphView(organized, { ...base, showProjects: true });
    const hiddenFocus = selectActivityGraphView(organized, {
      ...base,
      focus: { nodeId: projectNodeId("atlas"), depth: 1 },
    });

    expect(withProjects.nodes.map((node) => node.id)).toContain(projectNodeId("atlas"));
    expect(withProjects.assignmentLinks).toHaveLength(1);
    expect(hiddenFocus.focusNodeId).toBeNull();
    expect(hiddenFocus.nodes).toHaveLength(2);
  });

  it("keeps a selected category visible when the cap hides every tool assigned to it", () => {
    const organized = buildActivityGraph({
      intervals: [
        capture("Editor", at("09:00:00"), at("09:30:00")),
        capture("Chat", at("09:30:00"), at("09:40:00"), { categoryId: "talk" }),
      ],
      projects: [],
      categories: [{ id: "talk", name: "Communication", color: "amber", archivedAt: null }],
    });
    const talk = categoryNodeId("talk");
    const kept = selectActivityGraphView(organized, { ...base, maxTools: 1, showCategories: true, keepNodeId: talk });
    const layerOff = selectActivityGraphView(organized, { ...base, maxTools: 1, keepNodeId: talk });

    expect(kept.nodes.map((node) => node.id)).toEqual([EDITOR, talk]);
    expect(kept.assignmentLinks).toEqual([]);
    expect(layerOff.nodes.map((node) => node.id)).toEqual([EDITOR]);
  });
});

describe("activity graph and report totals", () => {
  it("matches the report's filtered and unattributed totals for the synthetic dense week", () => {
    const { device, windowEvents, idleEvents } = loadDenseWeekWorkstationAlpha();
    const categories = createDefaultGlobalCategories();
    const report = buildEditedActivityReport({
      query: {
        kind: "half-open-range",
        deviceId: device.deviceId,
        start: "2026-03-09T00:00:00.000Z",
        end: "2026-03-16T00:00:00.000Z",
        reportingTimeZone: "UTC",
      },
      windowEvents,
      idleEvents,
      rules: STANDARD_TEST_CATEGORY_RULES,
      categories,
    });
    const model = buildActivityGraph({
      intervals: report.intervals,
      coverageSpans: report.coverageSpans,
      projects: [],
      categories,
    });

    expect(model.totals.filteredActiveMs).toBe(report.totals.filteredActiveMs);
    expect(model.totals.unattributedMs).toBe(report.totals.unattributedMs);
    expect(model.tools.length).toBeGreaterThan(1);
    for (const tool of model.tools) {
      const row = report.byAttribution.find((candidate) => candidate.key === tool.attributionKey);
      expect(row?.durationMs, tool.label).toBe(tool.durationMs);
    }
  });
});
