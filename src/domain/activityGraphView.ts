import type {
  ActivityGraphAssignmentLink,
  ActivityGraphModel,
  ActivityGraphNode,
  ActivityGraphSwitchLink,
  ActivityGraphToolNode,
} from "./activityGraph.ts";

/** Upper bound for "All tools", so the layout and canvas stay responsive. */
export const ACTIVITY_GRAPH_MAX_VISIBLE_TOOLS = 400;
export const ACTIVITY_GRAPH_DEFAULT_MAX_TOOLS = 50;

export type ActivityGraphFocusDepth = 1 | 2 | 3;

export interface ActivityGraphViewOptions {
  /** `null` shows every tool up to `ACTIVITY_GRAPH_MAX_VISIBLE_TOOLS`. */
  readonly maxTools: number | null;
  readonly minSwitches: number;
  readonly showProjects: boolean;
  readonly showCategories: boolean;
  /** Hide tools that have no visible switch link after the other limits. */
  readonly hideUnlinked: boolean;
  readonly focus: { readonly nodeId: string; readonly depth: ActivityGraphFocusDepth } | null;
  /** A node that stays visible regardless of limits, such as the current selection. */
  readonly keepNodeId: string | null;
}

export interface ActivityGraphHiddenSummary {
  readonly toolCount: number;
  readonly toolDurationMs: number;
  readonly switchLinkCount: number;
}

export interface ActivityGraphView {
  readonly nodes: readonly ActivityGraphNode[];
  readonly switchLinks: readonly ActivityGraphSwitchLink[];
  readonly assignmentLinks: readonly ActivityGraphAssignmentLink[];
  readonly hidden: ActivityGraphHiddenSummary;
  readonly focusNodeId: string | null;
}

function assignmentLinksFor(
  model: ActivityGraphModel,
  options: Pick<ActivityGraphViewOptions, "showProjects" | "showCategories">,
): readonly ActivityGraphAssignmentLink[] {
  return [
    ...(options.showProjects ? model.projectLinks : []),
    ...(options.showCategories ? model.categoryLinks : []),
  ];
}

function nodeIsAvailable(
  model: ActivityGraphModel,
  nodeId: string,
  options: Pick<ActivityGraphViewOptions, "showProjects" | "showCategories">,
): boolean {
  if (model.tools.some((tool) => tool.id === nodeId)) return true;
  if (options.showProjects && model.projects.some((node) => node.id === nodeId)) return true;
  return options.showCategories && model.categories.some((node) => node.id === nodeId);
}

/** Nodes within `depth` steps of `startId` across the given links, including the start. */
function activityGraphNeighborhood(
  startId: string,
  depth: number,
  links: readonly { readonly sourceId: string; readonly targetId: string }[],
): ReadonlySet<string> {
  const adjacency = new Map<string, string[]>();
  const connect = (from: string, to: string) => {
    const neighbors = adjacency.get(from);
    if (neighbors === undefined) adjacency.set(from, [to]);
    else neighbors.push(to);
  };
  for (const link of links) {
    connect(link.sourceId, link.targetId);
    connect(link.targetId, link.sourceId);
  }
  const reached = new Set([startId]);
  let frontier = [startId];
  for (let step = 0; step < depth && frontier.length > 0; step += 1) {
    const next: string[] = [];
    for (const nodeId of frontier) {
      for (const neighbor of adjacency.get(nodeId) ?? []) {
        if (!reached.has(neighbor)) {
          reached.add(neighbor);
          next.push(neighbor);
        }
      }
    }
    frontier = next;
  }
  return reached;
}

function capTools(
  candidates: readonly ActivityGraphToolNode[],
  maxTools: number | null,
  pinned: ReadonlySet<string>,
): ActivityGraphToolNode[] {
  const limit = Math.min(maxTools ?? ACTIVITY_GRAPH_MAX_VISIBLE_TOOLS, ACTIVITY_GRAPH_MAX_VISIBLE_TOOLS);
  // Candidates are already ordered by time, so the pinned nodes only displace the tail.
  const pinnedTools = candidates.filter((tool) => pinned.has(tool.id));
  const others = candidates.filter((tool) => !pinned.has(tool.id));
  const kept = new Set([...pinnedTools, ...others.slice(0, Math.max(0, limit - pinnedTools.length))]);
  return candidates.filter((tool) => kept.has(tool));
}

/**
 * Chooses the nodes and links to draw for the current limits and local graph.
 * The model is never changed, so tables and insights keep describing the whole range.
 */
export function selectActivityGraphView(
  model: ActivityGraphModel,
  options: ActivityGraphViewOptions,
): ActivityGraphView {
  const minSwitches = Math.max(1, Math.floor(options.minSwitches));
  const eligibleSwitches = model.switchLinks.filter((link) => link.totalCount >= minSwitches);
  const assignments = assignmentLinksFor(model, options);

  const focus =
    options.focus !== null && nodeIsAvailable(model, options.focus.nodeId, options) ? options.focus : null;
  const neighborhood =
    focus === null
      ? null
      : activityGraphNeighborhood(focus.nodeId, focus.depth, [...eligibleSwitches, ...assignments]);

  const pinned = new Set<string>();
  if (focus !== null) pinned.add(focus.nodeId);
  if (options.keepNodeId !== null && (neighborhood === null || neighborhood.has(options.keepNodeId))) {
    pinned.add(options.keepNodeId);
  }

  const linkedTools = new Set(eligibleSwitches.flatMap((link) => [link.sourceId, link.targetId]));
  // Flicker-only tools never switch, so drawing them would suggest a tool used on its own.
  const candidates = model.tools.filter(
    (tool) =>
      (neighborhood === null || neighborhood.has(tool.id)) &&
      (!tool.flickerOnly || pinned.has(tool.id)) &&
      (!options.hideUnlinked || linkedTools.has(tool.id) || pinned.has(tool.id)),
  );
  let visibleTools = capTools(candidates, options.maxTools, pinned);
  let visibleToolIds = new Set(visibleTools.map((tool) => tool.id));
  let switchLinks = eligibleSwitches.filter(
    (link) => visibleToolIds.has(link.sourceId) && visibleToolIds.has(link.targetId),
  );

  if (options.hideUnlinked) {
    // The cap can remove a tool's only partner, so drop tools left without a visible link.
    const stillLinked = new Set(switchLinks.flatMap((link) => [link.sourceId, link.targetId]));
    visibleTools = visibleTools.filter((tool) => stillLinked.has(tool.id) || pinned.has(tool.id));
    visibleToolIds = new Set(visibleTools.map((tool) => tool.id));
    switchLinks = switchLinks.filter(
      (link) => visibleToolIds.has(link.sourceId) && visibleToolIds.has(link.targetId),
    );
  }

  const assignmentLinks = assignments.filter(
    (link) =>
      visibleToolIds.has(link.sourceId) && (neighborhood === null || neighborhood.has(link.targetId)),
  );
  const organizationIds = new Set(assignmentLinks.map((link) => link.targetId));
  // A pinned project or category stays visible even when the limits hide every tool assigned to it.
  for (const nodeId of pinned) {
    if (!visibleToolIds.has(nodeId) && nodeIsAvailable(model, nodeId, options)) organizationIds.add(nodeId);
  }
  const organizationNodes = [...model.projects, ...model.categories].filter((node) =>
    organizationIds.has(node.id),
  );

  const hiddenTools = model.tools.filter((tool) => !visibleToolIds.has(tool.id));
  return {
    nodes: [...visibleTools, ...organizationNodes],
    switchLinks,
    assignmentLinks,
    hidden: {
      toolCount: hiddenTools.length,
      toolDurationMs: hiddenTools.reduce((sum, tool) => sum + tool.durationMs, 0),
      switchLinkCount: model.switchLinks.length - switchLinks.length,
    },
    focusNodeId: focus?.nodeId ?? null,
  };
}
