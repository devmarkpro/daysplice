import { WatcherDetails } from "./WatcherDetails.tsx";
import { createPortal } from "react-dom";
import { Fragment, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import type {
  BatchAssignUpdateWorkBlockV1,
  CapturedWorkBlockV1,
  CategoryV1,
  EditedTimelineSpanV1,
  HiddenTimelineSpanV1,
  ProjectV1,
  SpanFieldOverrideV1,
  TimelineSpanV1,
} from "../../contracts/index.ts";
import {
  collapseSubSecondFlickers,
  computeEvidenceFingerprintForRange,
  findRepairableLegacyCorrections,
  findUnclaimedActiveRunsInRange,
  foldSessionGaps,
  formatDurationMs,
  formatExactDurationMs,
  formatLocalDateTimePreview,
  formatLocalTimeInTimeZone,
  formatOrganizationLabel,
  formatShortLocalDateLabel,
  getSpanOrganization,
  getTimelineSpanSelectionKey,
  hasActiveOrganizationFilter,
  isFoldedGap,
  isWatcherSeam,
  matchesOrganizationFilter,
  planRangeSelection,
  reviewLabel,
  describeStripSelection,
  reviewSessions,
  reviewWeek,
  selectionBands,
  stripSpanBounds,
  SUB_SECOND_FLICKER_MS,
  type CollapsedMemberItem,
  type EditedTimelineSpan,
  type ReviewMember,
  type SessionGap,
  type TimelineOrganizationFilter,
  type WeeklyTimelineSliceResult,
} from "../../domain/index.ts";
import { BatchAssignControls, type BatchAssignSubmission } from "./BatchAssignControls.tsx";
import batchCss from "./BatchAssignControls.module.css";
import { EvidencePager, useEvidencePage } from "./EvidencePager.tsx";
import { DayReviewIcon } from "./Icons.tsx";
import { ToolIcon } from "../ui/ToolIcon.tsx";
import { ToolIconStack, type ToolIconStackItem } from "../ui/ToolIconStack.tsx";
import { getOrganizationToneVar } from "./organizationColors.ts";
import { toMinimalSourceAnchors, type TimelineCardEditHandlers } from "./TimelineCardList.tsx";
import { toolIdentity } from "./toolIdentity.ts";
import { getTimelineRowKey, isSpanSelectedInDay, type DaySelection } from "./daySelection.ts";
import type { SelectedIntervalRef, WeekScrollPosition } from "./WeekTimelineGrid.tsx";
import styles from "./DayReview.module.css";
import css from "./SessionReview.module.css";

import { TitleChoice, type TitleReviewState } from "../ai/TitlePanel.tsx";

interface SharedProps {
  autoLabels?: ReadonlySet<string>;
  titleReview?: TitleReviewState | undefined;
  titleControl?: React.ReactNode;
  spans: readonly EditedTimelineSpanV1[];
  zone: string;
  filter: TimelineOrganizationFilter;
  projects: readonly ProjectV1[];
  categories: readonly CategoryV1[];
  basis: "observed" | "edited";
  colorBy: "tool" | "category";
  handlers: TimelineCardEditHandlers | undefined;
  onInspect: (target: SelectedIntervalRef) => void;
  onSwitchToEdited?: (() => void) | undefined;
  deviceId?: string;
  workBlocks?: readonly CapturedWorkBlockV1[];
  observedSpans?: readonly TimelineSpanV1[];
  fieldOverrides?: readonly SpanFieldOverrideV1[];
  hiddenSpans?: readonly HiddenTimelineSpanV1[];
  rangeStartIso?: string;
  rangeEndIso?: string;
  rangeIncomplete?: boolean;
  foldBelowMs?: number;
}
type Group = ReturnType<typeof reviewSessions>[number];
function tone(span: EditedTimelineSpan, props: SharedProps) {
  if (props.colorBy === "category") {
    const category = props.categories.find((item) => item.id === getSpanOrganization(span).categoryId);
    return category ? getOrganizationToneVar(category.color) : "var(--ds-category-unassigned)";
  }
  return span.kind === "active"
    ? toolIdentity(reviewLabel(span), !!span.site).tone
    : "var(--ds-accent-apricot)";
}
function time(iso: string, zone: string, date: string, milliseconds = false) {
  return formatLocalDateTimePreview(iso, zone, date, { milliseconds });
}
function memberTime({ span, localDate }: ReviewMember, zone: string) {
  return `${time(span.start, zone, localDate, span.durationMs < 1000)} – ${time(span.end, zone, localDate, span.durationMs < 1000)}`;
}

function captureDuration(ms: number) {
  return ms < 1000 ? `${ms} ms` : formatExactDurationMs(ms);
}

function MemberRow({
  item,
  originals,
  props,
}: {
  item: ReviewMember;
  originals: ReadonlyMap<string, EditedTimelineSpanV1>;
  props: SharedProps;
}) {
  const { zone, handlers, onInspect } = props;
  const { span, selectionKey, localDate } = item;
  const original = originals.get(item.continuationGroupId);
  const entry =
    span.kind === "manual-entry"
      ? handlers?.savedEntries.find((e) => e.id === span.entryId)
      : undefined;
  const label = reviewLabel(span);
  const classifiable = span.kind === "active" || span.kind === "manual-entry";
  const categoryLabel = classifiable && props.colorBy === "category"
    ? formatOrganizationLabel(props.categories.find((category) => category.id === span.categoryId)) ?? "Unassigned"
    : null;
  const range = memberTime(item, zone);
  return (
    <div
      className={css.member}
      role="group"
      aria-label={[label, categoryLabel, range].filter(Boolean).join(" ")}
      data-muted={!matchesOrganizationFilter(span, props.filter)}
    >
      <span className={css.memberLabel}>
        <strong className={css.captureName}>
          {classifiable && <i aria-hidden="true" style={{ backgroundColor: tone(span, props) }} />}
          {span.kind === "active" && (
            <ToolIcon label={label} kind={span.site !== undefined ? "site" : "app"} size="compact" />
          )}
          {label}
        </strong>
        {categoryLabel && <small>{categoryLabel}</small>}
        <small>{range}</small>
      </span>
      <span className={css.captureDuration}>{captureDuration(span.durationMs)}</span>
      <div className={css.memberActions}>
        {handlers && (entry || original?.kind === "active") && (
          <button
            type="button"
            data-edit-start={span.start}
            data-edit-entry={entry?.id}
            data-edit-date={localDate}
            data-edit-scope="sessions"
            disabled={handlers.isMutating}
            aria-haspopup="dialog"
            onClick={(event) => {
              if (entry)
                handlers.onEditEntry(event.currentTarget, entry, { hideNoteUntilRevealed: true });
              else if (original?.kind === "active")
                handlers.onCorrectCaptured(event.currentTarget, {
                  originLabel: `Captured ${label}`,
                  suggestedLabel: label,
                  anchorStart: original.start,
                  anchorEnd: original.end,
                  sourceAnchors: toMinimalSourceAnchors(original.sources),
                  projectId: original.projectId ?? null,
                  categoryId: original.categoryId ?? null,
                });
            }}
          >
            Edit
          </button>
        )}
        <button
          type="button"
          onClick={() =>
            onInspect({ localDate, selectionKey, continuationGroupId: item.continuationGroupId })
          }
        >
          Inspect
        </button>
      </div>
    </div>
  );
}

function QuickSwitches({ entry, originals, props }: {
  readonly entry: Extract<CollapsedMemberItem, { kind: "flicker-group" }>;
  readonly originals: ReadonlyMap<string, EditedTimelineSpanV1>;
  readonly props: SharedProps;
}) {
  const [open, setOpen] = useState(false);
  const page = useEvidencePage(entry.members.length, 8);
  const labels = entry.distinctLabels.slice(0, 3);
  const extra = entry.distinctLabels.length - labels.length;
  const date = entry.members[0]?.localDate;
  const switchTools = useMemo<readonly ToolIconStackItem[]>(() => {
    const seen = new Set<string>();
    const items: ToolIconStackItem[] = [];
    for (const member of entry.members) {
      if (member.span.kind !== "active") continue;
      const itemLabel = reviewLabel(member.span);
      const itemKind = member.span.site !== undefined ? "site" : "app";
      const itemKey = `${itemKind}:${itemLabel}`;
      if (seen.has(itemKey)) continue;
      seen.add(itemKey);
      items.push({ key: itemKey, label: itemLabel, kind: itemKind });
    }
    return items;
  }, [entry.members]);
  if (!date) return null;
  return (
    <div className={css.flickerGroup} data-testid="session-flicker-group">
      <div className={css.flickerRow}>
        <div className={css.switchSummary}>
          <div className={css.switchHeading}>
            {switchTools.length >= 2 ? (
              <ToolIconStack items={switchTools} />
            ) : switchTools[0] !== undefined ? (
              <ToolIcon label={switchTools[0].label} kind={switchTools[0].kind} size="compact" />
            ) : null}
            <strong>{entry.members.length} quick switches (&lt;1s each)</strong>
          </div>
          <span>{labels.join(", ")}{extra > 0 && ` +${extra} more`}</span>
          <span>{time(entry.start, props.zone, date, true)} – {time(entry.end, props.zone, date, true)}</span>
        </div>
        <span className={css.captureDuration}>{captureDuration(entry.totalDurationMs)}</span>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide switches" : `Show ${entry.members.length}`}
        </button>
      </div>
      {open && <>
        <EvidencePager label="Switch" state={page} />
        {entry.members.slice(page.first, page.end).map((item) => (
          <MemberRow key={`${item.selectionKey}:${item.span.start}`} item={item} originals={originals} props={props} />
        ))}
      </>}
    </div>
  );
}

function Members({
  members,
  props,
  seamNote = true,
  slotRanges,
}: {
  slotRanges?: readonly { startMs: number; endMs: number }[];
  members: readonly ReviewMember[];
  props: SharedProps;
  /** A break has no active time, so the note about seams left out of it would mean nothing there. */
  seamNote?: boolean;
}) {
  const { spans } = props;
  const originals = useMemo(
    () => new Map(spans.map((span) => [getTimelineSpanSelectionKey(span), span])),
    [spans],
  );
  const visible = useMemo(() => members.filter((item) => !isWatcherSeam(item.span)), [members]);
  const items = useMemo(() => collapseSubSecondFlickers(visible), [visible]);
  const seams = members.length - visible.length;
  const page = useEvidencePage(items.length, 16);
  const first = members[0]?.span;
  const last = members.at(-1)?.span;

  return (
    <div className={css.details} role="region" aria-label="Interval details">
      {slotRanges?.map(({ startMs, endMs }, index) => (
        <WatcherDetails key={startMs} start={new Date(startMs).toISOString()} end={new Date(endMs).toISOString()}
          zone={props.zone} label={slotRanges.length === 1 ? "Watcher details" : `Watcher details · occurrence ${index + 1}`} />
      ))}
      {!slotRanges && first && last && (
        <WatcherDetails start={first.start} end={last.end} zone={props.zone} />
      )}
      {seamNote && seams > 0 && (
        <p>
          {seams} one-millisecond {seams === 1 ? "gap" : "gaps"} excluded from active time.{" "}
          {(props.foldBelowMs ?? 0) > 0
            ? "See Intervals and choose Show gaps for raw evidence."
            : "See Intervals for raw evidence."}
        </p>
      )}
      <EvidencePager label="Interval" state={page} />
      {items.slice(page.first, page.end).map((entry) => entry.kind === "single" ? (
        <MemberRow key={`${entry.member.selectionKey}:${entry.member.span.start}`}
          item={entry.member} originals={originals} props={props} />
      ) : (
        <QuickSwitches key={entry.key} entry={entry} originals={originals} props={props} />
      ))}
    </div>
  );
}

function formatSummaryAssignment(
  plan: ReturnType<typeof planRangeSelection> | null,
  projects: readonly ProjectV1[],
  categories: readonly CategoryV1[],
): string | null {
  if (plan === null) return null;
  const parts: string[] = [];
  if (plan.projectSummary.state === "uniform" && plan.projectSummary.uniformValue !== null) {
    const project = projects.find((item) => item.id === plan.projectSummary.uniformValue);
    if (project !== undefined) parts.push(project.name);
  } else if (plan.projectSummary.state === "mixed") {
    parts.push("Mixed projects");
  }
  if (plan.categorySummary.state === "uniform" && plan.categorySummary.uniformValue !== null) {
    const category = categories.find((item) => item.id === plan.categorySummary.uniformValue);
    if (category !== undefined) parts.push(category.name);
  } else if (plan.categorySummary.state === "mixed") {
    parts.push("Mixed categories");
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

const GAP_KIND_LABEL = { idle: "Idle", unknown: "Unknown" } as const;

function SessionGapRow({
  gap,
  props,
  open,
  toggle,
}: {
  gap: SessionGap;
  props: SharedProps;
  open: boolean;
  toggle: () => void;
}) {
  const startLabel = formatLocalTimeInTimeZone(gap.start, props.zone);
  const endLabel = formatLocalTimeInTimeZone(gap.end, props.zone);
  const lead = gap.parts[0]?.kind ?? "idle";
  const parts = gap.parts.map((part) => `${GAP_KIND_LABEL[part.kind]} ${formatDurationMs(part.durationMs)}`);
  const range = startLabel === endLabel ? `at ${startLabel}` : `${startLabel} to ${endLabel}`;
  return (
    <li
      className={css.gap}
      data-testid="session-gap"
      data-kind={lead}
      data-long={gap.long}
      data-story-end={gap.storyEnd}
      data-story-start-ms={Date.parse(gap.start)}
      data-story-end-ms={Date.parse(gap.end)}
    >
      {/* The name starts with the visible label so voice control can use it, then adds the clock times. */}
      <button
        type="button"
        className={css.gapSummary}
        aria-label={`${parts.join(", ")}, ${range}`}
        aria-expanded={open}
        onClick={toggle}
      >
        <span className={css.time}>
          {gap.long && (
            <>
              {startLabel}
              <small>{endLabel}</small>
            </>
          )}
        </span>
        <span className={css.gapIcon}>
          <DayReviewIcon name={lead} />
        </span>
        {/* Each kind stays whole, and the separator sits outside them so a narrow row wraps between kinds. */}
        <span className={css.gapLabel}>
          {parts.map((part, index) => (
            <Fragment key={part}>
              {index > 0 && " · "}
              <span>{part}</span>
            </Fragment>
          ))}
        </span>
        <span className={css.gapRule} aria-hidden="true" />
        <DayReviewIcon name={open ? "up" : "down"} />
      </button>
      {open && <Members members={gap.members} props={props} seamNote={false} />}
    </li>
  );
}

function Chapter({
  group,
  date,
  props,
  open,
  toggle,
}: {
  group: Group;
  date: string;
  props: SharedProps;
  open: boolean;
  toggle: () => void;
}) {
  const block = group.block;
  const active = group.totals.active > 0;
  const hasBlock = block !== undefined;
  const [entryOverrides, setEntryOverrides] = useState<Readonly<Record<string, boolean>>>({});
  const blockClipRanges = useMemo(() => {
    if (block === undefined) return undefined;
    const bStart = Date.parse(block.start);
    const bEnd = Date.parse(block.end);
    const rStart =
      props.rangeStartIso !== undefined ? Math.max(bStart, Date.parse(props.rangeStartIso)) : bStart;
    const rEnd =
      props.rangeEndIso !== undefined ? Math.min(bEnd, Date.parse(props.rangeEndIso)) : bEnd;
    return rEnd > rStart ? [{ startMs: rStart, endMs: rEnd }] : undefined;
  }, [block, props.rangeStartIso, props.rangeEndIso]);

  const unclippedMemberSpans = useMemo(() => {
    if (block === undefined) {
      return group.members.map((item) => item.span);
    }
    const originals = new Map(
      props.spans.map((span) => [getTimelineSpanSelectionKey(span), span]),
    );
    return group.members.map((item) => originals.get(item.selectionKey) ?? item.span);
  }, [block, group.members, props.spans]);

  const baseSessionPlan = useMemo(
    () =>
      active || hasBlock
        ? planRangeSelection({
            spans: unclippedMemberSpans,
            contextSpans: props.spans,
            ...(blockClipRanges !== undefined ? { clipRanges: blockClipRanges } : {}),
          })
        : null,
    [active, hasBlock, unclippedMemberSpans, props.spans, blockClipRanges],
  );
  const includedEntryIds = useMemo(() => {
    if (baseSessionPlan === null) return new Set<string>();
    const ids = new Set<string>();
    for (const entry of baseSessionPlan.entries) {
      const checked = entryOverrides[entry.entryId] ?? !entry.extendsBeyondBounds;
      if (checked) ids.add(entry.entryId);
    }
    return ids;
  }, [baseSessionPlan, entryOverrides]);
  const sessionPlan = useMemo(
    () =>
      active || hasBlock
        ? planRangeSelection({
            spans: unclippedMemberSpans,
            contextSpans: props.spans,
            ...(blockClipRanges !== undefined ? { clipRanges: blockClipRanges } : {}),
            includedEntryIds,
          })
        : null,
    [active, hasBlock, unclippedMemberSpans, props.spans, blockClipRanges, includedEntryIds],
  );
  const first = group.members.find((item) => !isWatcherSeam(item.span)) ?? group.members[0];
  const last = group.members.at(-1);
  const chapterStartIso = block?.start ?? first?.span.start;
  const chapterEndIso = block?.end ?? last?.span.end;
  if (chapterStartIso === undefined || chapterEndIso === undefined) return null;

  const ranked = props.colorBy === "category" ? group.categories : group.tools;
  const primary = ranked[0]?.span ?? first?.span;
  const title = primary !== undefined ? reviewLabel(primary) : "Work Block";
  const category =
    primary !== undefined
      ? props.categories.find((item) => item.id === getSpanOrganization(primary).categoryId)
      : undefined;
  const icon =
    primary === undefined
      ? "clock"
      : primary.kind === "active"
        ? toolIdentity(title, !!primary.site).icon
        : primary.kind === "manual-entry"
          ? "manual"
          : primary.kind === "idle"
            ? "idle"
            : primary.kind === "hidden"
              ? "hidden"
              : primary.kind === "unknown"
                ? "unknown"
                : active
                  ? "manual"
                  : "clock";
  const filtered = hasActiveOrganizationFilter(props.filter);
  const fallbackLabel =
    props.colorBy === "category" && active ? (category?.name ?? "Unassigned") : title;
  const label =
    block !== undefined && block.label.trim().length > 0 ? block.label.trim() : fallbackLabel;
  const tools = group.tools.slice(0, 3).map((item) => reviewLabel(item.span));
  const rest = group.tools.length - tools.length;
  const primaryToolKey =
    primary !== undefined && primary.kind === "active"
      ? `${primary.site !== undefined ? "site" : "app"}:${reviewLabel(primary)}`
      : null;
  const secondaryToolTotals = new Map<string, { readonly item: ToolIconStackItem; ms: number }>();
  for (const member of group.members) {
    if (member.span.kind !== "active") continue;
    const itemLabel = reviewLabel(member.span);
    const itemKind = member.span.site !== undefined ? "site" : "app";
    const itemKey = `${itemKind}:${itemLabel}`;
    if (itemKey === primaryToolKey) continue;
    const existing = secondaryToolTotals.get(itemKey);
    if (existing !== undefined) {
      existing.ms += member.span.durationMs;
    } else {
      secondaryToolTotals.set(itemKey, {
        item: { key: itemKey, label: itemLabel, kind: itemKind },
        ms: member.span.durationMs,
      });
    }
  }
  const secondaryToolIcons: readonly ToolIconStackItem[] = [...secondaryToolTotals.values()]
    .sort((a, b) => b.ms - a.ms)
    .map((entry) => entry.item);
  const displayStartIso = first?.span.start ?? chapterStartIso;
  const displayEndIso = last?.span.end ?? chapterEndIso;
  const startLabel = formatLocalTimeInTimeZone(displayStartIso, props.zone);
  const suggested = props.titleReview?.result?.items.find((s) => !s.stale && (block ? s.workBlockId === block.id : s.start === displayStartIso));
  const endLabel = formatLocalTimeInTimeZone(displayEndIso, props.zone, {
    isRangeEnd: true,
    rangeEndIso: props.spans.at(-1)?.end ?? displayEndIso,
  });
  const assignmentSummary = formatSummaryAssignment(sessionPlan, props.projects, props.categories);
  const driftLabel =
    group.driftStatus === "changed"
      ? "Activity changed since labeled"
      : group.driftStatus === "missing"
        ? "No captured activity remains"
        : null;
  const continuationLabel =
    group.continuesBefore && group.continuesAfter
      ? "Spans previous & next day"
      : group.continuesBefore
        ? "Continues from previous day"
        : group.continuesAfter
          ? "Continues into next day"
          : null;

  function computeObservedBlockFingerprint(startIso: string, endIso: string) {
    if (props.observedSpans === undefined || props.rangeIncomplete === true) return undefined;
    const sMs = Date.parse(startIso);
    const eMs = Date.parse(endIso);
    if (eMs <= sMs) return undefined;
    if (
      props.rangeStartIso !== undefined &&
      props.rangeEndIso !== undefined &&
      (sMs < Date.parse(props.rangeStartIso) || eMs > Date.parse(props.rangeEndIso))
    ) {
      // Never compute a partial fingerprint for a cross-midnight block viewed on one day!
      return undefined;
    }
    return computeEvidenceFingerprintForRange(props.observedSpans, sMs, eMs);
  }

  function handleSessionApply(submission: BatchAssignSubmission) {
    const handlers = props.handlers;
    if (handlers === undefined || sessionPlan === null) return;

    const { projectIntent, categoryIntent } = submission;
    const isWholeBlockAction =
      projectIntent.mode !== "only-unassigned" && categoryIntent.mode !== "only-unassigned";

    if (block !== undefined && isWholeBlockAction && handlers.onUpdateWorkBlock !== undefined) {
      const resetBoth =
        projectIntent.mode === "reset-automatic" && categoryIntent.mode === "reset-automatic";
      if (resetBoth) {
        handlers.onUpdateWorkBlock(
          block.id,
          {
            projectMode: "inherit",
            projectId: null,
            categoryMode: "inherit",
            categoryId: null,
            clearIntervalOverrides: { project: true, category: true },
          },
          `Reset assignments for ${label} to automatic.`,
        );
        return;
      }
      const observedFp = computeObservedBlockFingerprint(block.start, block.end);
      const clear: { project?: boolean; category?: boolean } = {};
      const blockPatch: {
        projectMode?: "inherit" | "manual";
        projectId?: string | null;
        categoryMode?: "inherit" | "manual";
        categoryId?: string | null;
        evidenceFingerprint?: ReturnType<typeof computeEvidenceFingerprintForRange>;
        clearIntervalOverrides?: { project?: boolean; category?: boolean };
      } = {
        ...(observedFp !== undefined ? { evidenceFingerprint: observedFp } : {}),
      };
      if (projectIntent.mode === "set-all") {
        blockPatch.projectMode = "manual";
        blockPatch.projectId = projectIntent.value;
        clear.project = true;
      } else if (projectIntent.mode === "reset-automatic") {
        blockPatch.projectMode = "inherit";
        blockPatch.projectId = null;
        clear.project = true;
      }
      if (categoryIntent.mode === "set-all") {
        blockPatch.categoryMode = "manual";
        blockPatch.categoryId = categoryIntent.value;
        clear.category = true;
      } else if (categoryIntent.mode === "reset-automatic") {
        blockPatch.categoryMode = "inherit";
        blockPatch.categoryId = null;
        clear.category = true;
      }
      if (clear.project || clear.category) {
        blockPatch.clearIntervalOverrides = clear;
      }

      // If opted-in claimed entries inside the block also need updating, commit BOTH atomically in one revision!
      if (submission.entryUpdates.length > 0) {
        const updatePayload: BatchAssignUpdateWorkBlockV1 = {
          blockId: block.id,
          ...blockPatch,
        };
        handlers.onBatchAssign({
          ranges: [],
          entryUpdates: submission.entryUpdates,
          updateWorkBlock: updatePayload,
          successMessage: submission.successMessage,
        });
        return;
      }

      handlers.onUpdateWorkBlock(block.id, blockPatch, submission.successMessage);
      return;
    }

    // Inline assignment on a suggested captured session pins it as an unlabeled Work Block!
    if (
      block === undefined &&
      sessionPlan.activeRuns.length > 0 &&
      submission.entryUpdates.length === 0
    ) {
      const pinStart = sessionPlan.activeRuns[0]?.start ?? displayStartIso;
      const pinEnd = sessionPlan.activeRuns[sessionPlan.activeRuns.length - 1]?.end ?? displayEndIso;
      const isPureReset =
        projectIntent.mode === "reset-automatic" && categoryIntent.mode === "reset-automatic";
      const observedFp = computeObservedBlockFingerprint(pinStart, pinEnd);

      if (!isPureReset && isWholeBlockAction) {
        handlers.onBatchAssign({
          ranges: [],
          entryUpdates: [],
          pinWorkBlock: {
            start: pinStart,
            end: pinEnd,
            ...(projectIntent.mode === "set-all"
              ? { projectMode: "manual", projectId: projectIntent.value }
              : { projectMode: "inherit", projectId: null }),
            ...(categoryIntent.mode === "set-all"
              ? { categoryMode: "manual", categoryId: categoryIntent.value }
              : { categoryMode: "inherit", categoryId: null }),
            ...(observedFp !== undefined ? { evidenceFingerprint: observedFp } : {}),
            clearIntervalOverrides: {
              ...(projectIntent.mode !== "keep" ? { project: true } : {}),
              ...(categoryIntent.mode !== "keep" ? { category: true } : {}),
            },
          },
          successMessage: submission.successMessage,
        });
        return;
      }

      if (!isPureReset) {
        handlers.onBatchAssign({
          ranges: submission.ranges,
          entryUpdates: submission.entryUpdates,
          pinWorkBlock: {
            start: pinStart,
            end: pinEnd,
            projectMode: "inherit",
            projectId: null,
            categoryMode: "inherit",
            categoryId: null,
            ...(observedFp !== undefined ? { evidenceFingerprint: observedFp } : {}),
          },
          successMessage: submission.successMessage,
        });
        return;
      }
    }

    handlers.onBatchAssign(submission);
  }

  return (
    <li
      data-story-end={group.first + group.members.length}
      data-story-start-ms={Date.parse(displayStartIso)}
      data-story-end-ms={Date.parse(displayEndIso)}
      className={css.chapter}
      data-active={active || hasBlock}
      data-pinned={hasBlock}
      data-muted={filtered && !group.totals.matching && !hasBlock}
      style={{
        "--tone":
          active && primary !== undefined ? tone(primary, props) : "var(--ds-text-secondary)",
      } as CSSProperties}
    >
      <button type="button" className={css.summary} aria-expanded={open} onClick={toggle}>
        <span className={css.time}>
          {startLabel}
          {startLabel !== endLabel && <small>{endLabel}</small>}
        </span>
        <span className={css.icon}>
          {primary !== undefined && primary.kind === "active" ? (
            <ToolIcon label={title} kind={primary.site !== undefined ? "site" : "app"} size="tile" />
          ) : (
            <DayReviewIcon name={icon} />
          )}
        </span>
        <span className={css.main}>
          <strong>{label}</strong>
          {(active || hasBlock) && (
            <small>
              {hasBlock ? (block.hidden ? "Hidden block · " : "Pinned · ") : ""}
              {hasBlock && block.note.trim().length > 0 ? "Has note · " : ""}
              {(props.colorBy === "category" ? tools : tools.slice(block?.label.trim() ? 0 : 1)).map(
                (name) => `${name} · `,
              )}
              {rest > 0 ? `+${rest} more · ` : ""}
              {group.captures
                ? `${group.captures} ${group.captures === 1 ? "capture" : "captures"}`
                : hasBlock
                  ? "Work Block"
                  : "Saved entry"}
              {assignmentSummary !== null ? ` · ${assignmentSummary}` : ""}
              {group.totals.idle > 0 && hasBlock ? ` · ${formatDurationMs(group.totals.idle)} idle` : ""}
              {group.totals.unknown >= SUB_SECOND_FLICKER_MS
                ? ` · ${formatDurationMs(group.totals.unknown)} unknown`
                : ""}
              {continuationLabel !== null ? ` · ${continuationLabel}` : ""}
              {driftLabel !== null ? ` · ${driftLabel}` : ""}
            </small>
          )}
          {((secondaryToolIcons.length >= 2 && (active || hasBlock)) ||
            (ranked.length > 1 && group.totals.active > 0)) && (
            <span className={css.mixRow} aria-hidden="true">
              {secondaryToolIcons.length >= 2 && (active || hasBlock) && (
                <ToolIconStack items={secondaryToolIcons} />
              )}
              {ranked.length > 1 && group.totals.active > 0 && (
                <span className={css.mix}>
                  {ranked.slice(0, 5).map(({ span, ms }) => (
                    <i
                      key={
                        props.colorBy === "category"
                          ? (getSpanOrganization(span).categoryId ?? "none")
                          : reviewLabel(span)
                      }
                      style={{ width: `${(100 * ms) / group.totals.active}%`, background: tone(span, props) }}
                    />
                  ))}
                </span>
              )}
            </span>
          )}
        </span>
        <span className={css.duration}>
          {block && props.autoLabels?.has(block.id) && <small>Autopilot</small>}
          {formatDurationMs(
            group.totals.active ||
              (first !== undefined ? first.span.durationMs : Date.parse(chapterEndIso) - Date.parse(chapterStartIso)),
          )}
          {active && (
            <small>{filtered ? `${formatDurationMs(group.totals.matching)} matched` : "active"}</small>
          )}
          {!active && hasBlock && (
            <small>{block.hidden ? "hidden" : "0m active"}</small>
          )}
        </span>
        <DayReviewIcon name={open ? "up" : "down"} />
      </button>
      {suggested && props.titleReview && <TitleChoice key={suggested.id} item={suggested} time={startLabel} review={props.titleReview} inline />}
      {open && (active || hasBlock) && sessionPlan !== null && (
        <div className={css.sessionBatch}>
          <BatchAssignControls
            heading={hasBlock ? "Work Block assignment" : "Assign session"}
            scopeLabel={`${label} session (${startLabel}–${endLabel})`}
            variant="inline"
            plan={sessionPlan}
            contextSpans={props.spans}
            projects={props.projects}
            categories={props.categories}
            isMutating={props.handlers?.isMutating ?? false}
            includedEntryIds={includedEntryIds}
            showEntryOptIn={sessionPlan.entries.some((entry) => entry.extendsBeyondBounds)}
            boundsLabel="day"
            reportingTimeZone={props.zone}
            localDate={first?.localDate ?? date}
            readOnly={props.basis === "observed" || props.handlers === undefined}
            onSwitchToEdited={props.onSwitchToEdited}
            testId="session-batch-assign"
            {...(props.handlers?.onOpenWorkBlockEditor !== undefined &&
            (hasBlock || sessionPlan.activeRuns.length > 0)
              ? {
                  extraActions: (
                    <button
                      type="button"
                      className={batchCss.secondaryButton}
                      disabled={props.handlers.isMutating}
                      aria-haspopup="dialog"
                      onClick={(event) => {
                        if (block !== undefined) {
                          props.handlers?.onOpenWorkBlockEditor?.(event.currentTarget, {
                            mode: "edit",
                            block,
                            fallbackLabel,
                          });
                        } else {
                          const sIso = sessionPlan.activeRuns[0]?.start ?? displayStartIso;
                          const eIso =
                            sessionPlan.activeRuns[sessionPlan.activeRuns.length - 1]?.end ??
                            displayEndIso;
                          props.handlers?.onOpenWorkBlockEditor?.(event.currentTarget, {
                            mode: "create",
                            originLabel: `From ${label} session (${startLabel}–${endLabel})`,
                            startIso: sIso,
                            endIso: eIso,
                          });
                        }
                      }}
                    >
                      {hasBlock ? "Edit block" : "Edit session"}
                    </button>
                  ),
                }
              : {})}
            onToggleEntryId={(entryId) => {
              const targetEntry = baseSessionPlan?.entries.find((item) => item.entryId === entryId);
              if (targetEntry === undefined) return;
              setEntryOverrides((current) => {
                const prev = current[entryId] ?? !targetEntry.extendsBeyondBounds;
                return { ...current, [entryId]: !prev };
              });
            }}
            onApply={handleSessionApply}
          />
        </div>
      )}
      {open && group.members.length > 0 && <Members members={group.members} props={props} />}
    </li>
  );
}

/**
 * Sessions pins one session at a time as a Work Block, and a batch holds one pin, so a stretch picked on
 * the strip is assigned in Intervals. The notice keeps the selection visible here and leads there.
 */
function SelectionNotice({
  spans,
  selection,
  foldBelowMs = 0,
  selectedInterval = null,
  zone,
  date,
  busy,
  onAssign,
  onClear,
}: {
  spans: readonly EditedTimelineSpanV1[];
  selection: DaySelection;
  foldBelowMs?: number;
  selectedInterval?: SelectedIntervalRef | null | undefined;
  zone: string;
  date: string;
  /** A save is running, so the Intervals bar can't take the selection yet. */
  busy: boolean;
  onAssign: (() => void) | undefined;
  onClear: (() => void) | undefined;
}) {
  const summary = useMemo(() => {
    const bounds = stripSpanBounds(spans, foldBelowMs);
    const revealed = (span: EditedTimelineSpanV1) =>
      isSpanSelectedInDay(span, date, selectedInterval);
    const indexes = spans.flatMap((span, index) => (
      (!isFoldedGap(span, foldBelowMs) || revealed(span)) && selection.has(getTimelineRowKey(span))
        ? [index]
        : []
    ));
    if (indexes.length === 0) return null;
    const effectiveBounds = bounds.map((bound, index) => {
      const span = spans[index];
      return bound.seam && span !== undefined && revealed(span) ? { ...bound, seam: false } : bound;
    });
    const picked = new Set(indexes);
    const bands = selectionBands(effectiveBounds, (index) => picked.has(index));
    const first = bands[0];
    const last = bands.at(-1);
    if (!first || !last) return null;
    return describeStripSelection(
      { startMs: first.startMs, endMs: last.endMs },
      indexes,
      effectiveBounds,
      { zone, localDate: date },
    );
  }, [spans, selection, foldBelowMs, selectedInterval, zone, date]);
  if (summary === null) return null;
  return (
    <div className={`${batchCss.panel} ${batchCss.sticky}`} role="region" aria-label="Selected intervals"
      data-testid="sessions-selection-notice">
      <div className={batchCss.summaryRow}>
        <strong className={batchCss.summaryTitle}>
          {summary.intervals} {summary.intervals === 1 ? "interval" : "intervals"} selected
        </strong>
        <p className={batchCss.summaryMeta}>
          {summary.time}{summary.activityMs > 0 ? ` · ${formatDurationMs(summary.activityMs)} active` : ""}
        </p>
      </div>
      <div className={batchCss.actions}>
        <p className={batchCss.note}>Sessions assigns one session at a time, so a stretch is assigned in Intervals.</p>
        {onAssign && (
          <button type="button" className={batchCss.applyButton} disabled={busy} onClick={onAssign}>Assign in Intervals</button>
        )}
        {onClear && <button type="button" className={batchCss.secondaryButton} onClick={onClear}>Clear</button>}
      </div>
    </div>
  );
}

export function DaySessions(
  props: SharedProps & {
    date: string;
    anchor: string | null;
    onAnchor: (value: string | null) => void;
    scrollRef: RefObject<{ page: boolean; top: number } | null>;
    onScrollPosition: (top: number) => void;
    /** Intervals picked on the strip, which Intervals assigns. */
    selection?: DaySelection | undefined;
    selectedInterval?: SelectedIntervalRef | null | undefined;
    onAssignSelection?: (() => void) | undefined;
    onClearSelection?: (() => void) | undefined;
  },
) {
  const { spans, date, filter, scrollRef, workBlocks, observedSpans, rangeStartIso, rangeEndIso } =
    props;
  const groups = useMemo(
    () =>
      reviewSessions(spans, date, filter, {
        ...(props.basis === "edited" && workBlocks !== undefined ? { workBlocks } : {}),
        ...(observedSpans !== undefined ? { observedSpans } : {}),
        ...(rangeStartIso !== undefined ? { rangeStartMs: Date.parse(rangeStartIso) } : {}),
        ...(rangeEndIso !== undefined ? { rangeEndMs: Date.parse(rangeEndIso) } : {}),
      }),
    [spans, date, filter, props.basis, workBlocks, observedSpans, rangeStartIso, rangeEndIso],
  );
  const feed = useMemo(() => foldSessionGaps(groups), [groups]);
  const repairableCorrections = useMemo(() => {
    if (
      props.basis !== "edited" ||
      props.handlers?.onRepairCorrections === undefined ||
      props.deviceId === undefined ||
      observedSpans === undefined ||
      rangeStartIso === undefined ||
      rangeEndIso === undefined
    ) {
      return [];
    }
    return findRepairableLegacyCorrections({
      deviceId: props.deviceId,
      entries: props.handlers.savedEntries,
      hiddenSpans: props.hiddenSpans ?? [],
      observed: {
        rangeStart: rangeStartIso,
        rangeEnd: rangeEndIso,
        rangeDurationMs: Math.max(0, Date.parse(rangeEndIso) - Date.parse(rangeStartIso)),
        spans: observedSpans,
        totals: { activeMs: 0, idleMs: 0, unknownMs: 0 },
      },
      existingWorkBlocks: workBlocks ?? [],
    });
  }, [
    props.basis,
    props.handlers,
    props.deviceId,
    props.hiddenSpans,
    observedSpans,
    rangeStartIso,
    rangeEndIso,
    workBlocks,
  ]);
  const { anchor, onAnchor } = props;
  const viewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = viewport.current;
    const pos = scrollRef.current;
    if (!el || !pos) return;
    if (pos.page) {
      window.scrollTo(0, pos.top);
    } else el.scrollTop = pos.top;
  }, [scrollRef]);
  return (
    <div
      ref={viewport}
      role="region"
      aria-label="Day sessions"
      className={styles.timelineViewport}
      onScroll={(e) => {
        props.onScrollPosition(e.currentTarget.scrollTop);
      }}
    >
      {props.selection !== undefined && props.selection.size > 0 && (
        <SelectionNotice spans={spans} selection={props.selection} foldBelowMs={props.foldBelowMs ?? 0} selectedInterval={props.selectedInterval} zone={props.zone} date={date}
          busy={props.handlers?.isMutating ?? false} onAssign={props.onAssignSelection} onClear={props.onClearSelection} />
      )}
      <div className={css.heading}>
        <strong>{groups.filter((group) => group.totals.active > 0 || group.block !== undefined).length} work sessions</strong>
        <span>{spans.length} intervals</span>
        {props.titleControl}
      </div>
      {repairableCorrections.length > 0 && props.handlers?.onRepairCorrections !== undefined && (
        <div className={css.repairBanner} role="status" data-testid="repair-corrections-banner">
          <span>
            {String(repairableCorrections.length)} legacy label{" "}
            {repairableCorrections.length === 1 ? "correction" : "corrections"} can be upgraded to
            Captured Work Blocks to restore app &amp; site attribution.
          </span>
          <button
            type="button"
            disabled={props.handlers.isMutating}
            onClick={() =>
              props.handlers?.onRepairCorrections?.(
                repairableCorrections.map((item) => item.entry.id),
              )
            }
          >
            Repair {String(repairableCorrections.length)}
          </button>
        </div>
      )}
      <ol className={css.feed}>
        {(() => {
          // Match against rendered rows, so an anchor on a gap that has no row falls back to its time range.
          const hasExactAnchorMatch =
            anchor !== null &&
            feed.some((item) =>
              item.kind === "gap" ? item.chapterKeys.includes(anchor) : item.group.chapterKey === anchor,
            );
          const isOpen = (keys: readonly string[], start: string, last: string) =>
            anchor !== null &&
            (keys.includes(anchor) || (!hasExactAnchorMatch && anchor >= start && anchor < last));
          return feed.map((item) => {
            if (item.kind === "gap") {
              const open = isOpen(item.chapterKeys, item.start, item.end);
              return (
                <SessionGapRow
                  key={item.key}
                  gap={item}
                  props={props}
                  open={open}
                  toggle={() => onAnchor(open ? null : item.key)}
                />
              );
            }
            const { group } = item;
            const start = group.block?.start ?? group.members[0]?.span.start;
            const last = group.block?.end ?? group.members.at(-1)?.span.end;
            if (!start || !last) return null;
            const open = isOpen([group.chapterKey], start, last);
            return (
              <Chapter
                key={group.chapterKey}
                group={group}
                date={date}
                props={props}
                open={open}
                toggle={() => onAnchor(open ? null : group.chapterKey)}
              />
            );
          });
        })()}
      </ol>
    </div>
  );
}

type WeekProps = SharedProps & {
  inspectorHost: HTMLElement | null;
  selectedDate: string | null;
  week: WeeklyTimelineSliceResult;
  basis: "observed" | "edited";
  today: string | null;
  onDate: (date: string) => void;
  scrollRef: RefObject<WeekScrollPosition | null>;
  onScrollPosition: (position: WeekScrollPosition) => void;
};
export function WeekOverview(props: WeekProps) {
  const { week, basis, filter, zone, scrollRef } = props;
  const grid = useMemo(() => reviewWeek(week, basis, filter), [week, basis, filter]);
  const [full, setFull] = useState(false);
  const [key, setKey] = useState<string | null>(null);
  const [entryToggleByCell, setEntryToggleByCell] = useState<
    Readonly<Record<string, Readonly<Record<string, boolean>>>>
  >({});
  const active = grid.cells.find((cell) => cell.key === key);
  const activeDaySpans = useMemo(() => {
    if (active === undefined) return undefined;
    const day = week.days.find((item) => item.localDate === active.date);
    if (day === undefined) return undefined;
    return (basis === "edited" ? day.editedSpans : day.observedSpans).map((item) => item.span);
  }, [active, week.days, basis]);
  const baseSlotPlan = useMemo(
    () =>
      active !== undefined
        ? planRangeSelection({
            spans: active.members.map((item) => item.span),
            ...(activeDaySpans !== undefined ? { contextSpans: activeDaySpans } : {}),
            clipRanges: active.ranges,
          })
        : null,
    [active, activeDaySpans],
  );
  const slotIncludedEntryIds = useMemo(() => {
    if (active === undefined || baseSlotPlan === null) return new Set<string>();
    const overrides = entryToggleByCell[active.key] ?? {};
    const ids = new Set<string>();
    for (const entry of baseSlotPlan.entries) {
      const checked = overrides[entry.entryId] ?? !entry.extendsBeyondBounds;
      if (checked) ids.add(entry.entryId);
    }
    return ids;
  }, [active, baseSlotPlan, entryToggleByCell]);
  const slotPlan = useMemo(
    () =>
      active !== undefined
        ? planRangeSelection({
            spans: active.members.map((item) => item.span),
            ...(activeDaySpans !== undefined ? { contextSpans: activeDaySpans } : {}),
            clipRanges: active.ranges,
            includedEntryIds: slotIncludedEntryIds,
          })
        : null,
    [active, activeDaySpans, slotIncludedEntryIds],
  );
  const ranked = (cell: (typeof grid.cells)[number]) =>
    props.colorBy === "category" ? cell.categories : cell.tools;
  const opener = useRef<HTMLButtonElement | null>(null);
  const close = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (key) close.current?.focus();
  }, [key]);
  const slots = grid.slots.filter(
    (slot) => full || (slot.slotIndex >= grid.first && slot.slotIndex <= grid.last),
  );
  const viewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    if (scrollRef.current) {
      el.scrollTop = scrollRef.current.top;
      el.scrollLeft = scrollRef.current.left;
    } else {
      const first =
        el.querySelector<HTMLElement>('button[data-selected-date="true"][data-active="true"]') ??
        el.querySelector<HTMLElement>('button[data-active="true"]');
      if (first) {
        const rect = first.getBoundingClientRect();
        const container = el.getBoundingClientRect();
        el.scrollTop = Math.max(0, rect.top - container.top - 100);
        if (rect.right > container.right) el.scrollLeft = rect.left - container.left - 100;
      }
    }
  }, [scrollRef]);
  const drawer = active && (
    <div className={props.inspectorHost ? `${styles.weekInspector} ${css.rail}` : css.drawer} key={active.key}>
      <div className={css.heading}>
        <strong>
          {formatShortLocalDateLabel(active.date, zone)} · {active.range}
        </strong>
        <button
          type="button"
          ref={close}
          onClick={() => {
            setKey(null);
            opener.current?.focus();
          }}
        >
          Close details
        </button>
      </div>
      <p>
        {formatDurationMs(active.totals.active)} active · {formatDurationMs(active.totals.idle)} idle ·{" "}
        {formatDurationMs(active.totals.unknown)} unknown. Individual edits below apply to the full
        interval.
      </p>
      {basis === "edited" &&
        props.handlers?.onOpenWorkBlockEditor !== undefined &&
        (props.workBlocks ?? []).some((blk) =>
          active.ranges.some(
            (r) => Date.parse(blk.start) < r.endMs && Date.parse(blk.end) > r.startMs,
          ),
        ) && (
          <div className={css.touchingBlocks} data-testid="week-slot-work-blocks">
            {(props.workBlocks ?? [])
              .filter((blk) =>
                active.ranges.some(
                  (r) => Date.parse(blk.start) < r.endMs && Date.parse(blk.end) > r.startMs,
                ),
              )
              .map((blk) => (
                <div key={blk.id} className={css.touchingBlockRow}>
                  <span className={css.memberLabel}>
                    <strong>{blk.label.trim() || "Pinned Work Block"}</strong>
                    <small>
                      {formatLocalDateTimePreview(blk.start, zone, active.date)} –{" "}
                      {formatLocalDateTimePreview(blk.end, zone, active.date)}
                    </small>
                  </span>
                  <button
                    type="button"
                    disabled={props.handlers?.isMutating}
                    aria-haspopup="dialog"
                    onClick={(event) =>
                      props.handlers?.onOpenWorkBlockEditor?.(event.currentTarget, {
                        mode: "edit",
                        block: blk,
                      })
                    }
                  >
                    Edit whole block
                  </button>
                </div>
              ))}
          </div>
        )}
      {slotPlan !== null && (slotPlan.activeRuns.length > 0 || slotPlan.entries.length > 0) && (
        <div className={css.slotBatch}>
          <BatchAssignControls
            heading="Assign this half hour"
            scopeLabel={`${formatShortLocalDateLabel(active.date, zone)} ${active.range}`}
            variant="inline"
            plan={slotPlan}
            {...(activeDaySpans !== undefined ? { contextSpans: activeDaySpans } : {})}
            projects={props.projects}
            categories={props.categories}
            isMutating={props.handlers?.isMutating ?? false}
            includedEntryIds={slotIncludedEntryIds}
            showEntryOptIn={true}
            reportingTimeZone={zone}
            localDate={active.date}
            readOnly={basis === "observed" || props.handlers === undefined}
            onSwitchToEdited={props.onSwitchToEdited}
            testId="week-slot-batch-assign"
            {...(() => {
              if (
                basis !== "edited" ||
                props.handlers?.onOpenWorkBlockEditor === undefined ||
                props.deviceId === undefined
              ) {
                return {};
              }
              const unclaimedRuns = findUnclaimedActiveRunsInRange({
                spans: active.members.map((item) => item.span),
                workBlocks: props.workBlocks ?? [],
                deviceId: props.deviceId,
                clipRanges: active.ranges,
              });
              if (unclaimedRuns.length === 0) {
                return {};
              }
              return {
                extraActions: (
                  <>
                    {unclaimedRuns.map((run) => (
                      <button
                        key={`${run.start}:${run.end}`}
                        type="button"
                        className={batchCss.secondaryButton}
                        disabled={props.handlers?.isMutating}
                        aria-haspopup="dialog"
                        onClick={(event) => {
                          props.handlers?.onOpenWorkBlockEditor?.(event.currentTarget, {
                            mode: "create",
                            originLabel: `From ${formatShortLocalDateLabel(active.date, zone)} ${formatLocalTimeInTimeZone(run.start, zone)}–${formatLocalTimeInTimeZone(run.end, zone)}`,
                            startIso: run.start,
                            endIso: run.end,
                          });
                        }}
                      >
                        {unclaimedRuns.length === 1
                          ? "Create Work Block"
                          : `Create block (${formatLocalTimeInTimeZone(run.start, zone)}–${formatLocalTimeInTimeZone(run.end, zone)})`}
                      </button>
                    ))}
                  </>
                ),
              };
            })()}
            onToggleEntryId={(entryId) => {
              const targetEntry = baseSlotPlan?.entries.find((item) => item.entryId === entryId);
              if (targetEntry === undefined) return;
              setEntryToggleByCell((current) => {
                const cellMap = current[active.key] ?? {};
                const prev = cellMap[entryId] ?? !targetEntry.extendsBeyondBounds;
                return {
                  ...current,
                  [active.key]: {
                    ...cellMap,
                    [entryId]: !prev,
                  },
                };
              });
            }}
            onApply={(submission) => props.handlers?.onBatchAssign(submission)}
          />
        </div>
      )}
      <Members members={active.members} props={props} slotRanges={active.ranges} />
    </div>
  );
  return (
    <div className={css.week}>
      <div className={css.heading}>
        <strong>Week at a glance</strong>
        <button type="button" aria-pressed={full} onClick={() => setFull(!full)}>
          {full ? "Fit active hours" : "Show 24 hours"}
        </button>
      </div>
      <div
        className={css.viewport}
        ref={viewport}
        role="region"
        aria-label="Week overview"
        onScroll={(e) => {
          props.onScrollPosition({ top: e.currentTarget.scrollTop, left: e.currentTarget.scrollLeft });
        }}
      >
        <table className={css.grid} aria-label="Activity by day and half hour">
          <thead>
            <tr>
              <th scope="col" className={css.corner}>
                30m
              </th>
              {week.days.map((day) => {
                const total = basis === "edited" ? day.editedTotals : day.observedTotals;
                const empty = !(basis === "edited" ? day.editedSpans : day.observedSpans).length;
                return (
                  <th key={day.localDate} scope="col">
                    <button
                      className={css.date}
                      aria-pressed={props.selectedDate === day.localDate}
                      type="button"
                      onClick={() => {
                        setKey(null);
                        props.onDate(day.localDate);
                      }}
                    >
                      {formatShortLocalDateLabel(day.localDate, zone)}
                      <small>
                        {empty
                          ? props.today && day.localDate > props.today
                            ? "Upcoming"
                            : "No data"
                          : formatDurationMs(total.activeMs)}
                      </small>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {slots.map((slot) => (
              <tr key={slot.slotIndex}>
                <th scope="row" className={css.tick}>
                  {slot.startLabel}
                </th>
                {week.days.map((day, dayIndex) => {
                  const cell = grid.cells[dayIndex * grid.slots.length + slot.slotIndex];
                  if (!cell) return <td key={day.localDate} />;
                  const lead = ranked(cell)[0]?.span;
                  const category =
                    lead && props.categories.find((c) => c.id === getSpanOrganization(lead).categoryId);
                  const text = lead
                    ? props.colorBy === "category"
                      ? (category?.name ?? "Unassigned")
                      : reviewLabel(lead)
                    : cell.totals.idle
                      ? "Idle"
                      : cell.totals.hidden
                        ? "Hidden"
                        : cell.totals.unknown
                          ? "Unknown"
                          : cell.skipped
                            ? "Skipped"
                            : "";
                  const muted = hasActiveOrganizationFilter(filter) && !cell.totals.matching;
                  const style = {
                    "--tone": lead ? tone(lead, props) : "var(--ds-text-secondary)",
                    "--share": `${cell.capacity ? (100 * cell.totals.active) / cell.capacity : 0}%`,
                  } as CSSProperties;
                  if (!cell.members.length)
                    return (
                      <td className={css.blank} key={cell.key} style={style}>
                        {text}
                      </td>
                    );
                  return (
                    <td key={cell.key}>
                      <button
                        type="button"
                        className={css.cell}
                        style={style}
                        data-muted={muted}
                        data-selected-date={day.localDate === props.selectedDate}
                        data-active={!!lead}
                        aria-pressed={key === cell.key}
                        aria-label={`${formatShortLocalDateLabel(cell.date, zone)} ${cell.range}, ${text}, ${formatDurationMs(cell.totals.active)} active${cell.repeated ? ", repeated hour" : ""}`}
                        onClick={(event) => {
                          opener.current = event.currentTarget;
                          props.onDate(cell.date);
                          setKey(key === cell.key ? null : cell.key);
                        }}
                      >
                        <strong>{text}</strong>
                        <small>
                          {lead ? formatDurationMs(cell.totals.active) : ""}
                          {ranked(cell).length > 1 ? ` · +${ranked(cell).length - 1}` : ""}
                          {cell.repeated ? " · ×2" : ""}
                        </small>
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {props.inspectorHost ? createPortal(drawer, props.inspectorHost) : drawer}
    </div>
  );
}
