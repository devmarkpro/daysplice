import {
  ACTIVITY_GRAPH_DEFAULT_MAX_TOOLS,
  formatDurationMs,
  type ActivityGraphFocusDepth,
  type ActivityGraphModel,
  type ActivityGraphNode,
  type ActivityGraphOrganizationNode,
  type ActivityGraphToolNode,
  type ActivityGraphView,
} from "../../../domain/index.ts";
import { toolIdentity } from "../../day-review/toolIdentity.ts";
import { readCssPxToken } from "../echartsTheme.ts";
import type { GraphLayoutLink } from "./activityGraphLayout.ts";

export type GraphColorBy = "category" | "project" | "group" | "tool";

/** Group colors reuse the stable category palette in a fixed order, so Group 1 always looks the same. */
const GROUP_COLOR_ORDER = ["teal", "violet", "amber", "sky", "rose", "mint", "indigo", "gold"] as const;

function groupColorVar(groupId: string | null): string {
  if (groupId === null) return "--ds-category-unassigned";
  const index = Number(groupId.slice(groupId.indexOf(":") + 1)) - 1;
  const color = GROUP_COLOR_ORDER[((index % GROUP_COLOR_ORDER.length) + GROUP_COLOR_ORDER.length) % GROUP_COLOR_ORDER.length];
  return `--ds-color-${color ?? "slate"}`;
}

export type GraphSelection =
  | { readonly kind: "node"; readonly id: string }
  | { readonly kind: "link"; readonly id: string }
  | { readonly kind: "group"; readonly id: string };

/** Everything a person can change in the section, kept with the report return snapshot. */
export interface ActivityGraphUiState {
  /** `null` picks category, or tool when the whole report is unassigned. */
  readonly colorBy: GraphColorBy | null;
  readonly showProjects: boolean;
  readonly showCategories: boolean;
  readonly hideUnlinked: boolean;
  readonly maxTools: number | null;
  readonly minSwitches: number;
  readonly selection: GraphSelection | null;
  /** `null` keeps the whole graph. A depth shows the local graph around the selected node. */
  readonly focusDepth: ActivityGraphFocusDepth | null;
}

export const DEFAULT_ACTIVITY_GRAPH_UI_STATE: ActivityGraphUiState = {
  colorBy: null,
  showProjects: false,
  showCategories: false,
  hideUnlinked: false,
  maxTools: ACTIVITY_GRAPH_DEFAULT_MAX_TOOLS,
  minSwitches: 1,
  selection: null,
  focusDepth: null,
};

export interface GraphRenderNode {
  readonly id: string;
  readonly kind: ActivityGraphNode["kind"];
  readonly label: string;
  readonly size: number;
  /** A CSS token name, resolved when drawing so palette changes apply immediately. */
  readonly colorVar: string;
  readonly labelVisible: boolean;
  readonly dimmed: boolean;
  readonly selected: boolean;
  readonly tooltipTitle: string;
  readonly tooltipLines: readonly string[];
}

export interface GraphRenderLink {
  readonly id: string;
  readonly sourceId: string;
  readonly targetId: string;
  readonly kind: "switch" | "project" | "category";
  readonly width: number;
  /** A CSS token name, or `null` for the neutral line color. */
  readonly colorVar: string | null;
  readonly opacity: number;
  readonly dashed: boolean;
  readonly dimmed: boolean;
  readonly selected: boolean;
  readonly tooltipTitle: string;
  readonly tooltipLines: readonly string[];
}

/** The largest tools keep their labels; everything else shows a label on hover or selection. */
const ALWAYS_LABELED_TOOLS = 12;
const SWITCH_LINK_OPACITY = 0.5;
const ASSIGNMENT_LINK_OPACITY = 0.45;

export function resolveColorBy(state: ActivityGraphUiState, model: ActivityGraphModel): GraphColorBy {
  if (state.colorBy !== null) return state.colorBy;
  return model.categories.length === 0 && model.tools.length > 0 ? "tool" : "category";
}

export function percentOf(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}

function organizationColorVar(node: ActivityGraphOrganizationNode | undefined): string {
  return node === undefined ? "--ds-category-unassigned" : `--ds-color-${node.color}`;
}

/** Resolves the CSS token behind a tool's stable tone, such as `var(--ds-tool-teal)`. */
function toolToneVar(tool: Pick<ActivityGraphToolNode, "label" | "attributionKind">): string {
  const tone = toolIdentity(tool.label, tool.attributionKind === "site").tone;
  return /var\((--[\w-]+)\)/.exec(tone)?.[1] ?? "--ds-category-unassigned";
}

export function nodeColorVar(
  node: ActivityGraphNode,
  colorBy: GraphColorBy,
  organizationById: ReadonlyMap<string, ActivityGraphOrganizationNode>,
): string {
  if (node.kind !== "tool") return organizationColorVar(node);
  if (colorBy === "tool") return toolToneVar(node);
  if (colorBy === "group") return groupColorVar(node.groupId);
  const organizationId = colorBy === "category" ? node.dominantCategoryId : node.dominantProjectId;
  if (organizationId === null) return "--ds-category-unassigned";
  const prefix = colorBy === "category" ? "category:" : "project:";
  return organizationColorVar(organizationById.get(`${prefix}${organizationId}`));
}

export function organizationIndex(model: ActivityGraphModel): Map<string, ActivityGraphOrganizationNode> {
  return new Map([...model.projects, ...model.categories].map((node) => [node.id, node]));
}

export function nodeKindLabel(node: ActivityGraphNode): string {
  if (node.kind !== "tool") return node.kind === "project" ? "Project" : "Category";
  if (node.attributionKind === "site") {
    return node.viaApps.length > 0 ? `Website via ${node.viaApps.join(", ")}` : "Website";
  }
  return "Application";
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${String(count)} ${count === 1 ? singular : pluralForm}`;
}

function describeSwitchCount(tool: ActivityGraphToolNode): string {
  const total = tool.switchesIn + tool.switchesOut;
  if (total === 0) return "No direct switches";
  return `${plural(total, "switch", "switches")} with ${plural(tool.partnerCount, "tool")} (${String(tool.switchesOut)} out, ${String(tool.switchesIn)} in)`;
}

function nodeTooltip(
  node: ActivityGraphNode,
  model: ActivityGraphModel,
  colorBy: GraphColorBy,
  organizationById: ReadonlyMap<string, ActivityGraphOrganizationNode>,
): readonly string[] {
  if (node.kind !== "tool") {
    const linked = (node.kind === "project" ? model.projectLinks : model.categoryLinks).filter(
      (link) => link.targetId === node.id,
    ).length;
    return [
      `${node.kind === "project" ? "Project" : "Category"} · ${formatDurationMs(node.durationMs)}`,
      `Linked to ${plural(linked, "tool")}`,
    ];
  }
  const lines = [
    `${formatDurationMs(node.durationMs)} · ${String(Math.round(node.shareRatio * 100))}% of active time`,
    describeSwitchCount(node),
  ];
  if (colorBy === "group") {
    const group = model.groups.find((candidate) => candidate.id === node.groupId);
    lines.push(group === undefined ? "Not in a group" : `Group ${String(group.index)}`);
  } else if (colorBy !== "tool") {
    const mix = colorBy === "category" ? node.categoryMix : node.projectMix;
    const prefix = colorBy === "category" ? "category:" : "project:";
    const top = mix[0];
    if (top !== undefined) {
      const name = top.id === null ? "Unassigned" : (organizationById.get(`${prefix}${top.id}`)?.label ?? top.id);
      const rest = mix.length > 1 ? ` and ${plural(mix.length - 1, colorBy === "category" ? "other category" : "other project", colorBy === "category" ? "other categories" : "other projects")}` : "";
      lines.push(`Mostly ${name} (${String(percentOf(top.durationMs, node.durationMs))}%)${rest}`);
    }
  }
  return lines;
}

interface Highlight {
  readonly nodeIds: ReadonlySet<string>;
  readonly linkIds: ReadonlySet<string>;
}

function highlightFor(
  selection: GraphSelection | null,
  view: ActivityGraphView,
  model: ActivityGraphModel,
): Highlight | null {
  if (selection === null) return null;
  const links = [...view.switchLinks, ...view.assignmentLinks];
  if (selection.kind === "node") {
    const touching = links.filter((link) => link.sourceId === selection.id || link.targetId === selection.id);
    return {
      nodeIds: new Set([selection.id, ...touching.flatMap((link) => [link.sourceId, link.targetId])]),
      linkIds: new Set(touching.map((link) => link.id)),
    };
  }
  if (selection.kind === "link") {
    const link = links.find((candidate) => candidate.id === selection.id);
    return link === undefined
      ? null
      : { nodeIds: new Set([link.sourceId, link.targetId]), linkIds: new Set([link.id]) };
  }
  const members = new Set(model.groups.find((group) => group.id === selection.id)?.toolIds ?? []);
  return {
    nodeIds: members,
    linkIds: new Set(
      view.switchLinks.filter((link) => members.has(link.sourceId) && members.has(link.targetId)).map((link) => link.id),
    ),
  };
}

export function nodeSizeRange(): { readonly min: number; readonly max: number } {
  return { min: readCssPxToken("--ds-graph-node-min", 10), max: readCssPxToken("--ds-graph-node-max", 48) };
}

/**
 * Diameter grows with the square root of time, so a node's area follows its duration.
 * The minimum only applies afterwards, so it keeps short tools visible without inflating the others.
 */
export function nodeDiameter(durationMs: number, maxDurationMs: number, range: { readonly min: number; readonly max: number }): number {
  if (maxDurationMs <= 0) return range.min;
  return Math.max(range.min, Math.round(range.max * Math.sqrt(Math.max(0, durationMs) / maxDurationMs)));
}

export function buildGraphRenderModel(input: {
  readonly model: ActivityGraphModel;
  readonly view: ActivityGraphView;
  readonly sizes: ReadonlyMap<string, number>;
  readonly colorBy: GraphColorBy;
  readonly selection: GraphSelection | null;
}): { readonly nodes: GraphRenderNode[]; readonly links: GraphRenderLink[] } {
  const { model, view, sizes, colorBy, selection } = input;
  const organizationById = organizationIndex(model);
  const highlight = highlightFor(selection, view, model);
  const labeled = new Set(
    view.nodes.filter((node) => node.kind === "tool").slice(0, ALWAYS_LABELED_TOOLS).map((node) => node.id),
  );
  const labelById = new Map(view.nodes.map((node) => [node.id, node.label]));

  const nodes = view.nodes.map((node): GraphRenderNode => {
    const highlighted = highlight?.nodeIds.has(node.id) ?? false;
    const dimmed = highlight !== null && !highlighted;
    return {
      id: node.id,
      kind: node.kind,
      label: node.label,
      size: sizes.get(node.id) ?? 10,
      colorVar: nodeColorVar(node, colorBy, organizationById),
      labelVisible: !dimmed && (node.kind !== "tool" || labeled.has(node.id) || highlighted),
      dimmed,
      selected: selection?.kind === "node" && selection.id === node.id,
      tooltipTitle: node.label,
      tooltipLines: [nodeKindLabel(node), ...nodeTooltip(node, model, colorBy, organizationById)],
    };
  });

  const maxSwitches = Math.max(1, ...view.switchLinks.map((link) => link.totalCount));
  const maxAssigned = Math.max(1, ...view.assignmentLinks.map((link) => link.durationMs));
  const switchLinks = view.switchLinks.map((link): GraphRenderLink => {
    const source = labelById.get(link.sourceId) ?? link.sourceId;
    const target = labelById.get(link.targetId) ?? link.targetId;
    const quick = link.quickVisitsForward + link.quickVisitsBackward;
    return {
      id: link.id,
      sourceId: link.sourceId,
      targetId: link.targetId,
      kind: "switch",
      width: 1 + 4 * Math.sqrt(link.totalCount / maxSwitches),
      colorVar: null,
      opacity: SWITCH_LINK_OPACITY,
      dashed: false,
      dimmed: highlight !== null && !highlight.linkIds.has(link.id),
      selected: selection?.kind === "link" && selection.id === link.id,
      tooltipTitle: `${source} ⇄ ${target}`,
      tooltipLines: [
        `${plural(link.totalCount, "switch", "switches")}`,
        `${String(link.forwardCount)} ${source} → ${target}`,
        `${String(link.backwardCount)} ${target} → ${source}`,
        ...(quick > 0 ? [plural(quick, "quick visit")] : []),
      ],
    };
  });
  const assignmentLinks = view.assignmentLinks.map((link): GraphRenderLink => {
    const target = organizationById.get(link.targetId);
    return {
      id: link.id,
      sourceId: link.sourceId,
      targetId: link.targetId,
      kind: link.kind,
      width: 1 + 2.5 * Math.sqrt(link.durationMs / maxAssigned),
      colorVar: organizationColorVar(target),
      opacity: ASSIGNMENT_LINK_OPACITY,
      dashed: true,
      dimmed: highlight !== null && !highlight.linkIds.has(link.id),
      selected: false,
      tooltipTitle: `${labelById.get(link.sourceId) ?? link.sourceId} → ${target?.label ?? link.targetId}`,
      tooltipLines: [`${formatDurationMs(link.durationMs)} assigned to this ${link.kind}`],
    };
  });
  return { nodes, links: [...switchLinks, ...assignmentLinks] };
}

/** Link strengths for the layout: frequent switches pull harder than assigned time. */
export function buildLayoutLinks(view: ActivityGraphView): GraphLayoutLink[] {
  const maxSwitches = Math.max(1, ...view.switchLinks.map((link) => link.totalCount));
  const maxAssigned = Math.max(1, ...view.assignmentLinks.map((link) => link.durationMs));
  return [
    ...view.switchLinks.map((link) => ({
      sourceId: link.sourceId,
      targetId: link.targetId,
      strength: Math.sqrt(link.totalCount / maxSwitches),
    })),
    ...view.assignmentLinks.map((link) => ({
      sourceId: link.sourceId,
      targetId: link.targetId,
      strength: 0.5 * Math.sqrt(link.durationMs / maxAssigned),
    })),
  ];
}
