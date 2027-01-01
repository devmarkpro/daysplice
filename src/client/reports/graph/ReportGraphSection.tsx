import { lazy, Suspense, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { CategoryV1, ProjectV1, ReportSourceIntervalV1, ReportSummaryResponseV1 } from "../../../contracts/index.ts";
import {
  buildActivityGraph,
  deriveActivityGraphInsights,
  formatDurationMs,
  selectActivityGraphView,
  type ActivityGraphFocusDepth,
  type ActivityGraphModel,
  type ActivityGraphView,
  type ActivityGraphViewOptions,
} from "../../../domain/index.ts";
import { usePhoneLayout } from "../../ui/usePhoneLayout.ts";
import { isCanvas2dAvailable } from "../echartsTheme.ts";
import { ReportIntervalsTable } from "../ReportIntervalsTable.tsx";
import reportStyles from "../ReportsWorkspace.module.css";
import type { GraphCanvasControls } from "./EChartsActivityGraph.tsx";
import {
  GraphInspector,
  NodeBadge,
  resolveGraphSelection,
  selectionIntervalIds,
  selectionKey,
  selectionTitle,
} from "./GraphInspector.tsx";
import { GraphInsightsList } from "./GraphInsightsList.tsx";
import { GraphTables } from "./GraphTables.tsx";
import {
  buildGraphRenderModel,
  buildLayoutLinks,
  nodeColorVar,
  nodeDiameter,
  nodeSizeRange,
  organizationIndex,
  resolveColorBy,
  type ActivityGraphUiState,
  type GraphColorBy,
  type GraphSelection,
} from "./graphPresentation.ts";
import styles from "./ReportGraph.module.css";

const LazyEChartsActivityGraph = lazy(() => import("./EChartsActivityGraph.tsx"));

const ZOOM_STEP = 1.3;
const DESKTOP_LAYOUT_ASPECT = 1.6;
const PHONE_LAYOUT_ASPECT = 0.9;
const ORGANIZATION_NODE_SCALE = 0.75;
const PAN_STEP_PX = 60;
const SEARCH_RESULT_LIMIT = 8;
const LEGEND_COLOR_LIMIT = 8;
const TOOL_LIMITS: readonly (number | null)[] = [25, 50, 100, null];
const SWITCH_MINIMUMS: readonly number[] = [1, 2, 3, 5, 10];
const COLOR_OPTIONS: readonly (readonly [GraphColorBy, string])[] = [
  ["category", "Category"],
  ["project", "Project"],
  ["group", "Group"],
  ["tool", "Tool"],
];

export interface ReportGraphSectionProps {
  readonly report: ReportSummaryResponseV1;
  readonly showChart: boolean;
  readonly projectMap: ReadonlyMap<string, ProjectV1>;
  readonly categoryMap: ReadonlyMap<string, CategoryV1>;
  /** The Focus brief switch threshold, so both sections agree on what counts as brief. */
  readonly briefVisitMaxMinutes: number;
  readonly state: ActivityGraphUiState;
  readonly onChangeState: (next: ActivityGraphUiState) => void;
  readonly onOpenIntervalInDayView: (interval: ReportSourceIntervalV1) => void;
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${String(count)} ${count === 1 ? singular : pluralForm}`;
}

function layoutKeyOf(view: ActivityGraphView): string {
  return [
    view.nodes.map((node) => node.id).join("|"),
    view.switchLinks.map((link) => link.id).join("|"),
    view.assignmentLinks.map((link) => link.id).join("|"),
  ].join("#");
}

function useNodeSizes(model: ActivityGraphModel, view: ActivityGraphView) {
  return useMemo(() => {
    const range = nodeSizeRange();
    // Tools share one scale across the whole range, so a local graph or a layer never resizes them.
    const maxToolMs = Math.max(1, ...model.tools.map((tool) => tool.durationMs));
    // Projects and categories collect time from many tools, so they get their own, smaller scale.
    const maxOrganizationMs = Math.max(1, ...[...model.projects, ...model.categories].map((node) => node.durationMs));
    const organizationRange = { min: range.min, max: Math.round(range.max * ORGANIZATION_NODE_SCALE) };
    return new Map(
      view.nodes.map((node) => [
        node.id,
        node.kind === "tool"
          ? nodeDiameter(node.durationMs, maxToolMs, range)
          : nodeDiameter(node.durationMs, maxOrganizationMs, organizationRange),
      ]),
    );
  }, [model, view]);
}

function ColorLegend({
  model,
  view,
  colorBy,
}: {
  readonly model: ActivityGraphModel;
  readonly view: ActivityGraphView;
  readonly colorBy: GraphColorBy;
}) {
  const organizationById = organizationIndex(model);
  const entries = new Map<string, string>();
  const groupIndex = new Map(model.groups.map((group) => [group.id, group.index]));
  for (const node of view.nodes) {
    if (node.kind !== "tool") continue;
    const colorVar = nodeColorVar(node, colorBy, organizationById);
    let name: string;
    if (colorBy === "group") {
      const index = node.groupId === null ? undefined : groupIndex.get(node.groupId);
      name = index === undefined ? "No group" : `Group ${String(index)}`;
    } else {
      const organizationId = colorBy === "category" ? node.dominantCategoryId : node.dominantProjectId;
      name =
        organizationId === null
          ? "Unassigned"
          : (organizationById.get(`${colorBy}:${organizationId}`)?.label ?? organizationId);
    }
    if (!entries.has(name)) entries.set(name, colorVar);
  }
  const shown = [...entries.entries()].slice(0, LEGEND_COLOR_LIMIT);
  return (
    <>
      {shown.map(([name, colorVar]) => (
        <li key={name}>
          <span className={`${styles.shape} ${styles.circle}`} style={{ "--row-tone": `var(${colorVar})` } as CSSProperties} aria-hidden="true" />
          {name}
        </li>
      ))}
      {entries.size > LEGEND_COLOR_LIMIT && <li>and {String(entries.size - LEGEND_COLOR_LIMIT)} more</li>}
    </>
  );
}

export function ReportGraphSection({
  report,
  showChart,
  projectMap,
  categoryMap,
  briefVisitMaxMinutes,
  state,
  onChangeState,
  onOpenIntervalInDayView,
}: ReportGraphSectionProps) {
  const baseId = useId();
  const headingId = `${baseId}-heading`;
  const hintId = `${baseId}-hint`;
  const searchId = `${baseId}-search`;
  const toolLimitId = `${baseId}-tools`;
  const minimumId = `${baseId}-minimum`;
  const controlsRef = useRef<GraphCanvasControls | null>(null);
  const [canvasUnavailable, setCanvasUnavailable] = useState(() => !isCanvas2dAvailable());
  const [showTables, setShowTables] = useState(false);
  const [query, setQuery] = useState("");

  const model = useMemo(
    () =>
      buildActivityGraph({
        intervals: report.intervals,
        coverageSpans: report.coverageSpans,
        incompleteRanges: report.incompleteRanges,
        projects: report.projects,
        categories: report.categories,
        briefVisitMaxMs: briefVisitMaxMinutes * 60_000,
      }),
    [report, briefVisitMaxMinutes],
  );
  const insights = useMemo(() => deriveActivityGraphInsights(model), [model]);
  const colorBy = resolveColorBy(state, model);
  const selection = resolveGraphSelection(model, state.selection);
  const validSelection: GraphSelection | null = selection === null ? null : state.selection;
  const selectedNodeId = selection?.kind === "node" ? selection.node.id : null;
  const focusNodeId = state.focusDepth !== null ? selectedNodeId : null;

  const { maxTools, minSwitches, showProjects, showCategories, hideUnlinked, focusDepth } = state;
  const baseView = useMemo(() => {
    const options: ActivityGraphViewOptions = {
      maxTools,
      minSwitches,
      showProjects,
      showCategories,
      hideUnlinked,
      focus: focusNodeId !== null && focusDepth !== null ? { nodeId: focusNodeId, depth: focusDepth } : null,
      keepNodeId: null,
    };
    return selectActivityGraphView(model, options);
  }, [model, maxTools, minSwitches, showProjects, showCategories, hideUnlinked, focusNodeId, focusDepth]);
  // Only rebuild the view for a selection the limits would hide, so a click never moves the layout.
  const keepNodeId =
    selectedNodeId !== null && !baseView.nodes.some((node) => node.id === selectedNodeId) ? selectedNodeId : null;
  const view = useMemo(
    () => (keepNodeId === null ? baseView : selectActivityGraphView(model, {
      maxTools,
      minSwitches,
      showProjects,
      showCategories,
      hideUnlinked,
      focus: null,
      keepNodeId,
    })),
    [baseView, keepNodeId, model, maxTools, minSwitches, showProjects, showCategories, hideUnlinked],
  );

  const sizes = useNodeSizes(model, view);
  const layoutKey = useMemo(() => layoutKeyOf(view), [view]);
  const layoutLinks = useMemo(() => buildLayoutLinks(view), [view]);
  // Phones get a squarer frame. A fixed ratio per layout keeps positions stable across resizes.
  const phone = usePhoneLayout();
  const render = useMemo(
    () =>
      buildGraphRenderModel({
        model,
        view,
        sizes,
        colorBy,
        selection: validSelection,
      }),
    [model, view, sizes, colorBy, validSelection],
  );

  const intervalById = useMemo(() => new Map(report.intervals.map((item) => [item.id, item])), [report.intervals]);
  const selectionIntervals = useMemo(() => {
    if (selection === null) return [];
    return selectionIntervalIds(model, selection)
      .map((id) => intervalById.get(id))
      .filter((item): item is ReportSourceIntervalV1 => item !== undefined)
      .sort((left, right) => Date.parse(left.start) - Date.parse(right.start));
  }, [selection, model, intervalById]);

  const searchResults = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (needle.length === 0) return [];
    return model.tools.filter((tool) => tool.label.toLocaleLowerCase().includes(needle)).slice(0, SEARCH_RESULT_LIMIT);
  }, [query, model.tools]);

  const patch = (next: Partial<ActivityGraphUiState>) => onChangeState({ ...state, ...next });
  const select = (next: GraphSelection | null) => {
    // A local graph follows the selected tool. Without a node selection it has nothing to center on.
    patch({ selection: next, focusDepth: next?.kind === "node" ? state.focusDepth : null });
  };

  function handleCanvasKey(event: KeyboardEvent<HTMLDivElement>) {
    const controls = controlsRef.current;
    if (controls === null) return;
    const actions: Record<string, () => void> = {
      ArrowLeft: () => controls.panBy(PAN_STEP_PX, 0),
      ArrowRight: () => controls.panBy(-PAN_STEP_PX, 0),
      ArrowUp: () => controls.panBy(0, PAN_STEP_PX),
      ArrowDown: () => controls.panBy(0, -PAN_STEP_PX),
      "+": () => controls.zoomBy(ZOOM_STEP),
      "=": () => controls.zoomBy(ZOOM_STEP),
      "-": () => controls.zoomBy(1 / ZOOM_STEP),
      "0": () => controls.fit(),
      Escape: () => select(null),
    };
    const action = actions[event.key];
    if (action === undefined) return;
    event.preventDefault();
    action();
  }

  const basisLabel = report.basis === "edited" ? "Edited" : "Observed";
  const incomplete =
    report.truncated || report.incompleteRanges.length > 0 || (report.webIncompleteRanges?.length ?? 0) > 0;
  const hasTools = model.tools.length > 0;
  const showCanvas = showChart && hasTools;
  const tablesVisible = hasTools && (!showChart || canvasUnavailable || showTables);
  const focusLabel =
    baseView.focusNodeId !== null && selection?.kind === "node" && focusDepth !== null
      ? `Local graph: ${plural(focusDepth, "step")} from ${selection.node.label}.`
      : null;

  return (
    <section id="graph" className={reportStyles.sectionPanel} aria-labelledby={headingId} data-testid="report-graph-section">
      <div className={reportStyles.sectionHeader}>
        <div>
          <h2 id={headingId} className={reportStyles.sectionTitle}>
            How do your tools connect?
          </h2>
          <p className={reportStyles.metaText} data-testid="graph-summary">
            {basisLabel} · {plural(model.tools.length, "tool")} · {plural(model.totals.switchCount, "switch", "switches")} across{" "}
            {plural(model.totals.pairCount, "pair")} · {plural(model.groups.length, "group")}
          </p>
          <p className={reportStyles.metaText}>
            Apps and sites grow with active time. A line means you switched directly between two tools, and idle, unknown
            or manual time in between breaks it.
          </p>
        </div>
        {showChart && hasTools && !canvasUnavailable && (
          <div className={reportStyles.controlsGroup}>
            <button
              type="button"
              className={reportStyles.secondaryButton}
              aria-expanded={showTables}
              onClick={() => setShowTables((value) => !value)}
            >
              {showTables ? "Hide tables" : "Show tables"}
            </button>
          </div>
        )}
      </div>

      {incomplete && (
        <p className={styles.notice} role="note">
          Part of this range couldn&apos;t be read, so switches next to those gaps are missing.
        </p>
      )}
      {model.totals.unattributedMs > 0 && (
        <p className={reportStyles.metaText} data-testid="graph-unattributed">
          {formatDurationMs(model.totals.unattributedMs)} of manual time has no app or website, so it isn&apos;t a tool in
          the graph. It still counts toward projects and categories.
        </p>
      )}

      {!hasTools ? (
        <div className={reportStyles.emptyState} data-testid="graph-empty-state">
          {model.totals.filteredActiveMs > 0
            ? "All active time in this range is manual time without an app or website, so there is nothing to connect."
            : "No app or website activity matches this range and filter."}
        </div>
      ) : (
        <>
          <div className={styles.toolbar} role="group" aria-label="Graph display">
            <div className={styles.search}>
              <label className={reportStyles.fieldLabel} htmlFor={searchId}>
                Find a tool
              </label>
              <input
                id={searchId}
                className={styles.searchInput}
                type="search"
                value={query}
                autoComplete="off"
                placeholder="App or website"
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  const [first] = searchResults;
                  if (event.key === "Enter" && first !== undefined) {
                    event.preventDefault();
                    select({ kind: "node", id: first.id });
                  }
                }}
              />
              {query.trim().length > 0 && (
                <ul className={styles.searchResults} aria-label="Matching tools">
                  {searchResults.length === 0 ? (
                    <li className={reportStyles.metaText}>No tool matches.</li>
                  ) : (
                    searchResults.map((tool) => (
                      <li key={tool.id}>
                        <button
                          type="button"
                          className={reportStyles.compactButton}
                          aria-pressed={selectedNodeId === tool.id}
                          onClick={() => select({ kind: "node", id: tool.id })}
                        >
                          <span className={styles.listLabel}>
                            <NodeBadge node={tool} />
                            {tool.label}
                          </span>
                        </button>
                      </li>
                    ))
                  )}
                </ul>
              )}
            </div>

            <div className={reportStyles.fieldGroup}>
              <span className={reportStyles.fieldLabel}>Color tools by</span>
              <div className={reportStyles.modeSwitch} role="group" aria-label="Color tools by">
                {COLOR_OPTIONS.map(([value, label]) => (
                  <button key={value} type="button" aria-pressed={colorBy === value} onClick={() => patch({ colorBy: value })}>
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className={reportStyles.fieldGroup}>
              <span className={reportStyles.fieldLabel}>Show</span>
              <div className={styles.toggles}>
                <button type="button" className={reportStyles.compactButton} aria-pressed={showProjects} onClick={() => patch({ showProjects: !showProjects })}>
                  Projects
                </button>
                <button type="button" className={reportStyles.compactButton} aria-pressed={showCategories} onClick={() => patch({ showCategories: !showCategories })}>
                  Categories
                </button>
                <button type="button" className={reportStyles.compactButton} aria-pressed={hideUnlinked} onClick={() => patch({ hideUnlinked: !hideUnlinked })}>
                  Only linked tools
                </button>
              </div>
            </div>

            <div className={reportStyles.fieldGroup}>
              <label className={reportStyles.fieldLabel} htmlFor={toolLimitId}>
                Tools shown
              </label>
              <select
                id={toolLimitId}
                className={reportStyles.compactSelect}
                value={maxTools === null ? "all" : String(maxTools)}
                onChange={(event) => patch({ maxTools: event.target.value === "all" ? null : Number(event.target.value) })}
              >
                {TOOL_LIMITS.map((limit) => (
                  <option key={String(limit)} value={limit === null ? "all" : String(limit)}>
                    {limit === null ? "All" : `${String(limit)} longest`}
                  </option>
                ))}
              </select>
            </div>

            <div className={reportStyles.fieldGroup}>
              <label className={reportStyles.fieldLabel} htmlFor={minimumId}>
                Minimum switches per line
              </label>
              <select
                id={minimumId}
                className={reportStyles.compactSelect}
                value={String(minSwitches)}
                onChange={(event) => patch({ minSwitches: Number(event.target.value) })}
              >
                {SWITCH_MINIMUMS.map((minimum) => (
                  <option key={minimum} value={String(minimum)}>
                    {minimum === 1 ? "Any switch" : `${String(minimum)} or more`}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {(view.hidden.toolCount > 0 || view.hidden.switchLinkCount > 0 || focusLabel !== null) && (
            <div className={styles.noticeRow} role="status" data-testid="graph-hidden-note">
              <p className={reportStyles.metaText}>
                {focusLabel !== null && `${focusLabel} `}
                Showing {plural(view.nodes.filter((node) => node.kind === "tool").length, "tool")} of {String(model.tools.length)}.
                {view.hidden.toolCount > 0 &&
                  ` ${plural(view.hidden.toolCount, "tool")} (${formatDurationMs(view.hidden.toolDurationMs)}) ${view.hidden.toolCount === 1 ? "is" : "are"} hidden.`}
                {view.hidden.switchLinkCount > 0 &&
                  ` ${plural(view.hidden.switchLinkCount, "line")} ${view.hidden.switchLinkCount === 1 ? "is" : "are"} hidden.`}
              </p>
              {focusLabel !== null && (
                <button type="button" className={reportStyles.compactButton} onClick={() => patch({ focusDepth: null })}>
                  Show whole graph
                </button>
              )}
            </div>
          )}
          {model.totals.switchCount === 0 && (
            <p className={styles.notice} data-testid="graph-no-switches">
              No direct switches in this range. Each tool was used between breaks, so every tool stands on its own.
            </p>
          )}

          <div className={styles.workspace}>
            <div className={styles.stage}>
              {showCanvas && (
                <>
                  <div
                    className={styles.canvasFrame}
                    role="group"
                    aria-label="Graph view. Arrow keys pan, plus and minus zoom, 0 fits the graph."
                    aria-describedby={hintId}
                    tabIndex={canvasUnavailable ? undefined : 0}
                    onKeyDown={handleCanvasKey}
                  >
                    <Suspense fallback={<p className={styles.loading} role="status">Loading graph…</p>}>
                      <LazyEChartsActivityGraph
                        ariaLabel={`Graph of ${plural(view.nodes.length, "node")} and ${plural(view.switchLinks.length, "switch line")}. The tables list every tool and pair.`}
                        nodes={render.nodes}
                        links={render.links}
                        layoutKey={layoutKey}
                        layoutLinks={layoutLinks}
                        layoutAspect={phone ? PHONE_LAYOUT_ASPECT : DESKTOP_LAYOUT_ASPECT}
                        controlsRef={controlsRef}
                        onSelectNode={(id) => select(id === null ? null : { kind: "node", id })}
                        onSelectLink={(id) => select({ kind: "link", id })}
                        onRenderFailed={() => setCanvasUnavailable(true)}
                      />
                    </Suspense>
                    {!canvasUnavailable && (
                      <div className={styles.viewControls}>
                        <button type="button" className={styles.viewButton} aria-label="Zoom in" onClick={() => controlsRef.current?.zoomBy(ZOOM_STEP)}>
                          +
                        </button>
                        <button type="button" className={styles.viewButton} aria-label="Zoom out" onClick={() => controlsRef.current?.zoomBy(1 / ZOOM_STEP)}>
                          −
                        </button>
                        <button type="button" className={styles.viewButton} onClick={() => controlsRef.current?.fit()}>
                          Fit
                        </button>
                      </div>
                    )}
                  </div>
                  <p id={hintId} className={styles.hint}>
                    Drag to pan. Pinch, or hold Ctrl or ⌘ and scroll, to zoom. Select a tool or a line for details.
                  </p>
                  <ul className={styles.legend} aria-label="Graph legend">
                    <li>
                      <span className={`${styles.shape} ${styles.circle}`} aria-hidden="true" />
                      App or website
                    </li>
                    {showProjects && (
                      <li>
                        <span className={`${styles.shape} ${styles.square}`} aria-hidden="true" />
                        Project
                      </li>
                    )}
                    {showCategories && (
                      <li>
                        <span className={`${styles.shape} ${styles.diamond}`} aria-hidden="true" />
                        Category
                      </li>
                    )}
                    <li>
                      <span className={styles.line} aria-hidden="true" />
                      Switches, thicker with more
                    </li>
                    {(showProjects || showCategories) && (
                      <li>
                        <span className={styles.dashed} aria-hidden="true" />
                        Assigned time
                      </li>
                    )}
                  </ul>
                  <ul className={styles.legend} aria-label="Tool colors">
                    {colorBy === "tool" && <li>Each tool keeps its color from Day.</li>}
                    {colorBy === "group" && (
                      <>
                        <li>Tools that switch mostly with each other share a group color:</li>
                        <ColorLegend model={model} view={view} colorBy={colorBy} />
                      </>
                    )}
                    {(colorBy === "category" || colorBy === "project") && (
                      <>
                        <li>Tools take the color of the {colorBy} with most of their time:</li>
                        <ColorLegend model={model} view={view} colorBy={colorBy} />
                      </>
                    )}
                  </ul>
                </>
              )}
            </div>
            <GraphInspector
              model={model}
              selection={selection}
              focusDepth={focusDepth}
              hiddenLayer={
                selection?.kind === "node" && selection.node.kind === "project" && !showProjects
                  ? "Projects"
                  : selection?.kind === "node" && selection.node.kind === "category" && !showCategories
                    ? "Categories"
                    : null
              }
              projectMap={projectMap}
              categoryMap={categoryMap}
              onSelect={select}
              onChangeFocusDepth={(depth: ActivityGraphFocusDepth | null) => patch({ focusDepth: depth })}
            />
          </div>

          <GraphInsightsList
            model={model}
            insights={insights}
            categoryName={(id) => categoryMap.get(id)?.name ?? "Unknown category"}
            selection={validSelection}
            onSelect={select}
          />

          {selection !== null && selectionIntervals.length > 0 && (
            <div className={reportStyles.heatmapDetailBox} role="region" aria-label={`Intervals behind ${selectionTitle(model, selection)}`}>
              <h3 className={reportStyles.detailHeading}>Intervals behind {selectionTitle(model, selection)}</h3>
              <ReportIntervalsTable
                ariaLabel={`Supporting intervals for ${selectionTitle(model, selection)}`}
                pageKey={`graph:${selectionKey(selection)}`}
                intervals={selectionIntervals}
                reportingTimeZone={report.reportingTimeZone}
                projectMap={projectMap}
                categoryMap={categoryMap}
                onOpenIntervalInDayView={onOpenIntervalInDayView}
              />
            </div>
          )}



          {tablesVisible && <GraphTables model={model} selection={validSelection} onSelect={select} />}
        </>
      )}
    </section>
  );
}
