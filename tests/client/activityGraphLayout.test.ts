import { describe, expect, it } from "vitest";
import { alignLongestAxis, computeActivityGraphLayout } from "../../src/client/reports/graph/activityGraphLayout.ts";

const nodes = ["editor", "terminal", "docs", "chat", "mail", "notes"].map((id, index) => ({ id, radius: 6 + index }));
const links = [
  { sourceId: "editor", targetId: "terminal", strength: 1 },
  { sourceId: "editor", targetId: "docs", strength: 0.6 },
  { sourceId: "terminal", targetId: "docs", strength: 0.4 },
  { sourceId: "chat", targetId: "mail", strength: 0.8 },
  { sourceId: "docs", targetId: "chat", strength: 0.2 },
];

function distance(a: { x: number; y: number } | undefined, b: { x: number; y: number } | undefined): number {
  if (a === undefined || b === undefined) return Number.NaN;
  return Math.hypot(a.x - b.x, a.y - b.y);
}

describe("activity graph layout", () => {
  it("returns the same positions for the same nodes and links", () => {
    const first = computeActivityGraphLayout(nodes, links, new Map(), 1.6);
    const second = computeActivityGraphLayout(nodes, links, new Map(), 1.6);

    expect([...second.entries()]).toEqual([...first.entries()]);
    expect(first.size).toBe(nodes.length);
  });

  it("keeps nodes apart and strongly linked tools closer than weakly linked ones", () => {
    const layout = computeActivityGraphLayout(nodes, links, new Map(), 1.6);
    const ids = nodes.map((node) => node.id);
    for (const [index, a] of ids.entries()) {
      for (const b of ids.slice(index + 1)) {
        expect(distance(layout.get(a), layout.get(b))).toBeGreaterThan(8);
      }
    }
    expect(distance(layout.get("editor"), layout.get("terminal"))).toBeLessThan(
      distance(layout.get("docs"), layout.get("chat")),
    );
  });

  it("keeps surviving nodes near their previous positions when a node is added", () => {
    const before = computeActivityGraphLayout(nodes, links, new Map(), 1.6);
    const grown = [...nodes, { id: "calendar", radius: 6 }];
    const after = computeActivityGraphLayout(
      grown,
      [...links, { sourceId: "calendar", targetId: "mail", strength: 0.5 }],
      before,
      1.6,
    );

    for (const node of nodes) {
      expect(distance(before.get(node.id), after.get(node.id))).toBeLessThan(60);
    }
    expect(after.has("calendar")).toBe(true);
  });

  it("turns a fresh layout so its widest spread follows the longer side of the frame", () => {
    const vertical = [
      { x: 0, y: -100 },
      { x: 5, y: 0 },
      { x: 0, y: 100 },
    ];
    const wide = alignLongestAxis(vertical, 1.6);
    const tall = alignLongestAxis(vertical, 0.8);
    const spread = (points: readonly { x: number; y: number }[], axis: "x" | "y") =>
      Math.max(...points.map((point) => point[axis])) - Math.min(...points.map((point) => point[axis]));

    expect(spread(wide, "x")).toBeGreaterThan(spread(wide, "y"));
    expect(spread(tall, "y")).toBeGreaterThan(spread(tall, "x"));
    // A rotation keeps every distance.
    expect(distance(wide[0], wide[2])).toBeCloseTo(200);
  });

  it("lays out the 400-tool cap with finite, distinct positions", () => {
    const many = Array.from({ length: 400 }, (_, index) => ({ id: `tool-${String(index)}`, radius: 5 + (index % 20) }));
    const chain = many.slice(1).map((node, index) => ({
      sourceId: many[index]?.id ?? node.id,
      targetId: node.id,
      strength: (index % 10) / 10,
    }));
    const layout = computeActivityGraphLayout(many, chain, new Map(), 1.6);
    const points = [...layout.values()];

    expect(points).toHaveLength(400);
    expect(points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))).toBe(true);
    expect(new Set(points.map((point) => `${String(point.x)},${String(point.y)}`)).size).toBe(400);
  });

  it("returns an empty layout for an empty graph", () => {
    expect(computeActivityGraphLayout([], []).size).toBe(0);
  });
});
