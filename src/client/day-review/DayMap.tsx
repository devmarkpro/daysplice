import {
  memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type RefObject,
} from "react";
import { flushSync } from "react-dom";
import type { CategoryV1, EditedTimelineSpanV1, ProjectV1 } from "../../contracts/index.ts";
import {
  dayOverview,
  dayStripTargets,
  describeStripSelection,
  describeStripTarget,
  foldSessionGaps,
  formatLocalDateInTimeZone,
  getSpanOrganization,
  getTimelineSpanContinuationGroupId, getTimelineSpanSelectionKey,
  intervalStripRows,
  isFoldedGap,
  matchesOrganizationFilter,
  reviewSessions,
  selectionBands,
  sessionStripRows,
  stripSpanBounds,
  stripStretch,
  type DayStripReadout,
  type DayStripRowSummary,
  type DayStripTarget,
  type EditedTimelineSpan,
  type ReviewSessionsOptions,
  type TimelineOrganizationFilter,
} from "../../domain/index.ts";
import { EMPTY_DAY_SELECTION, getTimelineRowKey, type DaySelection } from "./daySelection.ts";
import { getOrganizationToneVar } from "./organizationColors.ts";
import { toolIdentity } from "./toolIdentity.ts";
import styles from "./DayReview.module.css";
import type { SelectedIntervalRef } from "./WeekTimelineGrid.tsx";

/** How long the readout confirms a tap. The list has already moved, so it only says where. */
const TOUCH_READOUT_MS = 2500;
/** The on-screen period of the Unknown hatch, matching the Unknown card's stripes. */
const HATCH_PX = 6;
/** How far a press moves before it selects a stretch instead of jumping. Touch also needs mostly sideways. */
const DRAG_PX = { mouse: 4, touch: 10 } as const;
/** Shift with the arrow keys announces the selection after this pause, so it doesn't talk over each step. */
const STATUS_PAUSE_MS = 700;
/** How long the row a jump lands on keeps its outline once it is on screen. */
const LANDED_MARKER_MS = 1800;
const noProjects: readonly ProjectV1[] = [];

/** What the readout describes, and how the person got there. */
/** Kept as a position, so the target under a resting pointer follows a change of scale or filter. */
type Pointing =
  | { readonly input: "pointer"; readonly fraction: number; readonly x: number }
  | { readonly input: "touch"; readonly fraction: number };

type StripFeed = ReturnType<typeof foldSessionGaps<ReturnType<typeof reviewSessions>[number]>>;

/** A press on the strip that may turn into a drag. */
interface Press {
  readonly pointerId: number;
  readonly type: string;
  readonly origin: number;
  readonly x: number;
  readonly y: number;
  active: boolean;
}

function pressMoved(press: Press, event: PointerEvent) {
  if (press.active) return true;
  const across = Math.abs(event.clientX - press.x);
  if (press.type !== "touch") return across >= DRAG_PX.mouse;
  return across >= DRAG_PX.touch && across > Math.abs(event.clientY - press.y);
}

/** The span that colors a target: the interval itself, a gap's idle time, or a session's leading tool or category. */
function toneSpan(target: DayStripTarget, feed: StripFeed | null, spans: readonly EditedTimelineSpan[], colorBy: "category" | "tool") {
  if (target.kind === "uncovered") return undefined;
  const item = feed?.[target.row];
  if (!item) return spans[target.spanIndex];
  if (item.kind === "gap") return item.members.find(({ span }) => span.kind === "idle")?.span ?? item.members[0]?.span;
  return (colorBy === "category" ? item.group.categories : item.group.tools)[0]?.span ?? item.group.members[0]?.span;
}

function segmentColor(span: EditedTimelineSpan, colorBy: "category" | "tool", colors: ReadonlyMap<string, string>) {
  if (span.kind !== "active" && span.kind !== "manual-entry") return "var(--ds-edge-strong)";
  if (colorBy === "category") {
    return colors.get(getSpanOrganization(span).categoryId ?? "") ?? "var(--ds-category-unassigned)";
  }
  return span.kind === "active"
    ? toolIdentity(span.site ?? span.app, span.site !== undefined).tone
    : "var(--ds-accent-apricot)";
}

export const DayMap = memo(function DayMap({
  grouped,
  foldBelowMs = 0,
  spans,
  zone,
  filter,
  panel,
  colorBy,
  categories,
  projects = noProjects,
  sessionOptions,
  selectedKey,
  onJump,
  selection,
}: {
  readonly selectedKey?: string | undefined;
  readonly onJump?: (selection: SelectedIntervalRef) => void;
  readonly grouped?: boolean;
  readonly foldBelowMs?: number;
  readonly spans: readonly EditedTimelineSpanV1[];
  readonly zone: string;
  readonly filter: TimelineOrganizationFilter;
  readonly panel: RefObject<HTMLElement | null>;
  readonly colorBy: "category" | "tool";
  readonly categories: readonly CategoryV1[];
  readonly projects?: readonly ProjectV1[];
  /** What **Sessions** groups with, such as saved Work Blocks, so the strip's rows match the list. */
  readonly sessionOptions?: ReviewSessionsOptions | undefined;
  /** The Day selection, only where the strip can select: Day in Edited with editing available. */
  readonly selection?: { readonly keys: DaySelection; readonly onChange: (keys: DaySelection) => void } | undefined;
}) {
  const hintId = useId();
  const hatchId = `strip-hatch-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const overview = useMemo(() => dayOverview(spans, zone), [spans, zone]);
  const localDate = spans[0] ? formatLocalDateInTimeZone(Date.parse(spans[0].start), zone) : "";
  const colors = useMemo(
    () => new Map(categories.map((item) => [item.id, getOrganizationToneVar(item.color)])),
    [categories],
  );
  const names = useMemo(() => ({
    categories: new Map(categories.map((item) => [item.id, item.name])),
    projects: new Map(projects.map((item) => [item.id, item.name])),
  }), [categories, projects]);
  // The same folded feed the Sessions list renders: sessions plus one separator per run of gaps.
  const feed = useMemo(() => {
    if (!overview || !grouped || !localDate) return null;
    return foldSessionGaps(reviewSessions(spans, localDate, filter, sessionOptions))
      .filter((item) => item.kind === "gap" || item.group.members.length > 0);
  }, [overview, grouped, localDate, spans, filter, sessionOptions]);
  const strip = useMemo(
    () =>
      overview &&
      dayStripTargets(
        overview,
        feed
          ? sessionStripRows(feed)
          : foldBelowMs > 0
            ? intervalStripRows(spans, foldBelowMs)
            : undefined,
      ),
    [overview, feed, spans, foldBelowMs],
  );

  const [pointing, setPointing] = useState<Pointing | null>(null);
  // Escape hides the readout for the target under the pointer until the pointer reaches another one.
  const [dismissed, setDismissed] = useState<{ readonly strip: unknown; readonly target: number } | null>(null);
  // The keyboard position is an instant, so it survives a filter, basis or Sessions change.
  const [activeMs, setActiveMs] = useState<number | null>(null);
  const [keyboard, setKeyboard] = useState(false);
  const [hatchScale, setHatchScale] = useState(1);
  const stripRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const readoutRef = useRef<HTMLDivElement>(null);
  const pointerType = useRef("mouse");
  const touchTimer = useRef<number | undefined>(undefined);
  const clearMarker = useRef<(() => void) | null>(null);
  useEffect(() => () => clearMarker.current?.(), [overview]);
  useEffect(() => () => window.clearTimeout(touchTimer.current), []);

  const bounds = useMemo(() => stripSpanBounds(spans, foldBelowMs), [spans, foldBelowMs]);
  const rowKeys = useMemo(() => spans.map(getTimelineRowKey), [spans]);
  const selectedKeys = selection?.keys;
  const bands = useMemo(
    () => (selectedKeys === undefined || selectedKeys.size === 0
      ? []
      : selectionBands(bounds, (index) => selectedKeys.has(rowKeys[index] ?? ""))),
    [bounds, rowKeys, selectedKeys],
  );
  const press = useRef<Press | null>(null);
  const [dragging, setDragging] = useState<{ readonly origin: number; readonly to: number; readonly x: number } | null>(null);
  // A drag or an Escape that ends a press still gets the click that follows it, which must not jump.
  const swallowClick = useRef(false);
  // Chromium rounds a click's clientX down to a whole pixel, while pointer events keep the fraction the readout
  // used. On a busy day several intervals share a pixel, so the click jumps from where the press was released.
  const releasedX = useRef<number | null>(null);
  // Where a Shift-click or Shift move extends from: the last drag's start or the last jump, as an instant.
  const [anchorMs, setAnchorMs] = useState<number | null>(null);
  const [status, setStatus] = useState("");
  const statusTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(statusTimer.current), []);
  // A delayed announcement belongs to the selection the strip made. A change from the rows, the bar or a new
  // day replaces that selection, so the announcement would describe something that no longer exists.
  const announcedKeys = useRef<DaySelection | null>(null);
  useEffect(() => {
    if (selectedKeys !== announcedKeys.current) window.clearTimeout(statusTimer.current);
  }, [selectedKeys]);
  const isDragging = dragging !== null;
  useEffect(() => {
    if (!isDragging) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      press.current = null;
      swallowClick.current = true;
      setDragging(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isDragging]);

  // On a phone the strip sticks to the top, and the batch bar sticks just below it.
  useEffect(() => {
    const box = stripRef.current;
    const host = panel.current;
    if (!box || !host || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => host.style.setProperty("--day-strip-height", `${String(box.offsetHeight)}px`));
    observer.observe(box);
    return () => {
      observer.disconnect();
      host.style.removeProperty("--day-strip-height");
    };
  }, [panel, overview]);

  // The strip stretches a 1000-unit drawing to its width, so the hatch is sized back into screen pixels.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? 0;
      if (width > 0) setHatchScale(1000 / width);
    });
    observer.observe(svg);
    return () => observer.disconnect();
  }, [strip]);

  const underPointer = strip && pointing ? strip.targetAt(pointing.fraction) : null;
  const pointedTarget = underPointer !== null && !(dismissed?.strip === strip && dismissed.target === underPointer)
    ? underPointer : null;
  useEffect(() => {
    if (pointedTarget === null || pointing?.input !== "pointer") return;
    // A readout that appears on hover can be dismissed without moving the pointer.
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setDismissed({ strip, target: pointedTarget }); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pointedTarget, pointing?.input, strip]);

  const selectedTargets = useMemo(() => {
    if (!strip || selectedKey === undefined) return [];
    return strip.targets.flatMap((target, index) => {
      if (target.kind === "uncovered") return [];
      const item = feed?.[target.row];
      if (item) {
        const members = item.kind === "gap" ? item.members : item.group.members;
        return members.some((member) => member.selectionKey === selectedKey) ? [index] : [];
      }
      const span = spans[target.spanIndex];
      return span !== undefined && getTimelineSpanSelectionKey(span) === selectedKey ? [index] : [];
    });
  }, [strip, feed, spans, selectedKey]);
  // A Work Block can split one capture across sessions that share its key, so the last jump picks the slice.
  const selectedTarget = selectedTargets.find((index) => {
    const target = strip?.targets[index];
    return target !== undefined && activeMs !== null && target.startMs <= activeMs && activeMs < target.endMs;
  }) ?? selectedTargets[0] ?? -1;

  const stopCount = strip?.stops.length ?? 0;
  // With no keyboard position yet, Tab starts on the selected interval, or on the first target.
  const startMs = activeMs ?? (selectedTarget >= 0 ? strip?.targets[selectedTarget]?.startMs : undefined);
  const currentStop = !strip ? 0 : startMs === undefined ? 0 : strip.stopAt(startMs);
  const activeTarget = strip?.targets[strip.stops[currentStop] ?? -1];
  const readoutTarget = pointedTarget ?? (keyboard && activeTarget ? strip?.stops[currentStop] ?? null : null);
  const input = pointing && pointedTarget !== null ? pointing.input : "keyboard";
  const marked = readoutTarget !== null ? strip?.targets[readoutTarget] : undefined;

  function rowSummary(target: DayStripTarget): DayStripRowSummary | undefined {
    const item = target.kind === "uncovered" ? undefined : feed?.[target.row];
    if (!item) return undefined;
    if (item.kind === "gap") return { kind: "gap", parts: item.parts };
    const { group } = item;
    return {
      kind: "session", label: group.block?.label, tools: group.tools, categories: group.categories,
      totals: group.totals, firstSpan: group.members[0]?.span ?? (spans[target.spanIndex] as EditedTimelineSpan),
    };
  }
  function describe(target: DayStripTarget, how: "pointer" | "keyboard" | "touch") {
    return describeStripTarget(target, spans, { zone, localDate, filter, names, input: how, selectable: selection !== undefined },
      rowSummary(target));
  }
  /** The stretch between two targets, and how the status and the drag readout describe it. */
  function stretchBetween(from: number, to: number) {
    const stretch = strip ? stripStretch(strip.targets, bounds, from, to) : null;
    if (!stretch) return null;
    const first = bounds[stretch.spanIndexes[0] ?? -1];
    const last = bounds[stretch.spanIndexes.at(-1) ?? -1];
    // Name the recorded time it takes, not the padding of a target at either end.
    const shown = first && last ? { startMs: first.startMs, endMs: last.endMs } : stretch;
    const outsideFilter = stretch.spanIndexes.filter((index) => {
      const span = spans[index];
      return span !== undefined && (span.kind === "active" || span.kind === "manual-entry") && !matchesOrganizationFilter(span, filter);
    }).length;
    return { stretch, summary: describeStripSelection(shown, stretch.spanIndexes, bounds, { zone, localDate, outsideFilter }) };
  }
  const drawn = dragging ? stretchBetween(dragging.origin, dragging.to) : null;
  const dragReadout: DayStripReadout | null = drawn && {
    title: drawn.summary.time, detail: drawn.summary.detail, time: "", outsideFilter: false, hint: "Release to select", spoken: "",
  };
  const readout = dragReadout ?? (marked ? describe(marked, input) : null);
  const inSelection = (target: DayStripTarget) => {
    const middleMs = (target.startMs + target.endMs) / 2;
    return bands.some((band) => band.startMs <= middleMs && middleMs < band.endMs);
  };
  const spoken = activeTarget ? describe(activeTarget, "keyboard") : null;
  const valueText = spoken && activeTarget && inSelection(activeTarget) ? `${spoken.spoken}, in the selection` : spoken?.spoken ?? "";

  // Keep the readout inside the strip: centre it on its anchor, then shift it back from either edge.
  useLayoutEffect(() => {
    const bubble = readoutRef.current;
    const box = stripRef.current;
    const bar = svgRef.current?.getBoundingClientRect();
    if (!bubble || !box || !bar || (!marked && !dragging)) return;
    const outer = box.getBoundingClientRect();
    const anchor = dragging
      ? dragging.x
      : pointing?.input === "pointer" && pointedTarget !== null
        ? pointing.x
        : marked ? bar.left - outer.left + bar.width * (marked.from + marked.to) / 2 : 0;
    const half = bubble.offsetWidth / 2;
    const left = Math.min(Math.max(anchor, half), Math.max(half, outer.width - half));
    bubble.style.setProperty("--readout-left", `${String(left)}px`);
  });

  // The marks only change with the data, so pointer moves re-render the overlay and the readout alone.
  const marks = useMemo(() => {
    if (!strip || !overview) return null;
    const extent = overview.endMs - overview.startMs;
    const at = (iso: string) => (Date.parse(iso) - overview.startMs) / extent;
    const mark = (key: string, span: EditedTimelineSpan, from: number, to: number, match: boolean) => {
      const active = span.kind === "active" || span.kind === "manual-entry";
      const width = 1000 * (to - from);
      return (
        <rect
          key={key}
          data-kind={span.kind}
          x={1000 * from}
          width={width}
          stroke="var(--ds-surface-slate)"
          strokeWidth={Math.min(1.5, width / 4)}
          y={active ? 0 : 9}
          height={active ? 24 : 6}
          // Unknown time keeps the Unknown hatch, so it reads differently from idle time and from a real gap.
          fill={span.kind === "unknown" ? `url(#${hatchId})` : segmentColor(span, colorBy, colors)}
          opacity={active && !match ? 0.25 : 1}
        />
      );
    };
    const targetMarks = strip.targets.flatMap((target, index) => {
      const item = feed?.[target.row];
      // A separator is one target, but its idle and unknown parts keep their own marks.
      if (target.kind === "gap" && item?.kind === "gap") {
        return item.members.map(({ span }, part) => mark(`${String(index)}:${String(part)}`, span, at(span.start), at(span.end), true));
      }
      const span = toneSpan(target, feed, spans, colorBy);
      if (!span) return [];
      const match = item?.kind === "session" ? item.group.totals.matching > 0 : matchesOrganizationFilter(span, filter);
      // An Intervals target may absorb folded gaps for hit-testing, while its mark keeps the span's true bounds.
      const from = target.kind === "interval" ? at(span.start) : target.from;
      const to = target.kind === "interval" ? at(span.end) : target.to;
      return [mark(String(index), span, from, to, match)];
    });
    // Folded gaps of a second or more (when the fold limit is above 1 s) keep their thin Unknown hatch on the strip.
    if (feed || foldBelowMs <= 1000) return targetMarks;
    const foldedUnknownMarks = spans.flatMap((span, index) =>
      span.durationMs >= 1000 && isFoldedGap(span, foldBelowMs)
        ? [mark(`folded:${String(index)}`, span, at(span.start), at(span.end), true)]
        : [],
    );
    return [...targetMarks, ...foldedUnknownMarks];
  }, [strip, overview, feed, filter, colorBy, colors, spans, hatchId, foldBelowMs]);

  if (!overview || !strip) return null;
  const { ticks } = overview;
  const landed = selectedTarget >= 0 ? strip.targets[selectedTarget] : undefined;
  const extent = overview.endMs - overview.startMs;
  const toX = (instantMs: number) => ((instantMs - overview.startMs) / extent) * 1000;
  const drawnBands = (spanIndexes: readonly number[]) => {
    const picked = new Set(spanIndexes);
    return selectionBands(bounds, (index) => picked.has(index));
  };
  const tone = marked ? toneSpan(marked, feed, spans, colorBy) : undefined;
  const hatchWidth = HATCH_PX * hatchScale;

  function jump(target: DayStripTarget) {
    const index = target.spanIndex;
    const targetMs = target.landMs;
    const listRow = () =>
      panel.current?.querySelector<HTMLElement>(
        `.${styles.timelineRow}[data-span-index="${String(index)}"]`,
      );
    const hasListRows = () =>
      panel.current !== null &&
      (panel.current.querySelector(`.${styles.timelineRow}`) !== null ||
        panel.current.querySelector(`.${styles.timelineList}`) !== null);
    const chapters = Array.from(panel.current?.querySelectorAll<HTMLElement>("[data-story-end]") ?? []);
    setActiveMs(target.kind === "uncovered" ? target.landMs : target.startMs);
    setAnchorMs(target.kind === "uncovered" ? target.landMs : target.startMs);
    if (!hasListRows() && chapters.length === 0) return;
    const span = spans[index];
    if (span && Date.parse(span.start) <= targetMs && targetMs < Date.parse(span.end)) {
      // A busy Intervals list mounts its rows in steps and always mounts the selected one, so selecting first
      // puts a row far down the list in the page before it is looked up.
      flushSync(() => onJump?.({
        selectionKey: getTimelineSpanSelectionKey(span),
        continuationGroupId: getTimelineSpanContinuationGroupId(span),
        localDate: formatLocalDateInTimeZone(targetMs, zone),
      }));
    }
    const chapter =
      chapters.find((el) => {
        const endMs = Number(el.dataset["storyEndMs"]);
        return Number.isFinite(endMs) ? endMs > targetMs : Number(el.dataset["storyEnd"]) > index;
      }) ?? chapters.at(-1);
    const row = listRow() ?? chapter;
    if (!row) return;
    clearMarker.current?.();
    row.dataset["landed"] = "true";
    // The marker's time counts from the first frame that shows it, since a far jump on a busy day can block longer.
    let timer = 0;
    let shown = 0;
    const painting = requestAnimationFrame(() => {
      shown = requestAnimationFrame(() => {
        timer = window.setTimeout(() => delete row.dataset["landed"], LANDED_MARKER_MS);
      });
    });
    clearMarker.current = () => {
      cancelAnimationFrame(painting);
      cancelAnimationFrame(shown);
      window.clearTimeout(timer);
      delete row.dataset["landed"];
    };
    row.scrollIntoView({ block: "center", inline: "nearest" });
    (row.querySelector("button") ?? row)?.focus({ preventScroll: true });
  }


  function fractionAt(event: MouseEvent) {
    return fractionAtX(event.clientX);
  }

  function fractionAtX(clientX: number) {
    const bar = svgRef.current?.getBoundingClientRect();
    if (!bar || bar.width === 0) return 0;
    return Math.min(1, Math.max(0, (clientX - bar.left) / bar.width));
  }

  /** Where a click happened: the release that made it, or the click itself when no press came first. */
  function clickedX(event: MouseEvent) {
    const released = releasedX.current;
    releasedX.current = null;
    return released !== null && Math.abs(released - event.clientX) < 1 ? released : event.clientX;
  }

  function takeKeyboard() {
    // The keyboard takes over the readout from a resting pointer until the pointer moves again.
    setPointing(null);
    setKeyboard(true);
  }
  function moveTo(stop: number) {
    const target = strip?.targets[strip.stops[Math.min(Math.max(0, stop), stopCount - 1)] ?? -1];
    if (target) setActiveMs(target.startMs);
    // A plain move starts a new anchor, as in a list.
    setAnchorMs(null);
    takeKeyboard();
  }
  function announce(text: string, when: "now" | "later") {
    window.clearTimeout(statusTimer.current);
    if (when === "now") setStatus(text);
    else statusTimer.current = window.setTimeout(() => setStatus(text), STATUS_PAUSE_MS);
  }
  /** Replaces the selection with the intervals between two targets. */
  function selectBetween(from: number, to: number, when: "now" | "later") {
    const picked = selection && stretchBetween(from, to);
    if (!selection || !picked) return;
    const keys = new Set(picked.stretch.spanIndexes.flatMap((index) => rowKeys[index] ?? []));
    announcedKeys.current = keys;
    selection.onChange(keys);
    announce(picked.summary.status, when);
  }
  /** The target a Shift-click or Shift move extends from: the anchor, or else the current position. */
  function anchorTarget() {
    if (!strip) return null;
    return strip.stops[anchorMs === null ? currentStop : strip.stopAt(anchorMs)] ?? null;
  }
  /** The stop a Shift key moves to, or null for other keys. */
  function shiftStop(key: string) {
    if (!strip) return null;
    switch (key) {
      case "ArrowRight": case "ArrowUp": return Math.min(stopCount - 1, currentStop + 1);
      case "ArrowLeft": case "ArrowDown": return Math.max(0, currentStop - 1);
      case "PageDown": return strip.stepByLabel(currentStop, 1);
      case "PageUp": return strip.stepByLabel(currentStop, -1);
      case "Home": return 0;
      case "End": return stopCount - 1;
      default: return null;
    }
  }

  return (
    <div
      ref={stripRef}
      className={styles.dayMap}
      data-testid="day-strip"
      // Ticks are wider or narrower across a daylight-saving change, so each column follows its real length.
      style={{ gridTemplateColumns: ticks.map(({ from, to }) => `minmax(0, ${(to - from) * ticks.length}fr)`).join(" ") }}
    >
      <svg ref={svgRef} viewBox="0 0 1000 24" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <pattern id={hatchId} patternUnits="userSpaceOnUse" width={hatchWidth} height={HATCH_PX}>
            <polygon fill="var(--ds-edge-strong)" points={[
              [0, HATCH_PX], [hatchWidth / 3, HATCH_PX], [hatchWidth * 4 / 3, 0], [hatchWidth, 0],
            ].map((point) => point.join(",")).join(" ")} />
            <polygon fill="var(--ds-edge-strong)" points={[
              [-hatchWidth, HATCH_PX], [-hatchWidth * 2 / 3, HATCH_PX], [hatchWidth / 3, 0], [0, 0],
            ].map((point) => point.join(",")).join(" ")} />
          </pattern>
        </defs>
        {marks}
        {(drawn ? drawnBands(drawn.stretch.spanIndexes) : bands).map((band) => {
          const x = toX(band.startMs);
          const width = Math.max(2, toX(band.endMs) - x);
          return (
            <g key={band.startMs} data-testid="selected-range">
              <rect x={x} width={width} y={1} height={22} fill="none" stroke="var(--ds-surface-slate)" strokeWidth={4}
                vectorEffect="non-scaling-stroke" />
              <rect x={x} width={width} y={1} height={22} fill="var(--ds-strip-range-fill)" stroke="var(--ds-accent-apricot)"
                strokeWidth={2} vectorEffect="non-scaling-stroke" />
            </g>
          );
        })}
        {landed && <rect x={landed.from * 1000} width={Math.max(2, (landed.to - landed.from) * 1000)}
          data-testid="selected-time-mark" y={1} height={22} fill="none" stroke="var(--ds-text-primary)"
          strokeWidth={2} vectorEffect="non-scaling-stroke" />}
        {marked && <rect x={marked.from * 1000} width={Math.max(2, (marked.to - marked.from) * 1000)}
          data-testid="pointed-time-mark" y={2} height={20} fill="none" stroke="var(--ds-text-primary)"
          strokeWidth={1.5} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />}
        {pointing?.input === "pointer" && <line x1={pointing.fraction * 1000} x2={pointing.fraction * 1000} y1={0} y2={24}
          className={styles.stripCursor} vectorEffect="non-scaling-stroke" />}
      </svg>
      <input
        type="range"
        className={styles.stripInput}
        aria-label="Jump to time"
        aria-describedby={hintId}
        aria-valuetext={valueText}
        min={0}
        max={Math.max(0, stopCount - 1)}
        step={1}
        value={currentStop}
        onChange={(event) => moveTo(event.currentTarget.valueAsNumber)}
        onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) takeKeyboard(); }}
        onBlur={() => setKeyboard(false)}
        onKeyDown={(event) => {
          const to = selection && event.shiftKey ? shiftStop(event.key) : null;
          if (to !== null) {
            // Shift extends from where the first Shift move started, and the value follows the moving end.
            event.preventDefault();
            const from = anchorTarget();
            const end = strip.targets[strip.stops[to] ?? -1];
            if (from === null || !end) return;
            setAnchorMs(strip.targets[from]?.startMs ?? null);
            setActiveMs(end.startMs);
            takeKeyboard();
            selectBetween(from, strip.stops[to] ?? from, "later");
          } else if (event.key === "PageUp" || event.key === "PageDown") {
            event.preventDefault();
            moveTo(strip.stepByLabel(currentStop, event.key === "PageDown" ? 1 : -1));
          } else if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            if (activeTarget) jump(activeTarget);
          } else if (event.key === "Escape") {
            // The first Escape hides the readout, as on hover. With nothing left to hide, it clears the selection.
            if (keyboard) {
              setKeyboard(false);
            } else if (selection && selection.keys.size > 0) {
              selection.onChange(EMPTY_DAY_SELECTION);
              announce("Selection cleared", "now");
            }
          } else if (!keyboard) {
            takeKeyboard();
          }
        }}
      />
      {/* Touch screen readers have no Enter key, so the jump also has a button right after the strip. Swiping reaches
          it, and it stays out of the Tab order because keyboard users press Enter on the strip. */}
      <button type="button" tabIndex={-1} className={styles.stripJump} onClick={() => { if (activeTarget) jump(activeTarget); }}>
        Jump to the chosen time
      </button>
      <div id={hintId} hidden>
        {feed ? "Arrow keys move between sessions and breaks" : "Arrow keys move between intervals"}, Page Up and Page Down
        move by a label, and Enter jumps to it in the list.
        {selection && " Shift with the same keys selects the intervals in between, and Escape clears the selection."}
      </div>
      <div className={styles.srOnly} role="status" aria-atomic="true">{status}</div>
      {ticks.map(({ label, from }) => (
        <span key={from} className={styles.stripTick} data-tick={label} aria-hidden="true">
          <span>
            {label.slice(0, 5)}
            {label.includes("(") && <small>{label.slice(label.indexOf("("))}</small>}
          </span>
        </span>
      ))}
      {/* The pointer surface covers the marks and labels. The keyboard and screen readers use the input and its
          button above instead, so it stays hidden from them. */}
      <div
        className={styles.stripSurface}
        data-testid="strip-surface"
        aria-hidden="true"
        onPointerDown={(event) => {
          // One pointer owns a drag. A second finger can't take it over or end it.
          if (press.current?.active) return;
          pointerType.current = event.pointerType;
          swallowClick.current = false;
          press.current = selection && event.button === 0 && !event.shiftKey
            ? { pointerId: event.pointerId, type: event.pointerType, origin: strip.targetAt(fractionAt(event)),
                x: event.clientX, y: event.clientY, active: false }
            : null;
        }}
        onPointerMove={(event) => {
          const held = press.current;
          if (held?.pointerId === event.pointerId) {
            // A mouse released outside the strip before it moved far enough never sends pointerup here.
            if (event.pointerType !== "touch" && event.buttons === 0) press.current = null;
            else if (pressMoved(held, event)) {
              if (!held.active) {
                held.active = true;
                // Capture keeps the drag going past the strip's ends.
                event.currentTarget.setPointerCapture(event.pointerId);
                window.clearTimeout(touchTimer.current);
                setPointing(null);
              }
              setDragging({ origin: held.origin, to: strip.targetAt(fractionAt(event)),
                x: event.clientX - event.currentTarget.getBoundingClientRect().left });
              return;
            }
          }
          // Touch has no hover, and a scroll that starts on the strip should not light it up.
          if (event.pointerType === "touch") return;
          const fraction = fractionAt(event);
          if (dismissed && dismissed.target !== strip.targetAt(fraction)) setDismissed(null);
          // A mouse or pen takes over from a tap's confirmation at once.
          window.clearTimeout(touchTimer.current);
          setPointing({ input: "pointer", fraction, x: event.clientX - event.currentTarget.getBoundingClientRect().left });
        }}
        onPointerUp={(event) => {
          // The click, if any, follows in the same task, so a release it didn't use never reaches a later click.
          releasedX.current = event.button === 0 ? event.clientX : null;
          window.setTimeout(() => { releasedX.current = null; }, 0);
          const held = press.current;
          if (held?.pointerId !== event.pointerId) return;
          press.current = null;
          if (!held.active) return;
          swallowClick.current = true;
          setDragging(null);
          const to = strip.targetAt(fractionAt(event));
          const end = strip.targets[to];
          setAnchorMs(strip.targets[held.origin]?.startMs ?? null);
          if (end) setActiveMs(end.kind === "uncovered" ? end.landMs : end.startMs);
          selectBetween(held.origin, to, "now");
        }}
        // The browser takes over a vertical swipe as a scroll and cancels the press.
        onPointerCancel={(event) => {
          if (press.current?.pointerId !== event.pointerId) return;
          press.current = null;
          setDragging(null);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "touch") return;
          setPointing(null);
          setDismissed(null);
        }}
        onClick={(event) => {
          const x = clickedX(event);
          if (swallowClick.current) {
            swallowClick.current = false;
            return;
          }
          // A tap from another finger during a drag doesn't jump.
          if (press.current?.active) return;
          const fraction = fractionAtX(x);
          const clicked = strip.targetAt(fraction);
          const target = strip.targets[clicked];
          if (!target) return;
          if (selection && event.shiftKey) {
            const from = anchorTarget() ?? clicked;
            setAnchorMs(strip.targets[from]?.startMs ?? null);
            setActiveMs(target.kind === "uncovered" ? target.landMs : target.startMs);
            selectBetween(from, clicked, "now");
            return;
          }
          jump(target);
          if (pointerType.current !== "touch") return;
          setPointing({ input: "touch", fraction });
          window.clearTimeout(touchTimer.current);
          touchTimer.current = window.setTimeout(
            () => setPointing((current) => (current?.input === "touch" ? null : current)),
            TOUCH_READOUT_MS,
          );
        }}
      />
      {readout && (dragReadout || marked) && (
        <div ref={readoutRef} className={styles.stripReadout} data-input={dragReadout ? "pointer" : input}
          data-testid="strip-readout" aria-hidden="true">
          <strong>
            {!dragReadout && tone && <i className={styles.stripSwatch} data-kind={tone.kind}
              style={tone.kind === "unknown" ? undefined : { background: segmentColor(tone, colorBy, colors) }} />}
            {readout.title}
          </strong>
          {readout.detail && <span>{readout.detail}</span>}
          {readout.time && <span className={styles.stripReadoutTime}>{readout.time}</span>}
          {readout.outsideFilter && <span>Outside the filter</span>}
          {readout.hint && <span className={styles.stripReadoutHint}>{readout.hint}</span>}
        </div>
      )}
    </div>
  );
});
