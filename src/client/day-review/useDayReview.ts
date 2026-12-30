import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  ApiErrorCodeV1,
  DevicesResponseV1,
  DiscoveredDeviceV1,
  HealthResponseV1,
  TimelineResponseV1,
} from "../../contracts/index.ts";
import {
  addCalendarDays,
  formatLocalDateInTimeZone,
  isValidIsoDate,
} from "../../domain/index.ts";
import { DayspliceApiError, type DayspliceClient } from "../api/index.ts";
import { createDemoClient, DEMO_DEFAULT_DATE } from "./demoClient.ts";

export type ReviewMode = "live" | "demo";

export interface LoadError {
  readonly message: string;
  readonly code?: ApiErrorCodeV1;
  readonly status?: number;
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

export interface DayReviewController {
  readonly mode: ReviewMode;
  readonly setMode: (nextMode: ReviewMode) => void;
  readonly health: AsyncResource<HealthResponseV1>;
  readonly devices: AsyncResource<DevicesResponseV1>;
  readonly timeline: AsyncResource<TimelineResponseV1> | null;
  readonly selectedDeviceId: string | null;
  readonly selectedDate: string | null;
  readonly todayDate: string | null;
  readonly setDeviceId: (deviceId: string) => void;
  readonly setDate: (isoDate: string) => void;
  readonly goToPreviousDay: () => void;
  readonly goToNextDay: () => void;
  readonly goToToday: () => void;
  readonly retry: () => void;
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
  const [attempt, setAttempt] = useState(0);

  const activeClient = mode === "demo" ? demoClient : options.liveClient;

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
    readonly key: string;
    readonly resource: AsyncResource<TimelineResponseV1>;
  }>(() => ({
    client: activeClient,
    key: "",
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

  const timelineKey =
    selectedDeviceId !== null && selectedDate !== null
      ? `${scopeKey}:${selectedDeviceId}:${selectedDate}`
      : "";

  // 3. Load canonical reconstructed day timeline when device and date are resolved
  useEffect(() => {
    if (selectedDeviceId === null || selectedDate === null || timelineKey === "") {
      return;
    }

    const controller = new AbortController();
    const deviceId = selectedDeviceId;
    const localDate = selectedDate;
    const requestKey = timelineKey;

    async function loadTimeline(): Promise<void> {
      try {
        const data = await activeClient.getTimeline(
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
            key: requestKey,
            resource: { status: "ready", data },
          });
        }
      } catch (error: unknown) {
        if (controller.signal.aborted) {
          return;
        }
        setTimelineEntry({
          client: activeClient,
          key: requestKey,
          resource: {
            status: "error",
            error: toLoadError(error, "Unable to load observed activity for this day."),
          },
        });
      }
    }

    void loadTimeline();
    return () => {
      controller.abort();
    };
  }, [activeClient, selectedDeviceId, selectedDate, timelineKey]);

  let timeline: AsyncResource<TimelineResponseV1> | null = null;
  if (timelineKey !== "") {
    timeline =
      timelineEntry.client === activeClient && timelineEntry.key === timelineKey
        ? timelineEntry.resource
        : { status: "loading" };
  }

  const setMode = useCallback((nextMode: ReviewMode) => {
    setModeState(nextMode);
  }, []);

  const setDeviceId = useCallback(
    (deviceId: string) => {
      setPreferredDeviceByMode((current) => ({ ...current, [mode]: deviceId }));
    },
    [mode],
  );

  const setDate = useCallback(
    (isoDate: string) => {
      if (!isValidIsoDate(isoDate)) {
        return;
      }
      setDateByMode((current) => ({ ...current, [mode]: isoDate }));
    },
    [mode],
  );

  const goToPreviousDay = useCallback(() => {
    if (selectedDate === null) {
      return;
    }
    const prev = addCalendarDays(selectedDate, -1);
    setDateByMode((current) => ({ ...current, [mode]: prev }));
  }, [mode, selectedDate]);

  const goToNextDay = useCallback(() => {
    if (selectedDate === null) {
      return;
    }
    const next = addCalendarDays(selectedDate, 1);
    setDateByMode((current) => ({ ...current, [mode]: next }));
  }, [mode, selectedDate]);

  const goToToday = useCallback(() => {
    if (todayDate === null) {
      return;
    }
    setDateByMode((current) => ({ ...current, [mode]: todayDate }));
  }, [mode, todayDate]);

  const retry = useCallback(() => {
    setAttempt((current) => current + 1);
  }, []);

  return {
    mode,
    setMode,
    health,
    devices,
    timeline,
    selectedDeviceId,
    selectedDate,
    todayDate,
    setDeviceId,
    setDate,
    goToPreviousDay,
    goToNextDay,
    goToToday,
    retry,
  };
}
