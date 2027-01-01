import { useId, useState, type CSSProperties } from "react";
import type { CategoryV1, ProjectV1 } from "../../../contracts/index.ts";
import {
  categoryNodeId,
  formatDurationMs,
  projectNodeId,
  type ActivityGraphFocusDepth,
  type ActivityGraphGroup,
  type ActivityGraphModel,
  type ActivityGraphNode,
  type ActivityGraphOrganizationNode,
  type ActivityGraphShare,
  type ActivityGraphSwitchLink,
  type ActivityGraphToolNode,
} from "../../../domain/index.ts";
import { ToolIcon } from "../../ui/ToolIcon.tsx";
import reportStyles from "../ReportsWorkspace.module.css";
import {
  nodeKindLabel,
  percentOf,
  type GraphSelection,
} from "./graphPresentation.ts";
import styles from "./ReportGraph.module.css";

const NEIGHBOR_LIMIT = 8;
const MIX_LIMIT = 3;
const FOCUS_OPTIONS: readonly (ActivityGraphFocusDepth | null)[] = [null, 1, 2, 3];

export type ResolvedGraphSelection =
  | { readonly kind: "node"; readonly node: ActivityGraphNode }
  | { readonly kind: "link"; readonly link: ActivityGraphSwitchLink }
  | { readonly kind: "group"; readonly group: ActivityGraphGroup };

export function resolveGraphSelection(
  model: ActivityGraphModel,
  selection: GraphSelection | null,
): ResolvedGraphSelection | null {
  if (selection === null) return null;
  if (selection.kind === "link") {
    const link = model.switchLinks.find((candidate) => candidate.id === selection.id);
    return link === undefined ? null : { kind: "link", link };
  }
  if (selection.kind === "group") {
    const group = model.groups.find((candidate) => candidate.id === selection.id);
    return group === undefined ? null : { kind: "group", group };
  }
  const node = [...model.tools, ...model.projects, ...model.categories].find(
    (candidate) => candidate.id === selection.id,
  );
  return node === undefined ? null : { kind: "node", node };
}

/** Intervals behind a selection, in the order they happened. */
export function selectionIntervalIds(model: ActivityGraphModel, selection: ResolvedGraphSelection): readonly string[] {
  if (selection.kind === "node") return selection.node.intervalIds;
  if (selection.kind === "link") {
    return [...new Set(selection.link.transitions.flatMap((item) => [item.fromIntervalId, item.toIntervalId]))];
  }
  const members = new Set(selection.group.toolIds);
  return model.tools.filter((tool) => members.has(tool.id)).flatMap((tool) => tool.intervalIds);
}

export function selectionTitle(model: ActivityGraphModel, selection: ResolvedGraphSelection): string {
  if (selection.kind === "node") return selection.node.label;
  if (selection.kind === "group") return `Group ${String(selection.group.index)}`;
  const label = (id: string) => model.tools.find((tool) => tool.id === id)?.label ?? id;
  return `${label(selection.link.sourceId)} ⇄ ${label(selection.link.targetId)}`;
}

export function selectionKey(selection: ResolvedGraphSelection): string {
  if (selection.kind === "node") return selection.node.id;
  return selection.kind === "link" ? selection.link.id : selection.group.id;
}

export function groupName(group: ActivityGraphGroup, model: ActivityGraphModel): string {
  const labels = group.toolIds.map((id) => model.tools.find((tool) => tool.id === id)?.label ?? id);
  const [first, second] = labels;
  if (labels.length <= 2) return labels.join(" and ");
  return `${first ?? ""}, ${second ?? ""} and ${String(labels.length - 2)} more`;
}

export function NodeBadge({ node }: { readonly node: ActivityGraphNode }) {
  if (node.kind === "tool") {
    return <ToolIcon label={node.label} kind={node.attributionKind} size="compact" />;
  }
  return (
    <span
      className={`${styles.shape} ${node.kind === "project" ? styles.square : styles.diamond}`}
      style={{ "--row-tone": `var(--ds-color-${node.color})` } as CSSProperties}
      aria-hidden="true"
    />
  );
}

interface GraphInspectorProps {
  readonly model: ActivityGraphModel;
  readonly selection: ResolvedGraphSelection | null;
  readonly focusDepth: ActivityGraphFocusDepth | null;
  /** The layer a selected project or category needs before it can appear in the graph. */
  readonly hiddenLayer: "Projects" | "Categories" | null;
  readonly projectMap: ReadonlyMap<string, ProjectV1>;
  readonly categoryMap: ReadonlyMap<string, CategoryV1>;
  readonly onSelect: (selection: GraphSelection | null) => void;
  readonly onChangeFocusDepth: (depth: ActivityGraphFocusDepth | null) => void;
}

function MixList({
  title,
  shares,
  total,
  nameFor,
  shape,
  onSelectId,
}: {
  readonly title: string;
  readonly shares: readonly ActivityGraphShare[];
  readonly total: number;
  readonly nameFor: (id: string) => { readonly name: string; readonly colorVar: string };
  readonly shape: "circle" | "square";
  /** Selects the project or category node, which keeps those nodes reachable without the canvas. */
  readonly onSelectId: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  if (shares.length === 0) return null;
  const shown = expanded ? shares : shares.slice(0, MIX_LIMIT);
  const noun = title.toLowerCase();
  return (
    <div>
      <p className={styles.subheading}>{title}</p>
      <ul className={styles.list}>
        {shown.map((share) => {
          const resolved =
            share.id === null ? { name: "Unassigned", colorVar: "--ds-category-unassigned" } : nameFor(share.id);
          const content = (
            <>
              <span className={styles.listLabel}>
                <span
                  className={`${styles.shape} ${styles[shape]}`}
                  style={{ "--row-tone": `var(${resolved.colorVar})` } as CSSProperties}
                  aria-hidden="true"
                />
                {resolved.name}
              </span>
              <span className={styles.count}>
                {formatDurationMs(share.durationMs)} · {String(percentOf(share.durationMs, total))}%
              </span>
            </>
          );
          const { id } = share;
          return (
            <li key={id ?? "unassigned"}>
              {id === null ? (
                <span className={styles.mixRow}>{content}</span>
              ) : (
                <button type="button" className={styles.listButton} onClick={() => onSelectId(id)}>
                  {content}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {shares.length > MIX_LIMIT && (
        <button
          type="button"
          className={reportStyles.compactButton}
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
        >
          {expanded ? `Show the first ${String(MIX_LIMIT)} ${noun}` : `Show all ${String(shares.length)} ${noun}`}
        </button>
      )}
    </div>
  );
}

function neighborsOf(model: ActivityGraphModel, toolId: string) {
  const toolById = new Map(model.tools.map((tool) => [tool.id, tool]));
  return model.switchLinks
    .filter((link) => link.sourceId === toolId || link.targetId === toolId)
    .map((link) => {
      const outgoing = link.sourceId === toolId ? link.forwardCount : link.backwardCount;
      const neighborId = link.sourceId === toolId ? link.targetId : link.sourceId;
      return { link, neighbor: toolById.get(neighborId), outgoing, incoming: link.totalCount - outgoing };
    })
    .filter((entry): entry is typeof entry & { neighbor: ActivityGraphToolNode } => entry.neighbor !== undefined);
}

function ToolDetails({
  model,
  tool,
  onSelect,
  organizationName,
}: {
  readonly model: ActivityGraphModel;
  readonly tool: ActivityGraphToolNode;
  readonly onSelect: (selection: GraphSelection | null) => void;
  readonly organizationName: (kind: "project" | "category", id: string) => { readonly name: string; readonly colorVar: string };
}) {
  const neighbors = neighborsOf(model, tool.id);
  const group = model.groups.find((candidate) => candidate.id === tool.groupId);
  return (
    <>
      <dl className={styles.facts}>
        <dt>Active time</dt>
        <dd>
          {formatDurationMs(tool.durationMs)} ({String(Math.round(tool.shareRatio * 100))}%)
        </dd>
        <dt>Switches</dt>
        <dd>
          {tool.switchesIn + tool.switchesOut === 0
            ? "None"
            : `${String(tool.switchesIn + tool.switchesOut)} with ${String(tool.partnerCount)} ${tool.partnerCount === 1 ? "tool" : "tools"}`}
        </dd>
        {tool.switchesIn + tool.switchesOut > 0 && (
          <>
            <dt>Direction</dt>
            <dd>
              {String(tool.switchesOut)} out, {String(tool.switchesIn)} in
            </dd>
          </>
        )}
        {(tool.quickVisitsReceived > 0 || tool.quickVisitsHosted > 0) && (
          <>
            <dt>Quick visits</dt>
            <dd>
              {String(tool.quickVisitsReceived)} into it, {String(tool.quickVisitsHosted)} away and back
            </dd>
          </>
        )}
        {tool.flickerOnly && (
          <>
            <dt>Note</dt>
            <dd>Only sub-second browser captures beside its own site, so it never counts as a switch.</dd>
          </>
        )}
        {group !== undefined && (
          <>
            <dt>Group</dt>
            <dd>
              <button type="button" className={styles.rowButton} onClick={() => onSelect({ kind: "group", id: group.id })}>
                Group {String(group.index)}
              </button>
            </dd>
          </>
        )}
      </dl>
      {neighbors.length > 0 && (
        <div>
          <p className={styles.subheading}>Switches with</p>
          <ul className={styles.list}>
            {neighbors.slice(0, NEIGHBOR_LIMIT).map(({ link, neighbor, outgoing, incoming }) => (
              <li key={link.id}>
                <button
                  type="button"
                  className={styles.listButton}
                  aria-label={`${neighbor.label}: ${String(link.totalCount)} switches, ${String(outgoing)} out and ${String(incoming)} in`}
                  onClick={() => onSelect({ kind: "node", id: neighbor.id })}
                >
                  <span className={styles.listLabel}>
                    <NodeBadge node={neighbor} />
                    {neighbor.label}
                  </span>
                  <span className={styles.count}>
                    {String(link.totalCount)} ({String(outgoing)} out, {String(incoming)} in)
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {neighbors.length > NEIGHBOR_LIMIT && (
            <p className={reportStyles.metaText}>
              and {String(neighbors.length - NEIGHBOR_LIMIT)} more in the switches table
            </p>
          )}
        </div>
      )}
      <MixList
        title="Categories"
        shares={tool.categoryMix}
        total={tool.durationMs}
        nameFor={(id) => organizationName("category", id)}
        shape="circle"
        onSelectId={(id) => onSelect({ kind: "node", id: categoryNodeId(id) })}
      />
      <MixList
        title="Projects"
        shares={tool.projectMix}
        total={tool.durationMs}
        nameFor={(id) => organizationName("project", id)}
        shape="square"
        onSelectId={(id) => onSelect({ kind: "node", id: projectNodeId(id) })}
      />
    </>
  );
}

function OrganizationDetails({ model, node }: { readonly model: ActivityGraphModel; readonly node: ActivityGraphOrganizationNode }) {
  const links = node.kind === "project" ? model.projectLinks : model.categoryLinks;
  const linkedTools = links.filter((link) => link.targetId === node.id).length;
  const withoutTool = node.durationMs - node.toolDurationMs;
  return (
    <dl className={styles.facts}>
      <dt>Assigned time</dt>
      <dd>{formatDurationMs(node.durationMs)}</dd>
      <dt>Tools</dt>
      <dd>{String(linkedTools)}</dd>
      {withoutTool > 0 && (
        <>
          <dt>Without a tool</dt>
          <dd>{formatDurationMs(withoutTool)} of manual time</dd>
        </>
      )}
    </dl>
  );
}

function LinkDetails({ model, link }: { readonly model: ActivityGraphModel; readonly link: ActivityGraphSwitchLink }) {
  const label = (id: string) => model.tools.find((tool) => tool.id === id)?.label ?? id;
  const source = label(link.sourceId);
  const target = label(link.targetId);
  const quick = link.quickVisitsForward + link.quickVisitsBackward;
  return (
    <dl className={styles.facts}>
      <dt>Switches</dt>
      <dd>{String(link.totalCount)}</dd>
      <dt>{source} → {target}</dt>
      <dd>{String(link.forwardCount)}</dd>
      <dt>{target} → {source}</dt>
      <dd>{String(link.backwardCount)}</dd>
      {quick > 0 && (
        <>
          <dt>Quick visits</dt>
          <dd>
            {String(link.quickVisitsBackward)} into {source}, {String(link.quickVisitsForward)} into {target}
          </dd>
        </>
      )}
    </dl>
  );
}

function GroupDetails({
  model,
  group,
  categoryName,
  onSelect,
}: {
  readonly model: ActivityGraphModel;
  readonly group: ActivityGraphGroup;
  readonly categoryName: (id: string) => string;
  readonly onSelect: (selection: GraphSelection | null) => void;
}) {
  const members = group.toolIds
    .map((id) => model.tools.find((tool) => tool.id === id))
    .filter((tool): tool is ActivityGraphToolNode => tool !== undefined);
  return (
    <>
      <dl className={styles.facts}>
        <dt>Active time</dt>
        <dd>{formatDurationMs(group.durationMs)}</dd>
        <dt>Switches inside</dt>
        <dd>{String(group.internalSwitches)}</dd>
        <dt>Switches out</dt>
        <dd>{String(group.externalSwitches)}</dd>
        {group.dominantCategoryId !== null && (
          <>
            <dt>Mostly</dt>
            <dd>
              {categoryName(group.dominantCategoryId)} ({String(percentOf(group.dominantCategoryMs, group.durationMs))}%)
            </dd>
          </>
        )}
      </dl>
      <div>
        <p className={styles.subheading}>Tools</p>
        <ul className={styles.list}>
          {members.map((tool) => (
            <li key={tool.id}>
              <button type="button" className={styles.listButton} onClick={() => onSelect({ kind: "node", id: tool.id })}>
                <span className={styles.listLabel}>
                  <NodeBadge node={tool} />
                  {tool.label}
                </span>
                <span className={styles.count}>{formatDurationMs(tool.durationMs)}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

export function GraphInspector({
  model,
  selection,
  focusDepth,
  hiddenLayer,
  projectMap,
  categoryMap,
  onSelect,
  onChangeFocusDepth,
}: GraphInspectorProps) {
  const headingId = useId();
  const organizationName = (kind: "project" | "category", id: string) => {
    const entry = kind === "project" ? projectMap.get(id) : categoryMap.get(id);
    return {
      name: entry?.name ?? (kind === "project" ? "Unknown project" : "Unknown category"),
      colorVar: entry === undefined ? "--ds-category-unassigned" : `--ds-color-${entry.color}`,
    };
  };

  if (selection === null) {
    return (
      <aside className={styles.inspector} aria-labelledby={headingId} data-testid="graph-inspector">
        <h3 id={headingId} className={styles.inspectorHeading}>Nothing selected</h3>
        <p className={reportStyles.metaText}>
          Select a tool, a line or a group to see its time, switches and the intervals behind it.
          A local graph keeps only the tools a few steps away.
        </p>
      </aside>
    );
  }

  const title = selectionTitle(model, selection);
  const subtitle =
    selection.kind === "node"
      ? nodeKindLabel(selection.node)
      : selection.kind === "link"
        ? "Direct switches between two tools"
        : groupName(selection.group, model);

  return (
    <aside className={styles.inspector} data-active="true" aria-labelledby={headingId} data-testid="graph-inspector">
      <div className={styles.noticeRow}>
        <h3 id={headingId} className={styles.inspectorHeading}>
          {selection.kind === "node" && <NodeBadge node={selection.node} />}
          {title}
        </h3>
        <button type="button" className={reportStyles.compactButton} onClick={() => onSelect(null)}>
          Clear
        </button>
      </div>
      <p className={reportStyles.metaText}>{subtitle}</p>

      {selection.kind === "node" && hiddenLayer !== null && (
        <p className={reportStyles.metaText} data-testid="graph-hidden-layer">
          Turn on {hiddenLayer} to see it in the graph and open its local graph.
        </p>
      )}
      {selection.kind === "node" && hiddenLayer === null && (
        <div className={reportStyles.fieldGroup}>
          <span className={reportStyles.fieldLabel} id={`${headingId}-local`}>
            Local graph
          </span>
          <div role="group" aria-labelledby={`${headingId}-local`} className={reportStyles.modeSwitch}>
            {FOCUS_OPTIONS.map((depth) => (
              <button
                key={String(depth)}
                type="button"
                aria-pressed={focusDepth === depth}
                onClick={() => onChangeFocusDepth(depth)}
              >
                {depth === null ? "Off" : `${String(depth)} ${depth === 1 ? "step" : "steps"}`}
              </button>
            ))}
          </div>
        </div>
      )}

      {selection.kind === "node" && selection.node.kind === "tool" && (
        <ToolDetails
          key={selection.node.id}
          model={model}
          tool={selection.node}
          onSelect={onSelect}
          organizationName={organizationName}
        />
      )}
      {selection.kind === "node" && selection.node.kind !== "tool" && (
        <OrganizationDetails model={model} node={selection.node} />
      )}
      {selection.kind === "link" && <LinkDetails model={model} link={selection.link} />}
      {selection.kind === "group" && (
        <GroupDetails
          model={model}
          group={selection.group}
          onSelect={onSelect}
          categoryName={(id) => organizationName("category", id).name}
        />
      )}

    </aside>
  );
}
