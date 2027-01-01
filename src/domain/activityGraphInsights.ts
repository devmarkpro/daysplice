import type {
  ActivityGraphGroup,
  ActivityGraphModel,
  ActivityGraphQuickVisit,
  ActivityGraphSwitchLink,
  ActivityGraphToolNode,
} from "./activityGraph.ts";
import { compareLexicographically } from "./isoInstant.ts";

const INSIGHT_LIMIT = 3;
const MIN_HUB_PARTNERS = 2;
/** An unassigned tool needs this much evidence before we point at a category beside it. */
const MIN_UNASSIGNED_SWITCHES = 3;
const MIN_UNASSIGNED_TIME_SHARE = 0.5;
const MIN_NEIGHBOR_CATEGORY_SHARE = 0.6;

export interface ActivityGraphHubInsight {
  readonly toolId: string;
  readonly partnerCount: number;
  readonly switchCount: number;
}

export interface ActivityGraphUnlinkedInsight {
  readonly toolCount: number;
  readonly durationMs: number;
  readonly toolIds: readonly string[];
}

export interface ActivityGraphNeighborCategoryInsight {
  readonly toolId: string;
  /** Share of the tool's time without a category, from 0.5 to 1. */
  readonly unassignedShare: number;
  readonly categoryId: string;
  readonly categorySwitches: number;
  readonly switchCount: number;
}

export interface ActivityGraphInsights {
  readonly hubs: readonly ActivityGraphHubInsight[];
  readonly frequentPairs: readonly ActivityGraphSwitchLink[];
  readonly quickVisits: readonly ActivityGraphQuickVisit[];
  readonly groups: readonly ActivityGraphGroup[];
  readonly unlinked: ActivityGraphUnlinkedInsight;
  readonly unassignedBesideCategory: readonly ActivityGraphNeighborCategoryInsight[];
}

function totalSwitches(tool: ActivityGraphToolNode): number {
  return tool.switchesIn + tool.switchesOut;
}

function unassignedCategoryShare(tool: ActivityGraphToolNode): number {
  const unassignedMs = tool.categoryMix.find((share) => share.id === null)?.durationMs ?? 0;
  return tool.durationMs > 0 ? unassignedMs / tool.durationMs : 0;
}

/**
 * Picks the category that most of an unassigned tool's switches lead to, weighting each
 * neighbor by the switches shared with it and counting only neighbors with a category.
 */
function neighborCategory(
  tool: ActivityGraphToolNode,
  links: readonly ActivityGraphSwitchLink[],
  toolById: ReadonlyMap<string, ActivityGraphToolNode>,
): ActivityGraphNeighborCategoryInsight | null {
  const switchCount = totalSwitches(tool);
  const unassignedShare = unassignedCategoryShare(tool);
  if (switchCount < MIN_UNASSIGNED_SWITCHES || unassignedShare < MIN_UNASSIGNED_TIME_SHARE) {
    return null;
  }
  const byCategory = new Map<string, number>();
  for (const link of links) {
    if (link.sourceId !== tool.id && link.targetId !== tool.id) continue;
    const neighbor = toolById.get(link.sourceId === tool.id ? link.targetId : link.sourceId);
    const categoryId = neighbor?.dominantCategoryId ?? null;
    if (categoryId === null) continue;
    byCategory.set(categoryId, (byCategory.get(categoryId) ?? 0) + link.totalCount);
  }
  const [best] = [...byCategory.entries()].sort(
    (left, right) => right[1] - left[1] || compareLexicographically(left[0], right[0]),
  );
  if (best === undefined || best[1] / switchCount < MIN_NEIGHBOR_CATEGORY_SHARE) {
    return null;
  }
  return { toolId: tool.id, unassignedShare, categoryId: best[0], categorySwitches: best[1], switchCount };
}

/**
 * Derives neutral, traceable insights from the graph model. Every value is also shown
 * in the tools or switches table, so a person can check each statement.
 */
export function deriveActivityGraphInsights(model: ActivityGraphModel): ActivityGraphInsights {
  const toolById = new Map(model.tools.map((tool) => [tool.id, tool]));

  const hubs = model.tools
    .filter((tool) => tool.partnerCount >= MIN_HUB_PARTNERS)
    .map((tool) => ({ toolId: tool.id, partnerCount: tool.partnerCount, switchCount: totalSwitches(tool) }))
    .sort(
      (left, right) =>
        right.partnerCount - left.partnerCount ||
        right.switchCount - left.switchCount ||
        compareLexicographically(left.toolId, right.toolId),
    )
    .slice(0, INSIGHT_LIMIT);

  const unlinkedTools = model.tools.filter((tool) => totalSwitches(tool) === 0 && !tool.flickerOnly);
  const unassignedBesideCategory = model.tools
    .map((tool) => neighborCategory(tool, model.switchLinks, toolById))
    .filter((insight): insight is ActivityGraphNeighborCategoryInsight => insight !== null)
    .sort(
      (left, right) =>
        right.switchCount - left.switchCount || compareLexicographically(left.toolId, right.toolId),
    )
    .slice(0, INSIGHT_LIMIT);

  return {
    hubs,
    frequentPairs: model.switchLinks.slice(0, INSIGHT_LIMIT),
    quickVisits: model.quickVisits.slice(0, INSIGHT_LIMIT),
    groups: model.groups.slice(0, INSIGHT_LIMIT),
    unlinked: {
      toolCount: unlinkedTools.length,
      durationMs: unlinkedTools.reduce((sum, tool) => sum + tool.durationMs, 0),
      toolIds: unlinkedTools.slice(0, INSIGHT_LIMIT).map((tool) => tool.id),
    },
    unassignedBesideCategory,
  };
}
