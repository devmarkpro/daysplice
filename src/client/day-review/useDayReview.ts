import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ApiErrorCodeV1,
  CorrectCapturedSpanRequestV1,
  CreateManualEntryRequestV1,
  DevicesResponseV1,
  DiscoveredDeviceV1,
  EditedTimelineResponseV1,
  EditMutationResponseV1,
  EntryConflictSummaryV1,
  HealthResponseV1,
  HideCapturedSpanRequestV1,
  MergeEntriesRequestV1,
  RestoreCorrectionRequestV1,
  SplitEntryRequestV1,
  UpdateManualEntryRequestV1,
} from "../../contracts/index.ts";
import {
  addCalendarDays,
  formatLocalDateInTimeZone,
  isValidIsoDate,
} from "../../domain/index.ts";
import { DayspliceApiError, type DayspliceClient } from "../api/index.ts";
import { createDemoClient, DEMO_DEFAULT_DATE } from "./demoClient.ts";

export type ReviewMode = "live" | "demo";
export type TimelineViewBasis = "edited" | "observed";

export interface LoadError {
  readonly message: string;
  readonly code?: ApiErrorCodeV1;
  readonly status?: number;
}

export interface MutationError extends LoadError {
  readonly conflicts?: readonly EntryConflictSummaryV1[];
}

export type AsyncResource<T> =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly data: T }
  | { readonly status: "error"; readonly error: LoadError };

export interface UseDayReviewOptions {
  readonly liveClient: DayspliceClient;
  readonly initialMode?: ReviewMode;
  readonly initialDate?: string;
  readonly initialDeviceId?: string;
}

export interface StatusAnnouncement {
  readonly id: number;
  readonly text: string;
}

export interface DayReviewController {
  readonly mode: ReviewMode;
  readonly setMode: (nextMode: ReviewMode) => void;
  readonly viewBasis: TimelineViewBasis;
  readonly setViewBasis: (basis: TimelineViewBasis) => void;
  readonly health: AsyncResource<HealthResponseV1>;
  readonly devices: AsyncResource<DevicesResponseV1>;
  readonly timeline: AsyncResource<EditedTimelineResponseV1> | null;
  readonly selectedDeviceId: string | null;
  readonly selectedDate: string | null;
  readonly todayDate: string | null;
  readonly isMutating: boolean;
  readonly isRefreshing: boolean;
  readonly mutationError: MutationError | null;
  readonly statusAnnouncement: StatusAnnouncement | null;
  readonly setDeviceId: (deviceId: string) => void;
  readonly setDate: (isoDate: string) => void;
  readonly goToPreviousDay: () => void;
  readonly goToNextDay: () => void;
  readonly goToToday: () => void;
  readonly retry: () => void;
  readonly refreshTimeline: () => void;
  readonly clearMutationError: () => void;
  readonly createEntry: (
    request: Omit<CreateManualEntryRequestV1, "expectedRevision">,
  ) => Promise<boolean>;
  readonly updateEntry: (
    entryId: string,
    request: Omit<UpdateManualEntryRequestV1, "expectedRevision">,
    options?: { readonly onEntryConflict?: () => void },
  ) => Promise<boolean>;
  readonly splitEntry: (
    entryId: string,
    request: Omit<SplitEntryRequestV1, "expectedRevision">,
  ) => Promise<boolean>;
  readonly mergeEntries: (
    request: Omit<MergeEntriesRequestV1, "expectedRevision">,
  ) => Promise<boolean>;
  readonly deleteEntry: (entryId: string) => Promise<boolean>;
  readonly hideSpan: (
    request: Omit<HideCapturedSpanRequestV1, "expectedRevision">,
  ) => Promise<boolean>;
  readonly correctCapturedSpan: (
    request: Omit<CorrectCapturedSpanRequestV1, "expectedRevision">,
    options?: { readonly onEntryConflict?: () => void },
  ) => Promise<boolean>;
  readonly restoreSpan: (
    request: Omit<RestoreCorrectionRequestV1, "expectedRevision">,
  ) => Promise<boolean>;
  readonly undoLatest: () => Promise<boolean>;
}

function toLoadError(error: unknown, fallbackMessage: string): LoadError {
  if (error instanceof DayspliceApiError) {
    return {
      message: error.message,
      status: error.status,
      ...(error.code !== undefined ? { code: error.code } : {}),
    };
  }
  return { message: fallbackMessage };
}

function toMutationError(error: unknown, fallbackMessage: string): MutationError {
  if (error instanceof DayspliceApiError) {
    return {
      message: error.message,
      status: error.status,
      ...(error.code !== undefined ? { code: error.code } : {}),
      ...(error.conflicts !== undefined ? { conflicts: error.conflicts } : {}),
    };
  }
  return { message: fallbackMessage };
}

function chooseDefaultDeviceId(
  devices: readonly DiscoveredDeviceV1[],
  preferredId: string | null,
): string | null {
  if (devices.length === 0) {
    return null;
  }
  if (preferredId !== null && devices.some((device) => device.deviceId === preferredId)) {
    return preferredId;
  }
  const withBothWatchers = devices.find(
    (device) => device.watchers.window === "present" && device.watchers.afk === "present",
  );
  if (withBothWatchers !== undefined) {
    return withBothWatchers.deviceId;
  }
  const withWindow = devices.find((device) => device.watchers.window === "present");
  return withWindow?.deviceId ?? devices[0]?.deviceId ?? null;
}

function readInitialUrlSelection(): {
  readonly mode?: ReviewMode;
  readonly date?: string;
  readonly device?: string;
} {
  try {
    const pathname = window.location.pathname;
    const params = new URLSearchParams(window.location.search);
    const modeParam = params.get("mode");
    const dateParam = params.get("date");
    const deviceParam = params.get("device");

    let mode: ReviewMode | undefined;
    if (pathname === "/demo" || modeParam === "demo") {
      mode = "demo";
    } else if (modeParam === "live") {
      mode = "live";
    }

    const date = dateParam !== null && isValidIsoDate(dateParam) ? dateParam : undefined;
    const device = deviceParam !== null && deviceParam.trim().length > 0 ? deviceParam : undefined;

    return {
      ...(mode !== undefined ? { mode } : {}),
      ...(date !== undefined ? { date } : {}),
      ...(device !== undefined ? { device } : {}),
    };
  } catch {
    return {};
  }
}

export function useDayReview(options: UseDayReviewOptions): DayReviewController {
  const demoClient = useMemo(() => createDemoClient(), []);
  const urlDefaults = useMemo(() => readInitialUrlSelection(), []);

  const [mode, setModeState] = useState<ReviewMode>(
    () => options.initialMode ?? urlDefaults.mode ?? "live",
  );
  const [viewBasis, setViewBasis] = useState<TimelineViewBasis>("edited");
  const [attempt, setAttempt] = useState(0);
  const [mutationRefresh, setMutationRefresh] = useState(0);
  const [isMutating, setIsMutating] = useState(false);
  const [mutationError, setMutationError] = useState<MutationError | null>(null);
  const [statusAnnouncement, setStatusAnnouncement] = useState<StatusAnnouncement | null>(null);

  const activeClient = mode === "demo" ? demoClient : options.liveClient;
  const csrfTokenCacheRef = useRef<WeakMap<DayspliceClient, string>>(new WeakMap());
  const currentRevisionRef = useRef<number | undefined>(undefined);
  const announcementIdRef = useRef(0);

  const [preferredDeviceByMode, setPreferredDeviceByMode] = useState<
    Readonly<Record<ReviewMode, string | null>>
  >(() => ({
    live:
      options.initialDeviceId ??
      (urlDefaults.mode !== "demo" ? (urlDefaults.device ?? null) : null),
    demo:
      options.initialDeviceId ??
      (urlDefaults.mode === "demo" ? urlDefaults.device : undefined) ??
      "workstation-alpha",
  }));

  const [dateByMode, setDateByMode] = useState<Readonly<Record<ReviewMode, string | null>>>(() => {
    const validInitial =
      options.initialDate !== undefined && isValidIsoDate(options.initialDate)
        ? options.initialDate
        : null;
    const validUrl = urlDefaults.date ?? null;
    return {
      live: validInitial ?? (urlDefaults.mode !== "demo" ? validUrl : null),
      demo: validInitial ?? (urlDefaults.mode === "demo" ? validUrl : null) ?? DEMO_DEFAULT_DATE,
    };
  });

  const [healthEntry, setHealthEntry] = useState<{
    readonly client: DayspliceClient;
    readonly key: string;
    readonly resource: AsyncResource<HealthResponseV1>;
  }>(() => ({
    client: activeClient,
    key: "",
    resource: { status: "loading" },
  }));

  const [devicesEntry, setDevicesEntry] = useState<{
    readonly client: DayspliceClient;
    readonly key: string;
    readonly resource: AsyncResource<DevicesResponseV1>;
  }>(() => ({
    client: activeClient,
    key: "",
    resource: { status: "loading" },
  }));

  const [timelineEntry, setTimelineEntry] = useState<{
    readonly client: DayspliceClient;
    readonly baseKey: string;
    readonly refreshVersion: number;
    readonly resource: AsyncResource<EditedTimelineResponseV1>;
  }>(() => ({
    client: activeClient,
    baseKey: "",
    refreshVersion: -1,
    resource: { status: "loading" },
  }));

  const scopeKey = `${mode}:${String(attempt)}`;

  // 1. Load health (service readiness + canonical reportingTimeZone + server clock for Today)
  useEffect(() => {
    const controller = new AbortController();

    async function loadHealth(): Promise<void> {
      try {
        const data = await activeClient.getHealth(controller.signal);
        if (!controller.signal.aborted) {
          setHealthEntry({
            client: activeClient,
            key: scopeKey,
            resource: { status: "ready", data },
          });
        }
      } catch (error: unknown) {
        if (controller.signal.aborted) {
          return;
        }
        setHealthEntry({
          client: activeClient,
          key: scopeKey,
          resource: {
            status: "error",
            error: toLoadError(error, "Unable to reach the local Daysplice service."),
          },
        });
      }
    }

    void loadHealth();
    return () => {
      controller.abort();
    };
  }, [activeClient, scopeKey]);

  const health = useMemo<AsyncResource<HealthResponseV1>>(
    () =>
      healthEntry.client === activeClient && healthEntry.key === scopeKey
        ? healthEntry.resource
        : { status: "loading" },
    [healthEntry, activeClient, scopeKey],
  );

  // 2. Load devices once health is ready
  const shouldLoadDevices = health.status === "ready";
  useEffect(() => {
    if (!shouldLoadDevices) {
      return;
    }

    const controller = new AbortController();

    async function loadDevices(): Promise<void> {
      try {
        const data = await activeClient.getDevices(controller.signal);
        if (!controller.signal.aborted) {
          setDevicesEntry({
            client: activeClient,
            key: scopeKey,
            resource: { status: "ready", data },
          });
        }
      } catch (error: unknown) {
        if (controller.signal.aborted) {
          return;
        }
        setDevicesEntry({
          client: activeClient,
          key: scopeKey,
          resource: {
            status: "error",
            error: toLoadError(error, "Unable to discover local ActivityWatch devices."),
          },
        });
      }
    }

    void loadDevices();
    return () => {
      controller.abort();
    };
  }, [activeClient, scopeKey, shouldLoadDevices]);

  const devices = useMemo<AsyncResource<DevicesResponseV1>>(
    () =>
      !shouldLoadDevices || devicesEntry.client !== activeClient || devicesEntry.key !== scopeKey
        ? { status: "loading" }
        : devicesEntry.resource,
    [shouldLoadDevices, devicesEntry, activeClient, scopeKey],
  );

  const todayDate = useMemo(() => {
    if (mode === "demo") {
      return DEMO_DEFAULT_DATE;
    }
    if (health.status !== "ready") {
      return null;
    }
    const checkedMs = Date.parse(health.data.checkedAt);
    if (!Number.isFinite(checkedMs)) {
      return null;
    }
    return formatLocalDateInTimeZone(checkedMs, health.data.reportingTimeZone);
  }, [mode, health]);

  const selectedDate = dateByMode[mode] ?? todayDate;

  const selectedDeviceId = useMemo(() => {
    if (devices.status !== "ready") {
      return null;
    }
    return chooseDefaultDeviceId(devices.data.devices, preferredDeviceByMode[mode]);
  }, [devices, preferredDeviceByMode, mode]);

  const timelineBaseKey =
    selectedDeviceId !== null && selectedDate !== null
      ? `${scopeKey}:${selectedDeviceId}:${selectedDate}`
      : "";

  // 3. Load combined Observed + Edited timeline when device, date, or mutation version changes
  useEffect(() => {
    if (selectedDeviceId === null || selectedDate === null || timelineBaseKey === "") {
      return;
    }

    const controller = new AbortController();
    const deviceId = selectedDeviceId;
    const localDate = selectedDate;
    const baseKey = timelineBaseKey;
    const targetRefreshVersion = mutationRefresh;

    async function loadTimeline(): Promise<void> {
      try {
        const data = await activeClient.getEditedTimeline(
          {
            kind: "local-day",
            deviceId,
            localDate,
          },
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setTimelineEntry({
            client: activeClient,
            baseKey,
            refreshVersion: targetRefreshVersion,
            resource: { status: "ready", data },
          });
        }
      } catch (error: unknown) {
        if (controller.signal.aborted) {
          return;
        }
        setTimelineEntry({
          client: activeClient,
          baseKey,
          refreshVersion: targetRefreshVersion,
          resource: {
            status: "error",
            error: toLoadError(error, "Unable to load activity for this day."),
          },
        });
      }
    }

    void loadTimeline();
    return () => {
      controller.abort();
    };
  }, [activeClient, selectedDeviceId, selectedDate, timelineBaseKey, mutationRefresh]);

  let timeline: AsyncResource<EditedTimelineResponseV1> | null = null;
  let isRefreshing = false;
  if (timelineBaseKey !== "") {
    const matchesBase =
      timelineEntry.client === activeClient && timelineEntry.baseKey === timelineBaseKey;
    timeline = matchesBase ? timelineEntry.resource : { status: "loading" };
    isRefreshing = matchesBase && timelineEntry.refreshVersion !== mutationRefresh;
  }

  useEffect(() => {
    currentRevisionRef.current =
      timeline?.status === "ready" ? timeline.data.revision : undefined;
  }, [timeline]);

  const announce = useCallback((text: string) => {
    announcementIdRef.current += 1;
    setStatusAnnouncement({ id: announcementIdRef.current, text });
  }, []);

  const ensureCsrfToken = useCallback(
    async (forceRefresh = false): Promise<string> => {
      if (!forceRefresh) {
        const cached = csrfTokenCacheRef.current.get(activeClient);
        if (cached !== undefined) {
          return cached;
        }
      }
      const session = await activeClient.getSession();
      csrfTokenCacheRef.current.set(activeClient, session.csrfToken);
      return session.csrfToken;
    },
    [activeClient],
  );

  const runMutation = useCallback(
    async (
      execute: (
        csrfToken: string,
        expectedRevision: number | undefined,
      ) => Promise<EditMutationResponseV1>,
      successMessage: string,
      failureFallback: string,
      options?: { readonly onEntryConflict?: () => void },
    ): Promise<boolean> => {
      setIsMutating(true);
      setMutationError(null);
      try {
        const expectedRevision = currentRevisionRef.current;
        const token = await ensureCsrfToken(false);
        let result: EditMutationResponseV1;
        try {
          result = await execute(token, expectedRevision);
        } catch (firstError: unknown) {
          if (firstError instanceof DayspliceApiError && firstError.status === 401) {
            csrfTokenCacheRef.current.delete(activeClient);
            const refreshedToken = await ensureCsrfToken(true);
            result = await execute(refreshedToken, expectedRevision);
          } else {
            throw firstError;
          }
        }
        currentRevisionRef.current = result.revision;
        announce(successMessage);
        setMutationRefresh((current) => current + 1);
        return true;
      } catch (error: unknown) {
        const mapped = toMutationError(error, failureFallback);
        setMutationError(mapped);
        // Automatically refresh latest revision in the background on 409 revision-conflict
        // or 409 entry-conflict so the editor reflects current colliding entries.
        if (mapped.code === "revision-conflict" || mapped.code === "entry-conflict") {
          setMutationRefresh((current) => current + 1);
        }
        if (mapped.code === "entry-conflict") {
          options?.onEntryConflict?.();
        }
        return false;
      } finally {
        setIsMutating(false);
      }
    },
    [activeClient, announce, ensureCsrfToken],
  );

  const createEntry = useCallback(
    (request: Omit<CreateManualEntryRequestV1, "expectedRevision">) =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.createEntry(
            {
              ...request,
              ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            },
            csrf,
          ),
        `Saved manual entry "${request.label.trim()}".`,
        "Could not save the manual entry. Your draft was kept so you can retry.",
      ),
    [activeClient, runMutation],
  );

  const updateEntry = useCallback(
    (
      entryId: string,
      request: Omit<UpdateManualEntryRequestV1, "expectedRevision">,
      options?: { readonly onEntryConflict?: () => void },
    ) =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.updateEntry(
            entryId,
            {
              ...request,
              ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            },
            csrf,
          ),
        "Updated entry.",
        "Could not save changes to this entry. Your edits were kept so you can retry.",
        options,
      ),
    [activeClient, runMutation],
  );

  const splitEntry = useCallback(
    (entryId: string, request: Omit<SplitEntryRequestV1, "expectedRevision">) =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.splitEntry(
            entryId,
            {
              ...request,
              ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            },
            csrf,
          ),
        "Split entry into two intervals.",
        "Could not split this entry. Your split settings were kept so you can retry.",
      ),
    [activeClient, runMutation],
  );

  const mergeEntries = useCallback(
    (request: Omit<MergeEntriesRequestV1, "expectedRevision">) =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.mergeEntries(
            {
              ...request,
              ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            },
            csrf,
          ),
        "Merged entries into one interval.",
        "Could not merge the selected entries. Your selection was kept so you can retry.",
      ),
    [activeClient, runMutation],
  );

  const deleteEntry = useCallback(
    (entryId: string) =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.deleteEntry(
            entryId,
            expectedRevision !== undefined ? { expectedRevision } : {},
            csrf,
          ),
        "Deleted entry.",
        "Could not delete this entry. Please retry.",
      ),
    [activeClient, runMutation],
  );

  const hideSpan = useCallback(
    (request: Omit<HideCapturedSpanRequestV1, "expectedRevision">) =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.hideSpan(
            {
              ...request,
              ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            },
            csrf,
          ),
        "Hid captured interval from Edited totals.",
        "Could not hide this interval. Please retry.",
      ),
    [activeClient, runMutation],
  );

  const correctCapturedSpan = useCallback(
    (
      request: Omit<CorrectCapturedSpanRequestV1, "expectedRevision">,
      options?: { readonly onEntryConflict?: () => void },
    ) =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.correctCapturedSpan(
            {
              ...request,
              ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            },
            csrf,
          ),
        `Moved captured interval to "${request.label.trim()}".`,
        "Could not save this captured-interval correction. Your draft was kept so you can retry.",
        options,
      ),
    [activeClient, runMutation],
  );

  const restoreSpan = useCallback(
    (request: Omit<RestoreCorrectionRequestV1, "expectedRevision">) =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.restoreSpan(
            {
              ...request,
              ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            },
            csrf,
          ),
        "Restored original captured interval.",
        "Could not restore this interval. Please retry.",
      ),
    [activeClient, runMutation],
  );

  const undoLatest = useCallback(
    () =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.undoLatest(
            expectedRevision !== undefined ? { expectedRevision } : {},
            csrf,
          ),
        "Undid the last edit.",
        "Could not undo the last edit. Please retry.",
      ),
    [activeClient, runMutation],
  );

  const clearMutationError = useCallback(() => {
    setMutationError(null);
  }, []);

  const setMode = useCallback((nextMode: ReviewMode) => {
    setMutationError(null);
    setStatusAnnouncement(null);
    setModeState(nextMode);
  }, []);

  const setDeviceId = useCallback(
    (deviceId: string) => {
      setMutationError(null);
      setPreferredDeviceByMode((current) => ({ ...current, [mode]: deviceId }));
    },
    [mode],
  );

  const setDate = useCallback(
    (isoDate: string) => {
      if (!isValidIsoDate(isoDate)) {
        return;
      }
      setMutationError(null);
      setDateByMode((current) => ({ ...current, [mode]: isoDate }));
    },
    [mode],
  );

  const goToPreviousDay = useCallback(() => {
    if (selectedDate === null) {
      return;
    }
    setMutationError(null);
    const prev = addCalendarDays(selectedDate, -1);
    setDateByMode((current) => ({ ...current, [mode]: prev }));
  }, [mode, selectedDate]);

  const goToNextDay = useCallback(() => {
    if (selectedDate === null) {
      return;
    }
    setMutationError(null);
    const next = addCalendarDays(selectedDate, 1);
    setDateByMode((current) => ({ ...current, [mode]: next }));
  }, [mode, selectedDate]);

  const goToToday = useCallback(() => {
    if (todayDate === null) {
      return;
    }
    setMutationError(null);
    setDateByMode((current) => ({ ...current, [mode]: todayDate }));
  }, [mode, todayDate]);

  const retry = useCallback(() => {
    setMutationError(null);
    setAttempt((current) => current + 1);
  }, []);

  const refreshTimeline = useCallback(() => {
    setMutationError(null);
    if (health.status === "ready" && devices.status === "ready") {
      setMutationRefresh((current) => current + 1);
    } else {
      setAttempt((current) => current + 1);
    }
  }, [health.status, devices.status]);

  return {
    mode,
    setMode,
    viewBasis,
    setViewBasis,
    health,
    devices,
    timeline,
    selectedDeviceId,
    selectedDate,
    todayDate,
    isMutating,
    isRefreshing,
    mutationError,
    statusAnnouncement,
    setDeviceId,
    setDate,
    goToPreviousDay,
    goToNextDay,
    goToToday,
    retry,
    refreshTimeline,
    clearMutationError,
    createEntry,
    updateEntry,
    splitEntry,
    mergeEntries,
    deleteEntry,
    hideSpan,
    correctCapturedSpan,
    restoreSpan,
    undoLatest,
  };
}
