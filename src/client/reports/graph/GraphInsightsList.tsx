import type { ReactNode } from "react";
import {
  formatDurationMs,
  type ActivityGraphInsights,
  type ActivityGraphModel,
} from "../../../domain/index.ts";
import { groupName } from "./GraphInspector.tsx";
import { percentOf, type GraphSelection } from "./graphPresentation.ts";
import styles from "./ReportGraph.module.css";

interface GraphInsightsListProps {
  readonly model: ActivityGraphModel;
  readonly insights: ActivityGraphInsights;
  readonly categoryName: (id: string) => string;
  readonly selection: GraphSelection | null;
  readonly onSelect: (selection: GraphSelection) => void;
}

interface InsightItem {
  readonly key: string;
  readonly selection: GraphSelection;
  readonly text: ReactNode;
}

function Card({
  title,
  items,
  selection,
  onSelect,
}: {
  readonly title: string;
  readonly items: readonly InsightItem[];
  readonly selection: GraphSelection | null;
  readonly onSelect: (selection: GraphSelection) => void;
}) {
  if (items.length === 0) return null;
  return (
    <section className={styles.insightCard} aria-label={title}>
      <h3>{title}</h3>
      <ul className={styles.list}>
        {items.map((item) => (
          <li key={item.key}>
            <button
              type="button"
              className={styles.listButton}
              aria-pressed={selection?.kind === item.selection.kind && selection.id === item.selection.id}
              onClick={() => onSelect(item.selection)}
            >
              <span className={styles.insightText}>{item.text}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${String(count)} ${count === 1 ? singular : pluralForm}`;
}

/** Each insight cites numbers from the tools and switches tables and selects what it describes. */
export function GraphInsightsList({ model, insights, categoryName, selection, onSelect }: GraphInsightsListProps) {
  const toolLabel = (id: string) => model.tools.find((tool) => tool.id === id)?.label ?? id;
  const briefMinutes = Math.round(model.briefVisitMaxMs / 60_000);

  const hubs = insights.hubs.map((hub) => ({
    key: hub.toolId,
    selection: { kind: "node", id: hub.toolId } as const,
    text: (
      <>
        <strong>{toolLabel(hub.toolId)}</strong> connects to {plural(hub.partnerCount, "tool")} through{" "}
        {plural(hub.switchCount, "switch", "switches")}.
      </>
    ),
  }));
  const pairs = insights.frequentPairs.map((link) => ({
    key: link.id,
    selection: { kind: "link", id: link.id } as const,
    text: (
      <>
        <strong>
          {toolLabel(link.sourceId)} ⇄ {toolLabel(link.targetId)}
        </strong>
        : {plural(link.totalCount, "switch", "switches")}, {String(link.forwardCount)} from{" "}
        {toolLabel(link.sourceId)} and {String(link.backwardCount)} from {toolLabel(link.targetId)}.
      </>
    ),
  }));
  const quickVisits = insights.quickVisits.map((visit) => ({
    key: `${visit.hostId}→${visit.visitedId}`,
    selection: { kind: "node", id: visit.visitedId } as const,
    text: (
      <>
        From <strong>{toolLabel(visit.hostId)}</strong> into <strong>{toolLabel(visit.visitedId)}</strong> and back
        within {String(briefMinutes)} min, {plural(visit.count, "time")}.
      </>
    ),
  }));
  const groups = insights.groups.map((group) => ({
    key: group.id,
    selection: { kind: "group", id: group.id } as const,
    text: (
      <>
        <strong>Group {String(group.index)}</strong>: {groupName(group, model)}. {formatDurationMs(group.durationMs)}
        {group.dominantCategoryId !== null
          ? `, ${String(percentOf(group.dominantCategoryMs, group.durationMs))}% ${categoryName(group.dominantCategoryId)}`
          : ""}
        , {plural(group.internalSwitches, "switch", "switches")} inside.
      </>
    ),
  }));
  const unassigned = insights.unassignedBesideCategory.map((item) => ({
    key: item.toolId,
    selection: { kind: "node", id: item.toolId } as const,
    text: (
      <>
        <strong>{toolLabel(item.toolId)}</strong>{" "}
        {item.unassignedShare >= 1
          ? "has no category"
          : `has no category for ${String(Math.round(item.unassignedShare * 100))}% of its time`}
        , and {String(item.categorySwitches)} of its{" "}
        {plural(item.switchCount, "switch", "switches")} are with {categoryName(item.categoryId)} tools.
      </>
    ),
  }));
  const firstUnlinked = insights.unlinked.toolIds[0];
  const unlinked =
    firstUnlinked === undefined
      ? []
      : [
          {
            key: "unlinked",
            selection: { kind: "node", id: firstUnlinked } as const,
            text: (
              <>
                <strong>{plural(insights.unlinked.toolCount, "tool")}</strong> (
                {formatDurationMs(insights.unlinked.durationMs)}) had no direct switch, such as{" "}
                {insights.unlinked.toolIds.map(toolLabel).join(", ")}.
              </>
            ),
          },
        ];

  const cards: readonly (readonly [string, readonly InsightItem[]])[] = [
    ["Most connected tools", hubs],
    ["Most frequent switches", pairs],
    ["Quick visits", quickVisits],
    ["Tools used together", groups],
    ["Unassigned beside classified work", unassigned],
    ["Used on their own", unlinked],
  ];
  if (cards.every(([, items]) => items.length === 0)) return null;
  return (
    <div className={styles.insights} data-testid="graph-insights">
      {cards.map(([title, items]) => (
        <Card key={title} title={title} items={items} selection={selection} onSelect={onSelect} />
      ))}
    </div>
  );
}
