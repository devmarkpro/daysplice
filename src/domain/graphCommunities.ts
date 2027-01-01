export interface WeightedGraphEdge {
  readonly a: string;
  readonly b: string;
  readonly weight: number;
}

// Guards against float noise deciding a move, so ties always keep the earlier community.
const GAIN_EPSILON = 1e-12;
const MAX_LEVELS = 32;
const MAX_PASSES_PER_LEVEL = 64;

interface LevelGraph {
  readonly size: number;
  readonly adjacency: readonly ReadonlyMap<number, number>[];
  readonly selfLoops: readonly number[];
}

/**
 * Groups nodes with the Louvain method (modularity, resolution 1).
 * Nodes are visited in the given order and ties keep the current or lowest community,
 * so the same input always returns the same groups.
 * Returns a community index per node id, numbered by first appearance in `nodeIds`.
 */
export function detectGraphCommunities(
  nodeIds: readonly string[],
  edges: readonly WeightedGraphEdge[],
): ReadonlyMap<string, number> {
  const indexById = new Map(nodeIds.map((id, index) => [id, index]));
  let graph = buildInitialGraph(nodeIds.length, edges, indexById);
  const totalWeight = sumWeights(graph);
  // Every original node starts as its own community; `membership` maps node → current level node.
  let membership = nodeIds.map((_id, index) => index);

  if (totalWeight > 0) {
    for (let level = 0; level < MAX_LEVELS; level += 1) {
      const { communities, moved } = moveNodesLocally(graph, totalWeight);
      if (!moved) {
        break;
      }
      const renumbered = renumberInOrder(communities);
      membership = membership.map((levelNode) => renumbered[levelNode] ?? levelNode);
      graph = aggregate(graph, renumbered);
    }
  }

  const finalNumbering = renumberInOrder(membership);
  return new Map(nodeIds.map((id, index) => [id, finalNumbering[index] ?? index]));
}

function buildInitialGraph(
  size: number,
  edges: readonly WeightedGraphEdge[],
  indexById: ReadonlyMap<string, number>,
): LevelGraph {
  const adjacency = Array.from({ length: size }, () => new Map<number, number>());
  const selfLoops = new Array<number>(size).fill(0);
  for (const edge of edges) {
    const a = indexById.get(edge.a);
    const b = indexById.get(edge.b);
    if (a === undefined || b === undefined || !(edge.weight > 0)) {
      continue;
    }
    if (a === b) {
      selfLoops[a] = (selfLoops[a] ?? 0) + edge.weight;
      continue;
    }
    adjacency[a]?.set(b, (adjacency[a]?.get(b) ?? 0) + edge.weight);
    adjacency[b]?.set(a, (adjacency[b]?.get(a) ?? 0) + edge.weight);
  }
  return { size, adjacency, selfLoops };
}

function sumWeights(graph: LevelGraph): number {
  let total = 0;
  for (let node = 0; node < graph.size; node += 1) {
    total += graph.selfLoops[node] ?? 0;
    for (const weight of graph.adjacency[node]?.values() ?? []) {
      total += weight / 2;
    }
  }
  return total;
}

function weightedDegree(graph: LevelGraph, node: number): number {
  let degree = 2 * (graph.selfLoops[node] ?? 0);
  for (const weight of graph.adjacency[node]?.values() ?? []) {
    degree += weight;
  }
  return degree;
}

function moveNodesLocally(
  graph: LevelGraph,
  totalWeight: number,
): { readonly communities: number[]; readonly moved: boolean } {
  const doubleTotal = 2 * totalWeight;
  const communities = Array.from({ length: graph.size }, (_value, index) => index);
  const degrees = communities.map((node) => weightedDegree(graph, node));
  const communityTotals = [...degrees];
  let movedAny = false;

  for (let pass = 0; pass < MAX_PASSES_PER_LEVEL; pass += 1) {
    let movedThisPass = false;
    for (let node = 0; node < graph.size; node += 1) {
      const current = communities[node] ?? node;
      const degree = degrees[node] ?? 0;
      communityTotals[current] = (communityTotals[current] ?? 0) - degree;

      const linkWeights = new Map<number, number>();
      for (const [neighbor, weight] of graph.adjacency[node] ?? []) {
        const community = communities[neighbor] ?? neighbor;
        linkWeights.set(community, (linkWeights.get(community) ?? 0) + weight);
      }

      const gainFor = (community: number) =>
        (linkWeights.get(community) ?? 0) - ((communityTotals[community] ?? 0) * degree) / doubleTotal;

      let best = current;
      let bestGain = gainFor(current);
      const candidates = [...linkWeights.keys()].sort((left, right) => left - right);
      for (const community of candidates) {
        const gain = gainFor(community);
        if (gain > bestGain + GAIN_EPSILON) {
          best = community;
          bestGain = gain;
        }
      }

      communityTotals[best] = (communityTotals[best] ?? 0) + degree;
      if (best !== current) {
        communities[node] = best;
        movedThisPass = true;
        movedAny = true;
      }
    }
    if (!movedThisPass) {
      break;
    }
  }

  return { communities, moved: movedAny };
}

function renumberInOrder(assignment: readonly number[]): number[] {
  const numbering = new Map<number, number>();
  return assignment.map((community) => {
    const existing = numbering.get(community);
    if (existing !== undefined) {
      return existing;
    }
    const next = numbering.size;
    numbering.set(community, next);
    return next;
  });
}

function aggregate(graph: LevelGraph, communities: readonly number[]): LevelGraph {
  const size = communities.reduce((max, community) => Math.max(max, community + 1), 0);
  const adjacency = Array.from({ length: size }, () => new Map<number, number>());
  const selfLoops = new Array<number>(size).fill(0);

  for (let node = 0; node < graph.size; node += 1) {
    const community = communities[node] ?? node;
    selfLoops[community] = (selfLoops[community] ?? 0) + (graph.selfLoops[node] ?? 0);
    for (const [neighbor, weight] of graph.adjacency[node] ?? []) {
      const neighborCommunity = communities[neighbor] ?? neighbor;
      if (neighborCommunity === community) {
        // Each internal edge is visited from both ends, so count half per visit.
        selfLoops[community] = (selfLoops[community] ?? 0) + weight / 2;
        continue;
      }
      adjacency[community]?.set(
        neighborCommunity,
        (adjacency[community]?.get(neighborCommunity) ?? 0) + weight,
      );
    }
  }
  return { size, adjacency, selfLoops };
}
