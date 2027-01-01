import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";

export interface GraphLayoutNode {
  readonly id: string;
  readonly radius: number;
}

export interface GraphLayoutLink {
  readonly sourceId: string;
  readonly targetId: string;
  /** 0..1, where 1 is the strongest link in the view. */
  readonly strength: number;
}

export interface GraphPoint {
  readonly x: number;
  readonly y: number;
}

interface SimNode extends SimulationNodeDatum {
  readonly id: string;
  readonly radius: number;
}

type SimLink = SimulationLinkDatum<SimNode> & { readonly strength: number };

const FRESH_TICKS = 300;
// Seeded nodes only need to settle around the newcomers, so a short, cool run keeps them in place.
const SEEDED_TICKS = 120;
const SEEDED_ALPHA = 0.25;
const COLLISION_PADDING = 6;
const CENTER_PULL = 0.05;

/**
 * Lays out the visible graph deterministically.
 * d3-force starts unseeded nodes on a phyllotaxis spiral and uses a fixed-seed random source,
 * so the same nodes in the same order always land in the same place. Nodes that already had a
 * position start from it, which keeps the person's bearings when a limit or layer changes.
 */
export function computeActivityGraphLayout(
  nodes: readonly GraphLayoutNode[],
  links: readonly GraphLayoutLink[],
  previous: ReadonlyMap<string, GraphPoint> = new Map(),
  /** Width divided by height of the canvas, so the layout fills a wide or tall frame. */
  aspect = 1,
): Map<string, GraphPoint> {
  if (nodes.length === 0) {
    return new Map();
  }
  const simNodes: SimNode[] = nodes.map((node) => {
    const seed = previous.get(node.id);
    return seed === undefined ? { id: node.id, radius: node.radius } : { id: node.id, radius: node.radius, x: seed.x, y: seed.y };
  });
  const known = new Set(nodes.map((node) => node.id));
  const simLinks: SimLink[] = links
    .filter((link) => known.has(link.sourceId) && known.has(link.targetId) && link.sourceId !== link.targetId)
    .map((link) => ({ source: link.sourceId, target: link.targetId, strength: link.strength }));

  const seeded = simNodes.some((node) => node.x !== undefined);
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const simulation = forceSimulation(simNodes)
    .stop()
    .force("charge", forceManyBody<SimNode>().strength((node) => -40 - node.radius * 4).distanceMax(900))
    .force(
      "link",
      forceLink<SimNode, SimLink>(simLinks)
        .id((node) => node.id)
        .distance((link) => {
          const source = link.source as SimNode;
          const target = link.target as SimNode;
          return source.radius + target.radius + 30 + (1 - link.strength) * 70;
        })
        .strength((link) => 0.1 + link.strength * 0.6),
    )
    .force("collide", forceCollide<SimNode>((node) => node.radius + COLLISION_PADDING).iterations(2))
    // A gentle pull keeps tools without links near the rest instead of drifting away.
    // Pulling less along the longer side spreads the graph to the frame's shape.
    .force("x", forceX<SimNode>(0).strength(CENTER_PULL / Math.sqrt(safeAspect)))
    .force("y", forceY<SimNode>(0).strength(CENTER_PULL * Math.sqrt(safeAspect)));

  if (seeded) {
    simulation.alpha(SEEDED_ALPHA);
  }
  simulation.tick(seeded ? SEEDED_TICKS : FRESH_TICKS);

  const points = simNodes.map((node) => ({ x: node.x ?? 0, y: node.y ?? 0 }));
  // Only a fresh layout turns, so a limit change never spins the graph the person is reading.
  const oriented = seeded ? points : alignLongestAxis(points, safeAspect);
  return new Map(simNodes.map((node, index) => {
    const point = oriented[index] ?? { x: 0, y: 0 };
    return [node.id, { x: round(point.x), y: round(point.y) }];
  }));
}

/**
 * Rotates the points about their center so the direction of greatest spread follows the
 * frame's longer side. A rotation keeps every distance, so the graph says the same thing
 * while filling a wide desktop frame or a tall phone frame.
 */
export function alignLongestAxis(points: readonly GraphPoint[], aspect: number): GraphPoint[] {
  if (points.length < 2) return [...points];
  const cx = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const cy = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const point of points) {
    const dx = point.x - cx;
    const dy = point.y - cy;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const majorAngle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const target = aspect >= 1 ? 0 : Math.PI / 2;
  const turn = target - majorAngle;
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  return points.map((point) => {
    const dx = point.x - cx;
    const dy = point.y - cy;
    return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
  });
}

/** Rounds to a hundredth of a pixel so float noise never changes a snapshot. */
function round(value: number): number {
  return Math.round(value * 100) / 100;
}
