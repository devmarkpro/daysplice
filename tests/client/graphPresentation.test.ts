import { describe, expect, it } from "vitest";
import {
  DEFAULT_ACTIVITY_GRAPH_UI_STATE,
  nodeColorVar,
  nodeDiameter,
  organizationIndex,
  resolveColorBy,
} from "../../src/client/reports/graph/graphPresentation.ts";
import { buildActivityGraph, type ReportSourceInterval } from "../../src/domain/index.ts";

function capture(label: string, start: string, end: string, categoryId: string | null): ReportSourceInterval {
  const id = `${label}@${start}`;
  return {
    id,
    selectionKey: id,
    kind: "active",
    entryId: null,
    localDate: "2026-03-09",
    start,
    end,
    durationMs: Date.parse(end) - Date.parse(start),
    label,
    attributionKind: "app",
    attributionKey: `app:${label}`,
    viaApp: null,
    projectId: null,
    categoryId,
  };
}

const categories = [
  { id: "dev", name: "Development", color: "teal" as const, archivedAt: null },
  { id: "research", name: "Research", color: "violet" as const, archivedAt: null },
];

describe("graph presentation", () => {
  it("starts colored by tool when the whole report is unassigned", () => {
    const unassigned = buildActivityGraph({
      intervals: [capture("Editor", "2026-03-09T09:00:00Z", "2026-03-09T09:10:00Z", null)],
      projects: [],
      categories,
    });
    const classified = buildActivityGraph({
      intervals: [capture("Editor", "2026-03-09T09:00:00Z", "2026-03-09T09:10:00Z", "dev")],
      projects: [],
      categories,
    });

    expect(resolveColorBy(DEFAULT_ACTIVITY_GRAPH_UI_STATE, unassigned)).toBe("tool");
    expect(resolveColorBy(DEFAULT_ACTIVITY_GRAPH_UI_STATE, classified)).toBe("category");
    expect(resolveColorBy({ ...DEFAULT_ACTIVITY_GRAPH_UI_STATE, colorBy: "project" }, unassigned)).toBe("project");
  });

  it("colors a mixed tool by the category with most of its time", () => {
    const model = buildActivityGraph({
      intervals: [
        capture("Editor", "2026-03-09T09:00:00Z", "2026-03-09T09:40:00Z", "dev"),
        capture("Editor", "2026-03-09T09:40:00Z", "2026-03-09T09:50:00Z", "research"),
        capture("Notes", "2026-03-09T11:00:00Z", "2026-03-09T11:05:00Z", null),
      ],
      projects: [],
      categories,
    });
    const index = organizationIndex(model);
    const [editor, notes] = model.tools;
    if (editor === undefined || notes === undefined) throw new Error("expected two tools");

    expect(nodeColorVar(editor, "category", index)).toBe("--ds-color-teal");
    expect(nodeColorVar(notes, "category", index)).toBe("--ds-category-unassigned");
    expect(nodeColorVar(editor, "group", index)).toBe("--ds-category-unassigned");
    expect(nodeColorVar(editor, "tool", index)).toMatch(/^--ds-tool-/);
  });

  it("sizes nodes by the square root of time within the token range", () => {
    const range = { min: 10, max: 48 };

    expect(nodeDiameter(100, 100, range)).toBe(48);
    // A quarter of the time gets a quarter of the area, so half the diameter.
    expect(nodeDiameter(25, 100, range)).toBe(24);
    // The minimum keeps short tools visible.
    expect(nodeDiameter(1, 100, range)).toBe(10);
    expect(nodeDiameter(0, 100, range)).toBe(10);
    expect(nodeDiameter(5, 0, range)).toBe(10);
  });
});
