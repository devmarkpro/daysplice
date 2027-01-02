import {
  memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type RefObject,
} from "react";
import type { CategoryV1, EditedTimelineSpanV1, ProjectV1 } from "../../contracts/index.ts";
import {
  dayOverview,
  dayStripTargets,
  describeStripTarget,
  foldSessionGaps,
  formatLocalDateInTimeZone,
  getSpanOrganization,
  getTimelineSpanContinuationGroupId, getTimelineSpanSelectionKey,
  matchesOrganizationFilter,
  reviewSessions,
  sessionStripRows,
  type DayStripRowSummary,
  type DayStripTarget,
  type EditedTimelineSpan,
  type ReviewSessionsOptions,
  type TimelineOrganizationFilter,
} from "../../domain/index.ts";
import { getOrganizationToneVar } from "./organizationColors.ts";
import { toolIdentity } from "./toolIdentity.ts";
import styles from "./DayReview.module.css";
import type { SelectedIntervalRef } from "./WeekTimelineGrid.tsx";

/** How long the readout confirms a tap. The list has already moved, so it only says where. */
const TOUCH_READOUT_MS = 2500;
/** The on-screen period of the Unknown hatch, matching the Unknown card's stripes. */
const HATCH_PX = 6;
const noProjects: readonly ProjectV1[] = [];

/** What the readout describes, and how the person got there. */
/** Kept as a position, so the target under a resting pointer follows a change of scale or filter. */
type Pointing =
  | { readonly input: "pointer"; readonly fraction: number; readonly x: number }
  | { readonly input: "touch"; readonly fraction: number };

type StripFeed = ReturnType<typeof foldSessionGaps<ReturnType<typeof reviewSessions>[number]>>;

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
}: {
  readonly selectedKey?: string | undefined;
  readonly onJump?: (selection: SelectedIntervalRef) => void;
  readonly grouped?: boolean;
  readonly spans: readonly EditedTimelineSpanV1[];
  readonly zone: string;
  readonly filter: TimelineOrganizationFilter;
  readonly panel: RefObject<HTMLElement | null>;
  readonly colorBy: "category" | "tool";
  readonly categories: readonly CategoryV1[];
  readonly projects?: readonly ProjectV1[];
  /** What **Sessions** groups with, such as saved Work Blocks, so the strip's rows match the list. */
  readonly sessionOptions?: ReviewSessionsOptions | undefined;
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
    () => overview && dayStripTargets(overview, feed ? sessionStripRows(feed) : undefined),
    [overview, feed],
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
    return describeStripTarget(target, spans, { zone, localDate, filter, names, input: how }, rowSummary(target));
  }
  const readout = marked ? describe(marked, input) : null;
  const spoken = activeTarget ? describe(activeTarget, "keyboard") : null;

  // Keep the readout inside the strip: centre it on its anchor, then shift it back from either edge.
  useLayoutEffect(() => {
    const bubble = readoutRef.current;
    const box = stripRef.current;
    const bar = svgRef.current?.getBoundingClientRect();
    if (!bubble || !box || !bar || !marked) return;
    const outer = box.getBoundingClientRect();
    const anchor = pointing?.input === "pointer" && pointedTarget !== null
      ? pointing.x
      : bar.left - outer.left + bar.width * (marked.from + marked.to) / 2;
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
    return strip.targets.flatMap((target, index) => {
      const item = feed?.[target.row];
      // A separator is one target, but its idle and unknown parts keep their own marks.
      if (target.kind === "gap" && item?.kind === "gap") {
        return item.members.map(({ span }, part) => mark(`${String(index)}:${String(part)}`, span, at(span.start), at(span.end), true));
      }
      const span = toneSpan(target, feed, spans, colorBy);
      if (!span) return [];
      const match = item?.kind === "session" ? item.group.totals.matching > 0 : matchesOrganizationFilter(span, filter);
      return [mark(String(index), span, target.from, target.to, match)];
    });
  }, [strip, overview, feed, filter, colorBy, colors, spans, hatchId]);

  if (!overview || !strip) return null;
  const { ticks } = overview;
  const selection = selectedTarget >= 0 ? strip.targets[selectedTarget] : undefined;
  const tone = marked ? toneSpan(marked, feed, spans, colorBy) : undefined;
  const hatchWidth = HATCH_PX * hatchScale;

  function jump(target: DayStripTarget) {
    const rows = panel.current?.querySelectorAll<HTMLElement>(`.${styles.timelineRow}`);
    const index = target.spanIndex;
    const targetMs = target.landMs;
    const chapters = Array.from(panel.current?.querySelectorAll<HTMLElement>("[data-story-end]") ?? []);
    const chapter =
      chapters.find((el) => {
        const endMs = Number(el.dataset["storyEndMs"]);
        return Number.isFinite(endMs) ? endMs > targetMs : Number(el.dataset["storyEnd"]) > index;
      }) ?? chapters.at(-1);
    const row = rows?.[index] ?? chapter;
    setActiveMs(target.kind === "uncovered" ? target.landMs : target.startMs);
    if (!row) return;
    const span = spans[index];
    if (span && Date.parse(span.start) <= targetMs && targetMs < Date.parse(span.end)) {
      onJump?.({
        selectionKey: getTimelineSpanSelectionKey(span),
        continuationGroupId: getTimelineSpanContinuationGroupId(span),
        localDate: formatLocalDateInTimeZone(targetMs, zone),
      });
    }
    clearMarker.current?.();
    row.dataset["landed"] = "true";
    const timer = window.setTimeout(() => delete row.dataset["landed"], 1800);
    clearMarker.current = () => {
      window.clearTimeout(timer);
      delete row.dataset["landed"];
    };
    row.scrollIntoView({ block: "center", inline: "nearest" });
    (row.querySelector("button") ?? row)?.focus({ preventScroll: true });
  }

  function fractionAt(event: MouseEvent) {
    const bar = svgRef.current?.getBoundingClientRect();
    if (!bar || bar.width === 0) return 0;
    return Math.min(1, Math.max(0, (event.clientX - bar.left) / bar.width));
  }

  function takeKeyboard() {
    // The keyboard takes over the readout from a resting pointer until the pointer moves again.
    setPointing(null);
    setKeyboard(true);
  }
  function moveTo(stop: number) {
    const target = strip?.targets[strip.stops[Math.min(Math.max(0, stop), stopCount - 1)] ?? -1];
    if (target) setActiveMs(target.startMs);
    takeKeyboard();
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
        {selection && <rect x={selection.from * 1000} width={Math.max(2, (selection.to - selection.from) * 1000)}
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
        aria-valuetext={spoken?.spoken ?? ""}
        min={0}
        max={Math.max(0, stopCount - 1)}
        step={1}
        value={currentStop}
        onChange={(event) => moveTo(event.currentTarget.valueAsNumber)}
        onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) takeKeyboard(); }}
        onBlur={() => setKeyboard(false)}
        onKeyDown={(event) => {
          if (event.key === "PageUp" || event.key === "PageDown") {
            event.preventDefault();
            moveTo(strip.stepByLabel(currentStop, event.key === "PageDown" ? 1 : -1));
          } else if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            if (activeTarget) jump(activeTarget);
          } else if (event.key === "Escape") {
            setKeyboard(false);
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
      </div>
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
        onPointerDown={(event) => { pointerType.current = event.pointerType; }}
        onPointerMove={(event) => {
          // Touch has no hover, and a scroll that starts on the strip should not light it up.
          if (event.pointerType === "touch") return;
          const fraction = fractionAt(event);
          if (dismissed && dismissed.target !== strip.targetAt(fraction)) setDismissed(null);
          // A mouse or pen takes over from a tap's confirmation at once.
          window.clearTimeout(touchTimer.current);
          setPointing({ input: "pointer", fraction, x: event.clientX - event.currentTarget.getBoundingClientRect().left });
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "touch") return;
          setPointing(null);
          setDismissed(null);
        }}
        onClick={(event) => {
          const fraction = fractionAt(event);
          const target = strip.targets[strip.targetAt(fraction)];
          if (!target) return;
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
      {readout && marked && (
        <div ref={readoutRef} className={styles.stripReadout} data-input={input} data-testid="strip-readout" aria-hidden="true">
          <strong>
            {tone && <i className={styles.stripSwatch} data-kind={tone.kind}
              style={tone.kind === "unknown" ? undefined : { background: segmentColor(tone, colorBy, colors) }} />}
            {readout.title}
          </strong>
          {readout.detail && <span>{readout.detail}</span>}
          <span className={styles.stripReadoutTime}>{readout.time}</span>
          {readout.outsideFilter && <span>Outside the filter</span>}
          {readout.hint && <span className={styles.stripReadoutHint}>{readout.hint}</span>}
        </div>
      )}
    </div>
  );
});
