import { detectGraphCommunities } from "./graphCommunities.ts";
import { compareLexicographically, parseIsoInstantMs } from "./isoInstant.ts";
import type { OrganizationColor } from "./organization.ts";
import type { ReportCoverageSpan, ReportSourceInterval } from "./reports.ts";
import { reviewContinuity } from "./reviewContinuity.ts";

const DEFAULT_BRIEF_VISIT_MS = 3 * 60_000;
const MISSING_ORGANIZATION_COLOR: OrganizationColor = "slate";

export interface ActivityGraphShare {
  readonly id: string | null;
  readonly durationMs: number;
}

export interface ActivityGraphToolNode {
  readonly kind: "tool";
  readonly id: string;
  readonly attributionKey: string;
  readonly attributionKind: "site" | "app";
  readonly label: string;
  readonly viaApps: readonly string[];
  readonly durationMs: number;
  /** Share of the filtered active total, including time without a tool. */
  readonly shareRatio: number;
  readonly categoryMix: readonly ActivityGraphShare[];
  readonly projectMix: readonly ActivityGraphShare[];
  readonly dominantCategoryId: string | null;
  readonly dominantProjectId: string | null;
  readonly switchesOut: number;
  readonly switchesIn: number;
  readonly partnerCount: number;
  /** Quick visits this tool received from another tool. */
  readonly quickVisitsReceived: number;
  /** Quick visits to other tools that started and ended in this tool. */
  readonly quickVisitsHosted: number;
  readonly groupId: string | null;
  /**
   * Every capture of this tool was a sub-second browser flicker beside its own site.
   * Its time still counts, but it never takes part in a switch.
   */
  readonly flickerOnly: boolean;
  readonly intervalIds: readonly string[];
}

export interface ActivityGraphOrganizationNode {
  readonly kind: "project" | "category";
  readonly id: string;
  readonly organizationId: string;
  readonly label: string;
  readonly color: OrganizationColor;
  readonly archived: boolean;
  /** All filtered time assigned here, including manual entries without a tool. */
  readonly durationMs: number;
  readonly toolDurationMs: number;
  readonly intervalIds: readonly string[];
}

export type ActivityGraphNode = ActivityGraphToolNode | ActivityGraphOrganizationNode;

export interface ActivityGraphTransition {
  readonly at: string;
  readonly localDate: string;
  readonly fromId: string;
  readonly toId: string;
  readonly fromIntervalId: string;
  readonly toIntervalId: string;
}

/** Switches between two tools in both directions. `sourceId` sorts before `targetId`. */
export interface ActivityGraphSwitchLink {
  readonly kind: "switch";
  readonly id: string;
  readonly sourceId: string;
  readonly targetId: string;
  readonly forwardCount: number;
  readonly backwardCount: number;
  readonly totalCount: number;
  readonly quickVisitsForward: number;
  readonly quickVisitsBackward: number;
  readonly transitions: readonly ActivityGraphTransition[];
}

export interface ActivityGraphAssignmentLink {
  readonly kind: "project" | "category";
  readonly id: string;
  readonly sourceId: string;
  readonly targetId: string;
  readonly durationMs: number;
}

export interface ActivityGraphQuickVisit {
  readonly hostId: string;
  readonly visitedId: string;
  readonly count: number;
}

export interface ActivityGraphGroup {
  readonly id: string;
  readonly index: number;
  readonly toolIds: readonly string[];
  readonly durationMs: number;
  readonly internalSwitches: number;
  readonly externalSwitches: number;
  readonly dominantCategoryId: string | null;
  readonly dominantCategoryMs: number;
}

export interface ActivityGraphTotals {
  readonly filteredActiveMs: number;
  readonly unattributedMs: number;
  readonly switchCount: number;
  readonly pairCount: number;
  readonly quickVisitCount: number;
}

export interface ActivityGraphModel {
  readonly tools: readonly ActivityGraphToolNode[];
  readonly projects: readonly ActivityGraphOrganizationNode[];
  readonly categories: readonly ActivityGraphOrganizationNode[];
  readonly switchLinks: readonly ActivityGraphSwitchLink[];
  readonly projectLinks: readonly ActivityGraphAssignmentLink[];
  readonly categoryLinks: readonly ActivityGraphAssignmentLink[];
  readonly quickVisits: readonly ActivityGraphQuickVisit[];
  readonly groups: readonly ActivityGraphGroup[];
  readonly totals: ActivityGraphTotals;
  readonly briefVisitMaxMs: number;
}

interface OrganizationCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly color: OrganizationColor;
  readonly archivedAt: string | null;
}

export interface BuildActivityGraphInput {
  readonly intervals: readonly ReportSourceInterval[];
  readonly coverageSpans?: readonly ReportCoverageSpan[] | undefined;
  readonly incompleteRanges?: readonly { readonly start: string; readonly end: string }[] | undefined;
  readonly projects: readonly OrganizationCatalogEntry[];
  readonly categories: readonly OrganizationCatalogEntry[];
  /** A run shorter than this between two runs of the same tool counts as a quick visit. */
  readonly briefVisitMaxMs?: number;
}

export function toolNodeId(attributionKey: string): string {
  return `tool:${attributionKey}`;
}

export function projectNodeId(projectId: string): string {
  return `project:${projectId}`;
}

export function categoryNodeId(categoryId: string): string {
  return `category:${categoryId}`;
}

export function switchLinkId(firstNodeId: string, secondNodeId: string): string {
  const [source, target] =
    compareLexicographically(firstNodeId, secondNodeId) <= 0
      ? [firstNodeId, secondNodeId]
      : [secondNodeId, firstNodeId];
  return `switch:${source}|${target}`;
}

interface MutableTool {
  readonly id: string;
  readonly attributionKey: string;
  readonly attributionKind: "site" | "app";
  readonly label: string;
  readonly viaApps: Set<string>;
  durationMs: number;
  readonly categoryMs: Map<string | null, number>;
  readonly projectMs: Map<string | null, number>;
  readonly intervalIds: string[];
  flickerOnly: boolean;
}

interface MutableOrganization {
  readonly id: string;
  readonly organizationId: string;
  durationMs: number;
  toolDurationMs: number;
  readonly intervalIds: string[];
}

interface MutableSwitchLink {
  readonly id: string;
  readonly sourceId: string;
  readonly targetId: string;
  forwardCount: number;
  backwardCount: number;
  quickVisitsForward: number;
  quickVisitsBackward: number;
  readonly transitions: ActivityGraphTransition[];
}

interface ToolRun {
  readonly toolId: string;
  readonly firstIntervalId: string;
  lastIntervalId: string;
  durationMs: number;
  readonly linkedToPrevious: boolean;
}

function isToolInterval(
  interval: ReportSourceInterval,
): interval is ReportSourceInterval & { readonly attributionKind: "site" | "app" } {
  return interval.attributionKind !== "unattributed";
}

function addMs<K>(map: Map<K, number>, key: K, durationMs: number): void {
  map.set(key, (map.get(key) ?? 0) + durationMs);
}

function sortedShares(map: ReadonlyMap<string | null, number>): ActivityGraphShare[] {
  return [...map.entries()]
    .map(([id, durationMs]) => ({ id, durationMs }))
    .sort(
      (left, right) =>
        right.durationMs - left.durationMs ||
        compareLexicographically(left.id ?? "", right.id ?? ""),
    );
}

/** The largest assigned share wins. Unassigned time only wins when nothing assigned is larger. */
function dominantShareId(shares: readonly ActivityGraphShare[]): string | null {
  return shares[0]?.id ?? null;
}

function compareIntervalsChronologically(
  left: ReportSourceInterval,
  right: ReportSourceInterval,
): number {
  return (
    parseIsoInstantMs(left.start) - parseIsoInstantMs(right.start) ||
    parseIsoInstantMs(left.end) - parseIsoInstantMs(right.end) ||
    compareLexicographically(left.id, right.id)
  );
}

function compareByDurationThenId(
  left: { readonly durationMs: number; readonly id: string },
  right: { readonly durationMs: number; readonly id: string },
): number {
  return right.durationMs - left.durationMs || compareLexicographically(left.id, right.id);
}

function accumulateOrganization(
  store: Map<string, MutableOrganization>,
  nodeId: string,
  organizationId: string,
  interval: ReportSourceInterval,
): void {
  const existing = store.get(nodeId);
  const entry = existing ?? {
    id: nodeId,
    organizationId,
    durationMs: 0,
    toolDurationMs: 0,
    intervalIds: [],
  };
  entry.durationMs += interval.durationMs;
  if (isToolInterval(interval)) {
    entry.toolDurationMs += interval.durationMs;
  }
  entry.intervalIds.push(interval.id);
  if (existing === undefined) {
    store.set(nodeId, entry);
  }
}

function finishOrganizationNodes(
  kind: "project" | "category",
  store: ReadonlyMap<string, MutableOrganization>,
  catalog: readonly OrganizationCatalogEntry[],
): ActivityGraphOrganizationNode[] {
  const catalogById = new Map(catalog.map((entry) => [entry.id, entry]));
  const missingLabel = kind === "project" ? "Unknown project" : "Unknown category";
  return [...store.values()]
    .map((entry) => {
      const known = catalogById.get(entry.organizationId);
      return {
        kind,
        id: entry.id,
        organizationId: entry.organizationId,
        label: known === undefined ? missingLabel : known.archivedAt === null ? known.name : `${known.name} (Archived)`,
        color: known?.color ?? MISSING_ORGANIZATION_COLOR,
        archived: known !== undefined && known.archivedAt !== null,
        durationMs: entry.durationMs,
        toolDurationMs: entry.toolDurationMs,
        intervalIds: entry.intervalIds,
      };
    })
    .sort(compareByDurationThenId);
}

function finishAssignmentLinks(
  kind: "project" | "category",
  store: ReadonlyMap<string, Map<string, number>>,
): ActivityGraphAssignmentLink[] {
  const links: ActivityGraphAssignmentLink[] = [];
  for (const [toolId, targets] of store) {
    for (const [targetId, durationMs] of targets) {
      links.push({ kind, id: `${kind}-link:${toolId}|${targetId}`, sourceId: toolId, targetId, durationMs });
    }
  }
  return links.sort(compareByDurationThenId);
}

/**
 * Builds the tool graph for one report snapshot.
 * A switch joins two directly linked captures of different known tools, using the same
 * continuity rules as day ribbons and Focus. Idle, unknown, hidden, filtered-out and manual
 * time break the link, while watcher seams and sub-second browser flicker do not.
 */
export function buildActivityGraph(input: BuildActivityGraphInput): ActivityGraphModel {
  const briefVisitMaxMs = input.briefVisitMaxMs ?? DEFAULT_BRIEF_VISIT_MS;
  const { previous, fallback } = reviewContinuity(input);
  const sorted = input.intervals.toSorted(compareIntervalsChronologically);

  const tools = new Map<string, MutableTool>();
  const projects = new Map<string, MutableOrganization>();
  const categories = new Map<string, MutableOrganization>();
  const projectAssignments = new Map<string, Map<string, number>>();
  const categoryAssignments = new Map<string, Map<string, number>>();
  let filteredActiveMs = 0;
  let unattributedMs = 0;

  for (const interval of sorted) {
    filteredActiveMs += interval.durationMs;
    if (interval.projectId !== null) {
      accumulateOrganization(projects, projectNodeId(interval.projectId), interval.projectId, interval);
    }
    if (interval.categoryId !== null) {
      accumulateOrganization(categories, categoryNodeId(interval.categoryId), interval.categoryId, interval);
    }
    if (!isToolInterval(interval)) {
      unattributedMs += interval.durationMs;
      continue;
    }

    const id = toolNodeId(interval.attributionKey);
    let tool = tools.get(id);
    if (tool === undefined) {
      tool = {
        id,
        attributionKey: interval.attributionKey,
        attributionKind: interval.attributionKind,
        label: interval.label,
        viaApps: new Set(),
        durationMs: 0,
        categoryMs: new Map(),
        projectMs: new Map(),
        intervalIds: [],
        flickerOnly: true,
      };
      tools.set(id, tool);
    }
    tool.durationMs += interval.durationMs;
    tool.intervalIds.push(interval.id);
    tool.flickerOnly &&= fallback.has(interval.id);
    if (interval.viaApp !== null) {
      tool.viaApps.add(interval.viaApp);
    }
    addMs(tool.categoryMs, interval.categoryId, interval.durationMs);
    addMs(tool.projectMs, interval.projectId, interval.durationMs);
    if (interval.projectId !== null) {
      const targets = projectAssignments.get(id) ?? new Map<string, number>();
      addMs(targets, projectNodeId(interval.projectId), interval.durationMs);
      projectAssignments.set(id, targets);
    }
    if (interval.categoryId !== null) {
      const targets = categoryAssignments.get(id) ?? new Map<string, number>();
      addMs(targets, categoryNodeId(interval.categoryId), interval.durationMs);
      categoryAssignments.set(id, targets);
    }
  }

  // Switches and runs skip browser flicker entirely; `previous` already bridges over it.
  const switchLinks = new Map<string, MutableSwitchLink>();
  const runs: ToolRun[] = [];
  for (const interval of sorted) {
    if (!isToolInterval(interval) || fallback.has(interval.id)) {
      continue;
    }
    const toolId = toolNodeId(interval.attributionKey);
    const prior = previous.get(interval.id);
    const priorIsTool = prior !== undefined && isToolInterval(prior);
    const lastRun = runs.at(-1);

    if (priorIsTool && lastRun?.lastIntervalId === prior.id && lastRun.toolId === toolId) {
      lastRun.lastIntervalId = interval.id;
      lastRun.durationMs += interval.durationMs;
      continue;
    }
    runs.push({
      toolId,
      firstIntervalId: interval.id,
      lastIntervalId: interval.id,
      durationMs: interval.durationMs,
      linkedToPrevious: priorIsTool && lastRun?.lastIntervalId === prior.id,
    });

    if (!priorIsTool) {
      continue;
    }
    const fromId = toolNodeId(prior.attributionKey);
    if (fromId === toolId) {
      continue;
    }
    const linkId = switchLinkId(fromId, toolId);
    let link = switchLinks.get(linkId);
    if (link === undefined) {
      const forwardIsSource = compareLexicographically(fromId, toolId) <= 0;
      link = {
        id: linkId,
        sourceId: forwardIsSource ? fromId : toolId,
        targetId: forwardIsSource ? toolId : fromId,
        forwardCount: 0,
        backwardCount: 0,
        quickVisitsForward: 0,
        quickVisitsBackward: 0,
        transitions: [],
      };
      switchLinks.set(linkId, link);
    }
    if (link.sourceId === fromId) {
      link.forwardCount += 1;
    } else {
      link.backwardCount += 1;
    }
    link.transitions.push({
      at: interval.start,
      localDate: interval.localDate,
      fromId,
      toId: toolId,
      fromIntervalId: prior.id,
      toIntervalId: interval.id,
    });
  }

  const quickVisitCounts = new Map<string, ActivityGraphQuickVisit>();
  for (let index = 1; index < runs.length - 1; index += 1) {
    const before = runs[index - 1];
    const visit = runs[index];
    const after = runs[index + 1];
    if (
      before === undefined ||
      visit === undefined ||
      after === undefined ||
      !visit.linkedToPrevious ||
      !after.linkedToPrevious ||
      before.toolId !== after.toolId ||
      visit.durationMs >= briefVisitMaxMs
    ) {
      continue;
    }
    const key = `${before.toolId}→${visit.toolId}`;
    const existing = quickVisitCounts.get(key);
    quickVisitCounts.set(key, {
      hostId: before.toolId,
      visitedId: visit.toolId,
      count: (existing?.count ?? 0) + 1,
    });
    const link = switchLinks.get(switchLinkId(before.toolId, visit.toolId));
    if (link !== undefined) {
      if (link.sourceId === before.toolId) {
        link.quickVisitsForward += 1;
      } else {
        link.quickVisitsBackward += 1;
      }
    }
  }

  const finishedLinks: ActivityGraphSwitchLink[] = [...switchLinks.values()]
    .map((link) => ({
      kind: "switch" as const,
      id: link.id,
      sourceId: link.sourceId,
      targetId: link.targetId,
      forwardCount: link.forwardCount,
      backwardCount: link.backwardCount,
      totalCount: link.forwardCount + link.backwardCount,
      quickVisitsForward: link.quickVisitsForward,
      quickVisitsBackward: link.quickVisitsBackward,
      transitions: link.transitions,
    }))
    .sort(
      (left, right) => right.totalCount - left.totalCount || compareLexicographically(left.id, right.id),
    );

  const switchesOut = new Map<string, number>();
  const switchesIn = new Map<string, number>();
  const partners = new Map<string, Set<string>>();
  for (const link of finishedLinks) {
    addMs(switchesOut, link.sourceId, link.forwardCount);
    addMs(switchesIn, link.targetId, link.forwardCount);
    addMs(switchesOut, link.targetId, link.backwardCount);
    addMs(switchesIn, link.sourceId, link.backwardCount);
    const sourcePartners = partners.get(link.sourceId) ?? new Set<string>();
    sourcePartners.add(link.targetId);
    partners.set(link.sourceId, sourcePartners);
    const targetPartners = partners.get(link.targetId) ?? new Set<string>();
    targetPartners.add(link.sourceId);
    partners.set(link.targetId, targetPartners);
  }

  const quickVisits = [...quickVisitCounts.values()].sort(
    (left, right) =>
      right.count - left.count ||
      compareLexicographically(left.hostId, right.hostId) ||
      compareLexicographically(left.visitedId, right.visitedId),
  );
  const quickVisitsReceived = new Map<string, number>();
  const quickVisitsHosted = new Map<string, number>();
  for (const visit of quickVisits) {
    addMs(quickVisitsReceived, visit.visitedId, visit.count);
    addMs(quickVisitsHosted, visit.hostId, visit.count);
  }

  const orderedTools = [...tools.values()].sort(compareByDurationThenId);
  const groupIndexByTool = detectToolGroups(orderedTools, finishedLinks);
  const toolNodes: ActivityGraphToolNode[] = orderedTools.map((tool) => {
    const categoryMix = sortedShares(tool.categoryMs);
    const projectMix = sortedShares(tool.projectMs);
    return {
      kind: "tool",
      id: tool.id,
      attributionKey: tool.attributionKey,
      attributionKind: tool.attributionKind,
      label: tool.label,
      viaApps: [...tool.viaApps].sort(compareLexicographically),
      durationMs: tool.durationMs,
      shareRatio: filteredActiveMs > 0 ? tool.durationMs / filteredActiveMs : 0,
      categoryMix,
      projectMix,
      dominantCategoryId: dominantShareId(categoryMix),
      dominantProjectId: dominantShareId(projectMix),
      switchesOut: switchesOut.get(tool.id) ?? 0,
      switchesIn: switchesIn.get(tool.id) ?? 0,
      partnerCount: partners.get(tool.id)?.size ?? 0,
      quickVisitsReceived: quickVisitsReceived.get(tool.id) ?? 0,
      quickVisitsHosted: quickVisitsHosted.get(tool.id) ?? 0,
      groupId: groupIndexByTool.get(tool.id) ?? null,
      flickerOnly: tool.flickerOnly,
      intervalIds: tool.intervalIds,
    };
  });

  return {
    tools: toolNodes,
    projects: finishOrganizationNodes("project", projects, input.projects),
    categories: finishOrganizationNodes("category", categories, input.categories),
    switchLinks: finishedLinks,
    projectLinks: finishAssignmentLinks("project", projectAssignments),
    categoryLinks: finishAssignmentLinks("category", categoryAssignments),
    quickVisits,
    groups: summarizeGroups(toolNodes, finishedLinks),
    totals: {
      filteredActiveMs,
      unattributedMs,
      switchCount: finishedLinks.reduce((sum, link) => sum + link.totalCount, 0),
      pairCount: finishedLinks.length,
      quickVisitCount: quickVisits.reduce((sum, visit) => sum + visit.count, 0),
    },
    briefVisitMaxMs,
  };
}

function detectToolGroups(
  orderedTools: readonly MutableTool[],
  links: readonly ActivityGraphSwitchLink[],
): ReadonlyMap<string, string> {
  const connected = new Set(links.flatMap((link) => [link.sourceId, link.targetId]));
  const nodeIds = orderedTools.map((tool) => tool.id).filter((id) => connected.has(id));
  const communities = detectGraphCommunities(
    nodeIds,
    links.map((link) => ({ a: link.sourceId, b: link.targetId, weight: link.totalCount })),
  );
  const members = new Map<number, string[]>();
  for (const id of nodeIds) {
    const community = communities.get(id);
    if (community === undefined) {
      continue;
    }
    const list = members.get(community) ?? [];
    list.push(id);
    members.set(community, list);
  }
  // Communities are numbered by their longest tool, so group numbers follow time spent.
  const groupIds = new Map<string, string>();
  let groupNumber = 0;
  for (const community of [...members.keys()].sort((left, right) => left - right)) {
    const list = members.get(community) ?? [];
    if (list.length < 2) {
      continue;
    }
    groupNumber += 1;
    for (const id of list) {
      groupIds.set(id, `group:${String(groupNumber)}`);
    }
  }
  return groupIds;
}

function summarizeGroups(
  tools: readonly ActivityGraphToolNode[],
  links: readonly ActivityGraphSwitchLink[],
): ActivityGraphGroup[] {
  const groupByTool = new Map(tools.map((tool) => [tool.id, tool.groupId]));
  const summaries = new Map<
    string,
    { toolIds: string[]; durationMs: number; internal: number; external: number; categoryMs: Map<string | null, number> }
  >();
  for (const tool of tools) {
    if (tool.groupId === null) {
      continue;
    }
    const summary = summaries.get(tool.groupId) ?? {
      toolIds: [],
      durationMs: 0,
      internal: 0,
      external: 0,
      categoryMs: new Map<string | null, number>(),
    };
    summary.toolIds.push(tool.id);
    summary.durationMs += tool.durationMs;
    for (const share of tool.categoryMix) {
      addMs(summary.categoryMs, share.id, share.durationMs);
    }
    summaries.set(tool.groupId, summary);
  }
  for (const link of links) {
    const sourceGroup = groupByTool.get(link.sourceId) ?? null;
    const targetGroup = groupByTool.get(link.targetId) ?? null;
    if (sourceGroup !== null && sourceGroup === targetGroup) {
      const summary = summaries.get(sourceGroup);
      if (summary !== undefined) summary.internal += link.totalCount;
      continue;
    }
    for (const group of [sourceGroup, targetGroup]) {
      const summary = group === null ? undefined : summaries.get(group);
      if (summary !== undefined) summary.external += link.totalCount;
    }
  }
  return [...summaries.entries()]
    .map(([id, summary]) => {
      const dominant = sortedShares(summary.categoryMs).find((share) => share.id !== null);
      return {
        id,
        index: Number(id.slice("group:".length)),
        toolIds: summary.toolIds,
        durationMs: summary.durationMs,
        internalSwitches: summary.internal,
        externalSwitches: summary.external,
        dominantCategoryId: dominant?.id ?? null,
        dominantCategoryMs: dominant?.durationMs ?? 0,
      };
    })
    .sort((left, right) => left.index - right.index);
}
