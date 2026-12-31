import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import type { SavedTimelineEntryV1, SourceAnchorV1 } from "../../contracts/index.ts";
import {
  computeWeeklyGesturePreview,
  DEFAULT_GESTURE_SNAP_MS,
  FINE_GESTURE_SNAP_MS,
  getLocalDayRange,
  pointerDeltaPxToRawMs,
  type TimelineGestureKind,
  type WeeklyGesturePreview,
} from "../../domain/index.ts";
import { chooseDockEdge, safeReleasePointerCapture } from "./useTimelineGesture.ts";

export type WeekGestureTarget =
  | {
      readonly targetKind: "saved-entry";
      readonly blockKey: string;
      readonly continuationGroupId: string;
      readonly originLocalDate: string;
      readonly entry: SavedTimelineEntryV1;
      readonly label: string;
      readonly originalStart: string;
      readonly originalEnd: string;
    }
  | {
      readonly targetKind: "captured-active";
      readonly blockKey: string;
      readonly continuationGroupId: string;
      readonly originLocalDate: string;
      readonly app: string;
      readonly label: string;
      readonly originalStart: string;
      readonly originalEnd: string;
      readonly projectId?: string | null;
      readonly categoryId?: string | null;
      readonly sourceAnchors: readonly SourceAnchorV1[];
    };

export interface ActiveWeekGesture {
  readonly inputMode: "pointer" | "keyboard";
  readonly dockEdge: "top" | "bottom";
  readonly target: WeekGestureTarget;
  readonly preview: WeeklyGesturePreview;
}

type ScrollAxisDir = -1 | 0 | 1;

interface MeasuredVerticalBand {
  readonly yStart: number;
  readonly yEnd: number;
  readonly startMs: number;
  readonly endMs: number;
}

interface WeekPointerSession {
  readonly pointerId: number;
  readonly captureElement: HTMLElement;
  readonly target: WeekGestureTarget;
  readonly kind: TimelineGestureKind;
  readonly dockEdge: "top" | "bottom";
  readonly startClientX: number;
  readonly startClientY: number;
  readonly lastClientX: number;
  readonly lastClientY: number;
  readonly startScrollLeft: number;
  readonly startScrollTop: number;
  readonly startWindowScrollY: number;
  readonly startContentY: number | null;
  readonly measuredBands: readonly MeasuredVerticalBand[];
  readonly shiftKey: boolean;
  readonly activated: boolean;
  readonly autoScrollX: ScrollAxisDir;
  readonly autoScrollY: ScrollAxisDir;
  readonly preview: WeeklyGesturePreview;
}

export interface UseWeekTimelineGestureOptions {
  readonly deviceId: string;
  readonly reportingTimeZone: string;
  readonly weekDates: readonly string[];
  readonly savedEntries: readonly SavedTimelineEntryV1[];
  readonly disabled: boolean;
  readonly viewportRef: RefObject<HTMLDivElement | null>;
  readonly onCommit: (target: WeekGestureTarget, preview: WeeklyGesturePreview) => void;
}

const MOVE_DRAG_THRESHOLD_PX = 4;
const AUTO_SCROLL_EDGE_PX = 32;
const AUTO_SCROLL_STEP_PX = 14;
const FALLBACK_COLUMN_WIDTH_PX = 120;

/**
 * Measures rendered weekly time-ruler ticks as non-zero-height row bands in scroll-content
 * coordinates so vertical drags map accurately across content-sized rows, zero-height
 * compressed empty gaps (e.g., 16:30 -> 23:30), and repeated fall-back DST hours.
 */
function measureWeeklyVerticalBands(
  viewport: HTMLDivElement | null,
  originLocalDate: string,
  reportingTimeZone: string,
): MeasuredVerticalBand[] {
  if (viewport === null) {
    return [];
  }
  const viewportRect = viewport.getBoundingClientRect();
  if (viewportRect.height === 0) {
    return [];
  }

  const originDay = getLocalDayRange(originLocalDate, reportingTimeZone);
  const extraFallBackMs = Math.max(0, originDay.endMs - originDay.startMs - 24 * 3600 * 1000);

  const ticks = Array.from(viewport.querySelectorAll<HTMLElement>("[data-week-slot-ms]"));
  const rawTicks: { readonly contentY: number; readonly timeOfDayMs: number }[] = [];
  let passedRepeatedHour = false;

  for (const tick of ticks) {
    const rawMs = Number(tick.getAttribute("data-week-slot-ms"));
    const dstPass = Number(tick.getAttribute("data-week-slot-pass") ?? "0");
    const rect = tick.getBoundingClientRect();
    if (!Number.isFinite(rawMs) || (rect.height === 0 && rect.width === 0)) {
      continue;
    }
    if (dstPass > 0) {
      if (extraFallBackMs === 0) {
        // Repeated-pass ticks belong to another day's fall-back transition, not this 24h day.
        continue;
      }
      passedRepeatedHour = true;
    }

    const contentY = rect.top - viewportRect.top + viewport.scrollTop;
    const monotonicMs = passedRepeatedHour ? rawMs + extraFallBackMs : rawMs;
    const prev = rawTicks[rawTicks.length - 1];
    if (prev !== undefined && monotonicMs < prev.timeOfDayMs) {
      continue;
    }
    rawTicks.push({ contentY, timeOfDayMs: monotonicMs });
  }

  const bands: MeasuredVerticalBand[] = [];
  for (let index = 0; index < rawTicks.length - 1; index += 1) {
    const current = rawTicks[index] as { readonly contentY: number; readonly timeOfDayMs: number };
    const next = rawTicks[index + 1] as { readonly contentY: number; readonly timeOfDayMs: number };
    if (next.contentY > current.contentY && next.timeOfDayMs >= current.timeOfDayMs) {
      bands.push({
        yStart: current.contentY,
        yEnd: next.contentY,
        startMs: current.timeOfDayMs,
        endMs: next.timeOfDayMs,
      });
    }
  }
  return bands;
}

function interpolateContentYToTimeMs(
  contentY: number,
  bands: readonly MeasuredVerticalBand[],
): number {
  const first = bands[0] as MeasuredVerticalBand;
  const last = bands[bands.length - 1] as MeasuredVerticalBand;
  if (contentY <= first.yStart) {
    return first.startMs + pointerDeltaPxToRawMs(contentY - first.yStart);
  }
  if (contentY >= last.yEnd) {
    return last.endMs + pointerDeltaPxToRawMs(contentY - last.yEnd);
  }
  for (const band of bands) {
    if (contentY >= band.yStart && contentY <= band.yEnd) {
      const spanPx = band.yEnd - band.yStart;
      const ratio = spanPx > 0 ? (contentY - band.yStart) / spanPx : 0;
      return band.startMs + ratio * (band.endMs - band.startMs);
    }
  }
  return last.endMs;
}

function resolveRawVerticalDeltaMs(
  viewport: HTMLDivElement | null,
  session: WeekPointerSession,
  clientY: number,
  totalDeltaY: number,
): number {
  if (
    viewport !== null &&
    session.startContentY !== null &&
    session.measuredBands.length >= 1
  ) {
    const viewportRect = viewport.getBoundingClientRect();
    if (viewportRect.height > 0) {
      const currentContentY =
        clientY -
        viewportRect.top +
        viewport.scrollTop +
        (window.scrollY - session.startWindowScrollY);
      const startTimeMs = interpolateContentYToTimeMs(session.startContentY, session.measuredBands);
      const currentTimeMs = interpolateContentYToTimeMs(currentContentY, session.measuredBands);
      return currentTimeMs - startTimeMs;
    }
  }
  return pointerDeltaPxToRawMs(totalDeltaY);
}

/**
 * Resolves the target column offset from pointer X using measured column headers
 * (picking the nearest column across inter-column gaps, never falling back to a
 * fixed pixel stride when real header layout exists).
 */
function resolveDayOffsetFromPointer(
  viewport: HTMLDivElement | null,
  weekDates: readonly string[],
  originLocalDate: string,
  clientX: number,
  totalDeltaX: number,
): number {
  const originIndex = weekDates.indexOf(originLocalDate);
  if (originIndex < 0) {
    return 0;
  }

  if (viewport !== null) {
    const headers = Array.from(viewport.querySelectorAll<HTMLElement>("[data-week-col-date]"));
    const measured = headers
      .map((el) => ({
        date: el.getAttribute("data-week-col-date") ?? "",
        rect: el.getBoundingClientRect(),
      }))
      .filter((item) => item.rect.width > 0);

    if (measured.length === weekDates.length) {
      for (let index = 0; index < measured.length - 1; index += 1) {
        const current = measured[index] as { readonly date: string; readonly rect: DOMRect };
        const next = measured[index + 1] as { readonly date: string; readonly rect: DOMRect };
        const boundaryX = (current.rect.right + next.rect.left) / 2;
        if (clientX < boundaryX) {
          return index - originIndex;
        }
      }
      return measured.length - 1 - originIndex;
    }
  }

  // Fallback for synthetic jsdom tests where column rects have zero width
  const rawSteps = Math.round(totalDeltaX / FALLBACK_COLUMN_WIDTH_PX);
  const clampedIndex = Math.max(0, Math.min(weekDates.length - 1, originIndex + rawSteps));
  return clampedIndex - originIndex;
}

function compute2DAutoScroll(
  viewport: HTMLDivElement | null,
  clientX: number,
  clientY: number,
  lastClientX: number,
  lastClientY: number,
  prevX: ScrollAxisDir,
  prevY: ScrollAxisDir,
): { readonly dirX: ScrollAxisDir; readonly dirY: ScrollAxisDir } {
  let dirX: ScrollAxisDir = 0;
  let dirY: ScrollAxisDir = 0;
  const movingLeft = clientX < lastClientX;
  const movingRight = clientX > lastClientX;
  const movingUp = clientY < lastClientY;
  const movingDown = clientY > lastClientY;

  if (viewport !== null) {
    const rect = viewport.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const rulerWidth =
        viewport.querySelector<HTMLElement>('[data-testid="week-time-ruler"]')?.clientWidth ?? 60;
      const headerHeight =
        viewport.querySelector<HTMLElement>("[data-week-col-date]")?.clientHeight ?? 52;

      if (viewport.scrollWidth > viewport.clientWidth) {
        if (
          clientX < rect.left + rulerWidth + AUTO_SCROLL_EDGE_PX &&
          (movingLeft || prevX === -1)
        ) {
          dirX = viewport.scrollLeft > 0 ? -1 : 0;
        } else if (clientX > rect.right - AUTO_SCROLL_EDGE_PX && (movingRight || prevX === 1)) {
          dirX = viewport.scrollLeft < viewport.scrollWidth - viewport.clientWidth ? 1 : 0;
        }
      }

      if (viewport.scrollHeight > viewport.clientHeight) {
        if (
          clientY < rect.top + headerHeight + AUTO_SCROLL_EDGE_PX &&
          (movingUp || prevY === -1)
        ) {
          dirY = viewport.scrollTop > 0 ? -1 : 0;
        } else if (clientY > rect.bottom - AUTO_SCROLL_EDGE_PX && (movingDown || prevY === 1)) {
          dirY = viewport.scrollTop < viewport.scrollHeight - viewport.clientHeight ? 1 : 0;
        }
        return { dirX, dirY };
      }
    }
  }

  // Fallback to window vertical scroll when the week viewport has no internal vertical overflow
  const doc = document.documentElement;
  if (doc.scrollHeight > window.innerHeight) {
    if (clientY < AUTO_SCROLL_EDGE_PX && (movingUp || prevY === -1)) {
      dirY = window.scrollY > 0 ? -1 : 0;
    } else if (clientY > window.innerHeight - AUTO_SCROLL_EDGE_PX && (movingDown || prevY === 1)) {
      dirY = window.scrollY + window.innerHeight < doc.scrollHeight ? 1 : 0;
    }
  }

  return { dirX, dirY };
}

function stepViewport2D(
  viewport: HTMLDivElement | null,
  dirX: ScrollAxisDir,
  dirY: ScrollAxisDir,
): boolean {
  let moved = false;
  if (viewport !== null) {
    if (dirX !== 0 && viewport.scrollWidth > viewport.clientWidth) {
      const beforeLeft = viewport.scrollLeft;
      viewport.scrollLeft = Math.max(
        0,
        Math.min(
          viewport.scrollWidth - viewport.clientWidth,
          beforeLeft + dirX * AUTO_SCROLL_STEP_PX,
        ),
      );
      moved = moved || viewport.scrollLeft !== beforeLeft;
    }
    if (dirY !== 0 && viewport.scrollHeight > viewport.clientHeight) {
      const beforeTop = viewport.scrollTop;
      viewport.scrollTop = Math.max(
        0,
        Math.min(
          viewport.scrollHeight - viewport.clientHeight,
          beforeTop + dirY * AUTO_SCROLL_STEP_PX,
        ),
      );
      return moved || viewport.scrollTop !== beforeTop;
    }
  }
  if (dirY !== 0 && typeof window.scrollBy === "function") {
    const beforeY = window.scrollY;
    window.scrollBy(0, dirY * AUTO_SCROLL_STEP_PX);
    moved = moved || window.scrollY !== beforeY;
  }
  return moved;
}

export function useWeekTimelineGesture(options: UseWeekTimelineGestureOptions) {
  const {
    deviceId,
    reportingTimeZone,
    weekDates,
    savedEntries,
    disabled,
    viewportRef,
    onCommit,
  } = options;

  const [activeGesture, setActiveGesture] = useState<ActiveWeekGesture | null>(null);
  const pointerSessionRef = useRef<WeekPointerSession | null>(null);
  const autoScrollRafRef = useRef<number | null>(null);
  const keyboardStateRef = useRef<{
    readonly blockKey: string;
    readonly kind: TimelineGestureKind;
    readonly dayOffset: number;
    readonly timeDeltaMs: number;
    readonly target: WeekGestureTarget;
  } | null>(null);
  const suppressClickKeyRef = useRef<string | null>(null);
  const suppressClickTimerRef = useRef<number | null>(null);

  const clearSuppressedClick = useCallback(() => {
    if (suppressClickTimerRef.current !== null) {
      window.clearTimeout(suppressClickTimerRef.current);
      suppressClickTimerRef.current = null;
    }
    suppressClickKeyRef.current = null;
  }, []);

  const armSuppressedClick = useCallback(
    (blockKey: string) => {
      clearSuppressedClick();
      suppressClickKeyRef.current = blockKey;
      // Expire after the current browser click turn so a drag released away from the origin block
      // never swallows a later unrelated click on that block.
      suppressClickTimerRef.current = window.setTimeout(() => {
        suppressClickTimerRef.current = null;
        suppressClickKeyRef.current = null;
      }, 0);
    },
    [clearSuppressedClick],
  );

  const stopAutoScroll = useCallback(() => {
    if (autoScrollRafRef.current !== null && typeof window.cancelAnimationFrame === "function") {
      window.cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = null;
    }
  }, []);

  const computeForTarget = useCallback(
    (
      target: WeekGestureTarget,
      kind: TimelineGestureKind,
      dayOffset: number,
      rawTimeDeltaMs: number,
      snapMs: number,
    ): WeeklyGesturePreview =>
      computeWeeklyGesturePreview({
        kind,
        originalStartIso: target.originalStart,
        originalEndIso: target.originalEnd,
        originLocalDate: target.originLocalDate,
        dayOffset,
        rawTimeDeltaMs,
        snapMs,
        reportingTimeZone,
        deviceId,
        savedEntries,
        ...(target.targetKind === "saved-entry" ? { excludeEntryId: target.entry.id } : {}),
      }),
    [deviceId, reportingTimeZone, savedEntries],
  );

  const cancelGesture = useCallback(() => {
    stopAutoScroll();
    const session = pointerSessionRef.current;
    if (session !== null) {
      if (session.activated && session.kind === "move") {
        armSuppressedClick(session.target.blockKey);
      }
      safeReleasePointerCapture(session.captureElement, session.pointerId);
      pointerSessionRef.current = null;
    }
    keyboardStateRef.current = null;
    setActiveGesture(null);
  }, [armSuppressedClick, stopAutoScroll]);

  useEffect(() => {
    if (disabled && (activeGesture !== null || pointerSessionRef.current !== null)) {
      cancelGesture();
    }
  }, [disabled, activeGesture, cancelGesture]);

  useEffect(
    () => () => {
      stopAutoScroll();
      clearSuppressedClick();
      const session = pointerSessionRef.current;
      if (session !== null) {
        safeReleasePointerCapture(session.captureElement, session.pointerId);
        pointerSessionRef.current = null;
      }
    },
    [clearSuppressedClick, stopAutoScroll],
  );

  const commitKeyboardGesture = useCallback(() => {
    if (activeGesture === null || activeGesture.inputMode !== "keyboard") {
      return;
    }
    const { target, preview } = activeGesture;
    keyboardStateRef.current = null;
    setActiveGesture(null);
    if (preview.changed) {
      onCommit(target, preview);
    }
  }, [activeGesture, onCommit]);

  const recomputePointerFromScroll = useCallback(() => {
    const session = pointerSessionRef.current;
    if (session === null || !session.activated) {
      return;
    }
    const viewport = viewportRef.current;
    const totalDeltaX =
      session.lastClientX -
      session.startClientX +
      ((viewport?.scrollLeft ?? 0) - session.startScrollLeft);
    const totalDeltaY =
      session.lastClientY -
      session.startClientY +
      ((viewport?.scrollTop ?? 0) - session.startScrollTop) +
      (window.scrollY - session.startWindowScrollY);
    const dayOffset =
      session.kind === "move"
        ? resolveDayOffsetFromPointer(
            viewport,
            weekDates,
            session.target.originLocalDate,
            session.lastClientX,
            totalDeltaX,
          )
        : 0;
    const rawTimeDeltaMs = resolveRawVerticalDeltaMs(
      viewport,
      session,
      session.lastClientY,
      totalDeltaY,
    );
    const snapMs = session.shiftKey ? FINE_GESTURE_SNAP_MS : DEFAULT_GESTURE_SNAP_MS;
    const nextPreview = computeForTarget(
      session.target,
      session.kind,
      dayOffset,
      rawTimeDeltaMs,
      snapMs,
    );
    pointerSessionRef.current = { ...session, preview: nextPreview };
    setActiveGesture({
      inputMode: "pointer",
      dockEdge: session.dockEdge,
      target: session.target,
      preview: nextPreview,
    });
  }, [computeForTarget, viewportRef, weekDates]);

  const ensureAutoScrollLoop = useCallback(() => {
    if (autoScrollRafRef.current !== null || typeof window.requestAnimationFrame !== "function") {
      return;
    }
    const tick = (): void => {
      autoScrollRafRef.current = null;
      const session = pointerSessionRef.current;
      if (
        session === null ||
        !session.activated ||
        (session.autoScrollX === 0 && session.autoScrollY === 0)
      ) {
        return;
      }
      const moved = stepViewport2D(viewportRef.current, session.autoScrollX, session.autoScrollY);
      if (!moved) {
        pointerSessionRef.current = { ...session, autoScrollX: 0, autoScrollY: 0 };
        return;
      }
      recomputePointerFromScroll();
      autoScrollRafRef.current = window.requestAnimationFrame(tick);
    };
    autoScrollRafRef.current = window.requestAnimationFrame(tick);
  }, [recomputePointerFromScroll, viewportRef]);

  useEffect(() => {
    // A possible drag is not visible yet. Reading its ref avoids rendering on every press and release.
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && (activeGesture !== null || pointerSessionRef.current !== null)) {
        event.preventDefault();
        cancelGesture();
      }
    };
    const onWindowScroll = (): void => {
      recomputePointerFromScroll();
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onWindowScroll, { passive: true });
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onWindowScroll);
    };
  }, [activeGesture, cancelGesture, recomputePointerFromScroll]);

  const startPointerGesture = useCallback(
    (
      event: ReactPointerEvent<HTMLElement>,
      target: WeekGestureTarget,
      kind: TimelineGestureKind,
    ) => {
      if (disabled || pointerSessionRef.current !== null) {
        return;
      }
      if (event.pointerType === "mouse" && event.button !== 0) {
        return;
      }
      if (kind !== "move") {
        event.preventDefault();
        event.stopPropagation();
      }

      clearSuppressedClick();
      keyboardStateRef.current = null;
      const captureElement = event.currentTarget;
      try {
        captureElement.setPointerCapture?.(event.pointerId);
      } catch {
        // Ignore in synthetic environments
      }

      const viewport = viewportRef.current;
      // A click should not read layout for every ruler tick. Resize starts
      // immediately, but a move only needs the bands once it becomes a drag.
      const measuredBands = kind === "move"
        ? []
        : measureWeeklyVerticalBands(viewport, target.originLocalDate, reportingTimeZone);
      const viewportRect = viewport?.getBoundingClientRect() ?? null;
      const startContentY =
        viewport !== null && viewportRect !== null && viewportRect.height > 0
          ? event.clientY - viewportRect.top + viewport.scrollTop
          : null;

      const snapMs = event.shiftKey ? FINE_GESTURE_SNAP_MS : DEFAULT_GESTURE_SNAP_MS;
      const initialPreview = computeForTarget(target, kind, 0, 0, snapMs);
      const activated = kind !== "move";
      const dockEdge = chooseDockEdge(event.clientY);

      pointerSessionRef.current = {
        pointerId: event.pointerId,
        captureElement,
        target,
        kind,
        dockEdge,
        startClientX: event.clientX,
        startClientY: event.clientY,
        lastClientX: event.clientX,
        lastClientY: event.clientY,
        startScrollLeft: viewport?.scrollLeft ?? 0,
        startScrollTop: viewport?.scrollTop ?? 0,
        startWindowScrollY: window.scrollY,
        startContentY,
        measuredBands,
        shiftKey: event.shiftKey,
        activated,
        autoScrollX: 0,
        autoScrollY: 0,
        preview: initialPreview,
      };

      if (activated) {
        setActiveGesture({
          inputMode: "pointer",
          dockEdge,
          target,
          preview: initialPreview,
        });
      }
    },
    [clearSuppressedClick, computeForTarget, disabled, reportingTimeZone, viewportRef],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const session = pointerSessionRef.current;
      if (session === null || session.pointerId !== event.pointerId) {
        return;
      }

      const viewport = viewportRef.current;
      let dirX: ScrollAxisDir = 0;
      let dirY: ScrollAxisDir = 0;
      if (session.activated) {
        const dirs = compute2DAutoScroll(
          viewport,
          event.clientX,
          event.clientY,
          session.lastClientX,
          session.lastClientY,
          session.autoScrollX,
          session.autoScrollY,
        );
        dirX = dirs.dirX;
        dirY = dirs.dirY;
        if (dirX !== 0 || dirY !== 0) {
          stepViewport2D(viewport, dirX, dirY);
        }
      }

      const totalDeltaX =
        event.clientX -
        session.startClientX +
        ((viewport?.scrollLeft ?? 0) - session.startScrollLeft);
      const totalDeltaY =
        event.clientY -
        session.startClientY +
        ((viewport?.scrollTop ?? 0) - session.startScrollTop) +
        (window.scrollY - session.startWindowScrollY);

      const activated =
        session.activated || Math.hypot(totalDeltaX, totalDeltaY) >= MOVE_DRAG_THRESHOLD_PX;
      if (!activated) {
        pointerSessionRef.current = {
          ...session,
          lastClientX: event.clientX,
          lastClientY: event.clientY,
        };
        return;
      }

      event.preventDefault();
      const dayOffset =
        session.kind === "move"
          ? resolveDayOffsetFromPointer(
              viewport,
              weekDates,
              session.target.originLocalDate,
              event.clientX,
              totalDeltaX,
            )
          : 0;
      const drag = session.activated ? session : {
        ...session,
        measuredBands: measureWeeklyVerticalBands(viewport, session.target.originLocalDate, reportingTimeZone),
      };
      const rawTimeDeltaMs = resolveRawVerticalDeltaMs(viewport, drag, event.clientY, totalDeltaY);
      const snapMs = event.shiftKey ? FINE_GESTURE_SNAP_MS : DEFAULT_GESTURE_SNAP_MS;
      const nextPreview = computeForTarget(
        session.target,
        session.kind,
        dayOffset,
        rawTimeDeltaMs,
        snapMs,
      );

      pointerSessionRef.current = {
        ...drag,
        lastClientX: event.clientX,
        lastClientY: event.clientY,
        shiftKey: event.shiftKey,
        activated: true,
        autoScrollX: dirX,
        autoScrollY: dirY,
        preview: nextPreview,
      };
      if (dirX !== 0 || dirY !== 0) {
        ensureAutoScrollLoop();
      } else {
        stopAutoScroll();
      }

      setActiveGesture({
        inputMode: "pointer",
        dockEdge: session.dockEdge,
        target: session.target,
        preview: nextPreview,
      });
    },
    [computeForTarget, ensureAutoScrollLoop, reportingTimeZone, stopAutoScroll, viewportRef, weekDates],
  );

  const handlePointerUp = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const session = pointerSessionRef.current;
      if (session === null || session.pointerId !== event.pointerId) {
        return;
      }
      stopAutoScroll();
      safeReleasePointerCapture(session.captureElement, session.pointerId);
      pointerSessionRef.current = null;
      setActiveGesture(null);

      if (session.activated) {
        if (session.kind === "move") {
          armSuppressedClick(session.target.blockKey);
        }
        if (session.preview.changed) {
          onCommit(session.target, session.preview);
        }
      }
    },
    [armSuppressedClick, onCommit, stopAutoScroll],
  );

  const handlePointerCancel = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const session = pointerSessionRef.current;
      if (session === null || session.pointerId !== event.pointerId) {
        return;
      }
      stopAutoScroll();
      safeReleasePointerCapture(session.captureElement, session.pointerId);
      pointerSessionRef.current = null;
      setActiveGesture(null);
    },
    [stopAutoScroll],
  );

  const handleLostPointerCapture = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const session = pointerSessionRef.current;
      if (session === null || session.pointerId !== event.pointerId) {
        return;
      }
      stopAutoScroll();
      pointerSessionRef.current = null;
      setActiveGesture(null);
    },
    [stopAutoScroll],
  );

  const consumeSuppressedClick = useCallback(
    (blockKey: string): boolean => {
      if (suppressClickKeyRef.current === blockKey) {
        clearSuppressedClick();
        return true;
      }
      return false;
    },
    [clearSuppressedClick],
  );

  const nudgeByKeyboard = useCallback(
    (
      target: WeekGestureTarget,
      kind: TimelineGestureKind,
      delta: { readonly dayDelta?: number; readonly timeDeltaMs?: number },
    ) => {
      if (disabled) {
        return;
      }
      clearSuppressedClick();
      stopAutoScroll();
      const pointerSession = pointerSessionRef.current;
      if (pointerSession !== null) {
        safeReleasePointerCapture(pointerSession.captureElement, pointerSession.pointerId);
        pointerSessionRef.current = null;
      }

      const existing = keyboardStateRef.current;
      const sameSession =
        existing !== null && existing.blockKey === target.blockKey && existing.kind === kind;

      const nextDayOffset =
        kind === "move"
          ? (sameSession ? existing.dayOffset : 0) + (delta.dayDelta ?? 0)
          : 0;
      const nextTimeDeltaMs =
        (sameSession ? existing.timeDeltaMs : 0) + (delta.timeDeltaMs ?? 0);

      const timeStep = Math.abs(delta.timeDeltaMs ?? 0);
      const snapMs =
        timeStep > 0 && timeStep < DEFAULT_GESTURE_SNAP_MS
          ? FINE_GESTURE_SNAP_MS
          : DEFAULT_GESTURE_SNAP_MS;

      const preview = computeForTarget(target, kind, nextDayOffset, nextTimeDeltaMs, snapMs);
      const activeRect =
        document.activeElement instanceof HTMLElement
          ? document.activeElement.getBoundingClientRect()
          : null;
      const dockEdge =
        activeRect !== null && activeRect.height > 0
          ? chooseDockEdge(activeRect.top + activeRect.height / 2)
          : "bottom";

      keyboardStateRef.current = {
        blockKey: target.blockKey,
        kind,
        dayOffset: preview.dayOffset,
        timeDeltaMs: preview.timeDeltaMs,
        target,
      };
      setActiveGesture({ inputMode: "keyboard", dockEdge, target, preview });
    },
    [clearSuppressedClick, computeForTarget, disabled, stopAutoScroll],
  );

  return useMemo(() => ({
    activeGesture,
    startPointerGesture,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
    handleLostPointerCapture,
    handleViewportScroll: recomputePointerFromScroll,
    consumeSuppressedClick,
    nudgeByKeyboard,
    commitKeyboardGesture,
    cancelGesture,
  }), [
    activeGesture, startPointerGesture, handlePointerMove, handlePointerUp, handlePointerCancel,
    handleLostPointerCapture, recomputePointerFromScroll, consumeSuppressedClick, nudgeByKeyboard,
    commitKeyboardGesture, cancelGesture,
  ]);
}
