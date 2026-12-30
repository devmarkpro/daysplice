import denseWeekRaw from "../../../fixtures/synthetic/dense-week.v1.json";
import {
  CONTRACT_VERSION,
  parseDevicesResponseV1,
  parseEditedTimelineResponseV1,
  parseEditMutationResponseV1,
  parseHealthResponseV1,
  parseRevisionsResponseV1,
  parseSyntheticActivityDatasetV1,
  parseTimelineResponseV1,
  parseUiSessionResponseV1,
  type ActivityReadStateV1,
  type CorrectCapturedSpanRequestV1,
  type CreateManualEntryRequestV1,
  type DeviceActivityResponseV1,
  type DevicesResponseV1,
  type DiscoveredDeviceV1,
  type EditedTimelineResponseV1,
  type EditMutationResponseV1,
  type EditOperationV1,
  type HealthResponseV1,
  type HideCapturedSpanRequestV1,
  type MergeEntriesRequestV1,
  type RestoreCorrectionRequestV1,
  type RevisionsResponseV1,
  type RevisionSummaryV1,
  type SplitEntryRequestV1,
  type TimelineQueryV1,
  type TimelineResponseV1,
  type UiSessionResponseV1,
  type UpdateManualEntryRequestV1,
} from "../../contracts/index.ts";
import {
  checkMergeCompatibility,
  compareLexicographically,
  parseIsoInstantMs,
  planEntryConflictResolution,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  validateSplitEntry,
  type HiddenTimelineSpan,
  type ObservedIdleEventInput,
  type ObservedTimelineQuery,
  type ObservedWindowEventInput,
  type SavedTimelineEntry,
} from "../../domain/index.ts";
import { DayspliceApiError, type DayspliceClient } from "../api/index.ts";

const parsedDemoDataset = parseSyntheticActivityDatasetV1(denseWeekRaw);

export const DEMO_DEFAULT_DATE = parsedDemoDataset.dateRange.startDate;
export const DEMO_DATE_RANGE = parsedDemoDataset.dateRange;
export const DEMO_REPORTING_TIME_ZONE = parsedDemoDataset.reportingTimeZone;

export const DEMO_DEVICE_DISPLAY_NAMES: Readonly<Record<string, string>> = Object.fromEntries(
  parsedDemoDataset.devices.map((device) => [device.deviceId, device.displayName]),
);

const DEMO_NOW_ISO = "2026-03-09T18:00:00.000Z";

function buildDemoDiscoveredDevices(): DiscoveredDeviceV1[] {
  return [...parsedDemoDataset.devices]
    .sort((left, right) => compareLexicographically(left.deviceId, right.deviceId))
    .map((device) => ({
      deviceId: device.deviceId,
      hostname: device.hostname,
      windowBucketId: device.windowBucketId,
      afkBucketId: device.afkBucketId,
      watchers: {
        window: device.windowBucketId !== null ? "present" : "missing",
        afk: device.afkBucketId !== null ? "present" : "missing",
      },
    }));
}

function buildDemoEvidenceForDevice(device: DiscoveredDeviceV1): {
  readonly windowEvents: ObservedWindowEventInput[];
  readonly idleEvents: ObservedIdleEventInput[];
} {
  const windowEvents: ObservedWindowEventInput[] = [];
  if (device.windowBucketId !== null) {
    const rawWindows = parsedDemoDataset.windowEventsByBucket[device.windowBucketId] ?? [];
    for (const raw of rawWindows) {
      const startMs = Date.parse(raw.timestamp);
      const endMs = Math.round(startMs + raw.durationSeconds * 1000);
      if (endMs > startMs) {
        windowEvents.push({
          eventId: `${device.windowBucketId}:${String(raw.id)}`,
          bucketId: device.windowBucketId,
          deviceId: device.deviceId,
          app: raw.data.app,
          title: raw.data.title,
          start: new Date(startMs).toISOString(),
          end: new Date(endMs).toISOString(),
        });
      }
    }
  }

  const idleEvents: ObservedIdleEventInput[] = [];
  if (device.afkBucketId !== null) {
    const rawIdles = parsedDemoDataset.afkEventsByBucket[device.afkBucketId] ?? [];
    for (const raw of rawIdles) {
      const startMs = Date.parse(raw.timestamp);
      const endMs = Math.round(startMs + raw.durationSeconds * 1000);
      if (endMs > startMs) {
        idleEvents.push({
          eventId: `${device.afkBucketId}:${String(raw.id)}`,
          bucketId: device.afkBucketId,
          deviceId: device.deviceId,
          status: raw.data.status,
          start: new Date(startMs).toISOString(),
          end: new Date(endMs).toISOString(),
        });
      }
    }
  }

  return { windowEvents, idleEvents };
}

function toDomainQuery(query: TimelineQueryV1): ObservedTimelineQuery {
  if (query.kind === "local-day") {
    return {
      kind: "local-day",
      deviceId: query.deviceId,
      reportingTimeZone: parsedDemoDataset.reportingTimeZone,
      localDate: query.localDate,
    };
  }
  return {
    kind: "half-open-range",
    deviceId: query.deviceId,
    reportingTimeZone: parsedDemoDataset.reportingTimeZone,
    start: query.start,
    end: query.end,
  };
}

function toUtcIso(raw: string): string {
  return new Date(parseIsoInstantMs(raw)).toISOString();
}

interface DemoSnapshot {
  readonly entries: readonly SavedTimelineEntry[];
  readonly hiddenSpans: readonly HiddenTimelineSpan[];
}

/**
 * Pure local synthetic DayspliceClient powered by fixtures/synthetic/dense-week.v1.json
 * and the shared domain reconstruction engine. Never sends any network or ActivityWatch traffic.
 */
export function createDemoClient(): DayspliceClient {
  const discoveredDevices = buildDemoDiscoveredDevices();
  const deviceMap = new Map(discoveredDevices.map((device) => [device.deviceId, device]));
  const evidenceByDevice = new Map(
    discoveredDevices.map((device) => [device.deviceId, buildDemoEvidenceForDevice(device)]),
  );

  let nextIdCounter = 1;
  let revision = 0;
  let entries: SavedTimelineEntry[] = [];
  let hiddenSpans: HiddenTimelineSpan[] = [];
  const undoStack: DemoSnapshot[] = [];
  const revisionLog: RevisionSummaryV1[] = [];

  const nextId = (prefix: "demo-entry" | "demo-hidden"): string => {
    const id = `${prefix}-${String(nextIdCounter)}`;
    nextIdCounter += 1;
    return id;
  };

  function assertExpectedRevision(expectedRevision: number | undefined): void {
    if (expectedRevision !== undefined && expectedRevision !== revision) {
      throw new DayspliceApiError("Revision conflict in demo state.", 409, "revision-conflict");
    }
  }

  function recordDemoCommit(params: {
    readonly operation: EditOperationV1;
    readonly deviceId: string | null;
    readonly nextEntries: SavedTimelineEntry[];
    readonly nextHidden: HiddenTimelineSpan[];
    readonly entry: SavedTimelineEntry | null;
    readonly hiddenSpan: HiddenTimelineSpan | null;
    readonly affectedEntryIds: readonly string[];
    readonly affectedHiddenSpanIds: readonly string[];
    readonly pushUndo: boolean;
  }): EditMutationResponseV1 {
    if (params.pushUndo) {
      undoStack.push({ entries: [...entries], hiddenSpans: [...hiddenSpans] });
    }
    entries = params.nextEntries;
    hiddenSpans = params.nextHidden;
    revision += 1;
    revisionLog.unshift({
      revision,
      operation: params.operation,
      deviceId: params.deviceId,
      createdAt: DEMO_NOW_ISO,
      undoneByRevision: null,
    });

    return parseEditMutationResponseV1({
      contractVersion: CONTRACT_VERSION,
      revision,
      operation: params.operation,
      entry: params.entry,
      hiddenSpan: params.hiddenSpan,
      affectedEntryIds: [...params.affectedEntryIds],
      affectedHiddenSpanIds: [...params.affectedHiddenSpanIds],
      canUndo: undoStack.length > 0,
    });
  }

  function resolveDemoConflicts(
    deviceId: string,
    startIso: string,
    endIso: string,
    strategy: "reject" | "trim-existing" | "replace-existing",
    excludeEntryId?: string,
  ): {
    readonly nextEntries: SavedTimelineEntry[];
    readonly nextHidden: HiddenTimelineSpan[];
    readonly affectedEntryIds: string[];
    readonly unlinkedHiddenIds: string[];
  } {
    const plan = planEntryConflictResolution(
      entries,
      deviceId,
      startIso,
      endIso,
      strategy,
      excludeEntryId,
    );
    if (!plan.ok) {
      throw new DayspliceApiError(
        "The requested interval overlaps one or more saved entries on this device.",
        409,
        "entry-conflict",
        plan.conflicts,
      );
    }

    const deleteSet = new Set(plan.deleteIds);
    const updateMap = new Map(plan.updates.map((u) => [u.entryId, u]));
    const unlinkedHiddenIds = new Set<string>();
    const affectedEntryIds: string[] = [...plan.deleteIds, ...plan.updates.map((u) => u.entryId)];

    const nextEntries: SavedTimelineEntry[] = [];
    for (const existing of entries) {
      if (deleteSet.has(existing.id)) {
        if (existing.hiddenSpanId !== null) {
          unlinkedHiddenIds.add(existing.hiddenSpanId);
        }
        continue;
      }
      const trim = updateMap.get(existing.id);
      if (trim !== undefined) {
        nextEntries.push({
          ...existing,
          start: toUtcIso(trim.start),
          end: toUtcIso(trim.end),
          updatedAt: DEMO_NOW_ISO,
        });
      } else {
        nextEntries.push(existing);
      }
    }

    for (const split of plan.splits) {
      const splitId = nextId("demo-entry");
      affectedEntryIds.push(splitId);
      nextEntries.push({
        id: splitId,
        deviceId: split.fromEntry.deviceId,
        kind: "manual",
        label: split.fromEntry.label,
        note: split.fromEntry.note,
        start: toUtcIso(split.start),
        end: toUtcIso(split.end),
        hiddenSpanId: null,
        sourceAnchors: [],
        createdAt: DEMO_NOW_ISO,
        updatedAt: DEMO_NOW_ISO,
      });
    }

    const nextHidden = hiddenSpans.map((span) =>
      unlinkedHiddenIds.has(span.id) ? { ...span, linkedEntryId: null } : span,
    );

    return {
      nextEntries,
      nextHidden,
      affectedEntryIds,
      unlinkedHiddenIds: [...unlinkedHiddenIds],
    };
  }

  function buildDemoSession(): Promise<UiSessionResponseV1> {
    return Promise.resolve(
      parseUiSessionResponseV1({
        contractVersion: CONTRACT_VERSION,
        authenticated: true,
        csrfToken: "demo-synthetic-csrf-token-00000000",
        expiresAt: "2026-03-10T18:00:00.000Z",
      }),
    );
  }

  function computeDemoTimeline(query: TimelineQueryV1) {
    const device = deviceMap.get(query.deviceId);
    if (device === undefined) {
      throw new DayspliceApiError(
        "The requested demo device was not found.",
        404,
        "device-not-found",
      );
    }

    const evidence = evidenceByDevice.get(device.deviceId) ?? { windowEvents: [], idleEvents: [] };
    const reconstructed = reconstructObservedTimeline({
      query: toDomainQuery(query),
      windowEvents: evidence.windowEvents,
      idleEvents: evidence.idleEvents,
    });

    let state: ActivityReadStateV1 = "ok";
    if (device.watchers.window === "missing") {
      state = "missing-watcher";
    } else if (reconstructed.spans.length === 0) {
      state = "empty";
    }

    return {
      device,
      reconstructed,
      state,
      responseQuery:
        query.kind === "local-day"
          ? ({ kind: "local-day", localDate: query.localDate } as const)
          : ({ kind: "half-open-range" } as const),
    };
  }

  return {
    async getHealth(): Promise<HealthResponseV1> {
      return parseHealthResponseV1({
        contractVersion: CONTRACT_VERSION,
        service: "daysplice",
        status: "ok",
        appVersion: "demo",
        reportingTimeZone: parsedDemoDataset.reportingTimeZone,
        activityWatchMode: "not-contacted",
        checkedAt: DEMO_NOW_ISO,
      });
    },

    async getDevices(): Promise<DevicesResponseV1> {
      const hasWindow = discoveredDevices.some((device) => device.watchers.window === "present");
      return parseDevicesResponseV1({
        contractVersion: CONTRACT_VERSION,
        reportingTimeZone: parsedDemoDataset.reportingTimeZone,
        status: hasWindow ? "ready" : "missing-watchers",
        devices: discoveredDevices,
      });
    },

    async getDeviceActivity(): Promise<DeviceActivityResponseV1> {
      throw new DayspliceApiError(
        "Raw activity reads are not supported in synthetic demo mode; use getTimeline.",
        400,
        "invalid-request",
      );
    },

    async getTimeline(query: TimelineQueryV1): Promise<TimelineResponseV1> {
      const { device, reconstructed, state, responseQuery } = computeDemoTimeline(query);

      return parseTimelineResponseV1({
        contractVersion: CONTRACT_VERSION,
        basis: "observed",
        reportingTimeZone: parsedDemoDataset.reportingTimeZone,
        device,
        query: responseQuery,
        range: {
          start: reconstructed.rangeStart,
          end: reconstructed.rangeEnd,
          durationMs: reconstructed.rangeDurationMs,
        },
        state,
        truncated: false,
        incompleteRanges: [],
        spans: reconstructed.spans,
        totals: reconstructed.totals,
      });
    },

    getSession: buildDemoSession,
    establishSession: buildDemoSession,

    async getEditedTimeline(query: TimelineQueryV1): Promise<EditedTimelineResponseV1> {
      const { device, reconstructed, state, responseQuery } = computeDemoTimeline(query);
      const rangeStartMs = Date.parse(reconstructed.rangeStart);
      const rangeEndMs = Date.parse(reconstructed.rangeEnd);

      const deviceEntries = entries
        .filter(
          (entry) =>
            entry.deviceId === device.deviceId &&
            Date.parse(entry.start) < rangeEndMs &&
            Date.parse(entry.end) > rangeStartMs,
        )
        .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));

      const deviceHidden = hiddenSpans
        .filter(
          (span) =>
            span.deviceId === device.deviceId &&
            Date.parse(span.start) < rangeEndMs &&
            Date.parse(span.end) > rangeStartMs,
        )
        .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));

      const edited = reconstructEditedTimeline({
        deviceId: device.deviceId,
        observed: reconstructed,
        entries: deviceEntries,
        hiddenSpans: deviceHidden,
      });

      return parseEditedTimelineResponseV1({
        contractVersion: CONTRACT_VERSION,
        reportingTimeZone: parsedDemoDataset.reportingTimeZone,
        device,
        query: responseQuery,
        range: {
          start: reconstructed.rangeStart,
          end: reconstructed.rangeEnd,
          durationMs: reconstructed.rangeDurationMs,
        },
        state,
        truncated: false,
        incompleteRanges: [],
        revision,
        canUndo: undoStack.length > 0,
        observed: {
          basis: "observed",
          spans: reconstructed.spans,
          totals: reconstructed.totals,
        },
        edited: {
          basis: "edited",
          spans: edited.spans,
          totals: edited.totals,
          entries: deviceEntries,
          hiddenSpans: deviceHidden,
        },
      });
    },

    async getRevisions(): Promise<RevisionsResponseV1> {
      return parseRevisionsResponseV1({
        contractVersion: CONTRACT_VERSION,
        currentRevision: revision,
        canUndo: undoStack.length > 0,
        revisions: revisionLog.slice(0, 50),
      });
    },

    async createEntry(request: CreateManualEntryRequestV1): Promise<EditMutationResponseV1> {
      assertExpectedRevision(request.expectedRevision);
      const startIso = toUtcIso(request.start);
      const endIso = toUtcIso(request.end);
      const resolved = resolveDemoConflicts(
        request.deviceId,
        startIso,
        endIso,
        request.conflictResolution ?? "reject",
      );
      const created: SavedTimelineEntry = {
        id: nextId("demo-entry"),
        deviceId: request.deviceId,
        kind: "manual",
        label: request.label.trim(),
        note: request.note ?? "",
        start: startIso,
        end: endIso,
        hiddenSpanId: null,
        sourceAnchors: [],
        createdAt: DEMO_NOW_ISO,
        updatedAt: DEMO_NOW_ISO,
      };
      return recordDemoCommit({
        operation: "create-entry",
        deviceId: request.deviceId,
        nextEntries: [...resolved.nextEntries, created],
        nextHidden: resolved.nextHidden,
        entry: created,
        hiddenSpan: null,
        affectedEntryIds: [...resolved.affectedEntryIds, created.id],
        affectedHiddenSpanIds: resolved.unlinkedHiddenIds,
        pushUndo: true,
      });
    },

    async updateEntry(
      entryId: string,
      request: UpdateManualEntryRequestV1,
    ): Promise<EditMutationResponseV1> {
      assertExpectedRevision(request.expectedRevision);
      const existing = entries.find((item) => item.id === entryId);
      if (existing === undefined) {
        throw new DayspliceApiError("Saved entry was not found.", 404, "not-found");
      }
      const nextStart = request.start !== undefined ? toUtcIso(request.start) : existing.start;
      const nextEnd = request.end !== undefined ? toUtcIso(request.end) : existing.end;
      const resolved = resolveDemoConflicts(
        existing.deviceId,
        nextStart,
        nextEnd,
        request.conflictResolution ?? "reject",
        existing.id,
      );
      const updated: SavedTimelineEntry = {
        ...existing,
        label: request.label !== undefined ? request.label.trim() : existing.label,
        note: request.note !== undefined ? request.note : existing.note,
        start: nextStart,
        end: nextEnd,
        updatedAt: DEMO_NOW_ISO,
      };
      const nextEntries = resolved.nextEntries.map((item) =>
        item.id === existing.id ? updated : item,
      );
      return recordDemoCommit({
        operation: "update-entry",
        deviceId: existing.deviceId,
        nextEntries,
        nextHidden: resolved.nextHidden,
        entry: updated,
        hiddenSpan: null,
        affectedEntryIds: [...resolved.affectedEntryIds, updated.id],
        affectedHiddenSpanIds: resolved.unlinkedHiddenIds,
        pushUndo: true,
      });
    },

    async splitEntry(
      entryId: string,
      request: SplitEntryRequestV1,
    ): Promise<EditMutationResponseV1> {
      assertExpectedRevision(request.expectedRevision);
      const existing = entries.find((item) => item.id === entryId);
      if (existing === undefined) {
        throw new DayspliceApiError("Saved entry was not found.", 404, "not-found");
      }
      const validation = validateSplitEntry(existing, toUtcIso(request.splitAt));
      if (!validation.ok) {
        throw new DayspliceApiError(validation.message, 400, "invalid-request");
      }
      const firstPart: SavedTimelineEntry = {
        ...existing,
        end: validation.splitAtIso,
        updatedAt: DEMO_NOW_ISO,
      };
      const secondPart: SavedTimelineEntry = {
        id: nextId("demo-entry"),
        deviceId: existing.deviceId,
        kind: existing.kind,
        label: request.secondLabel !== undefined ? request.secondLabel.trim() : existing.label,
        note: request.secondNote !== undefined ? request.secondNote : existing.note,
        start: validation.splitAtIso,
        end: existing.end,
        hiddenSpanId: null,
        sourceAnchors: existing.sourceAnchors,
        createdAt: DEMO_NOW_ISO,
        updatedAt: DEMO_NOW_ISO,
      };
      const nextEntries = entries.flatMap((item) =>
        item.id === existing.id ? [firstPart, secondPart] : [item],
      );
      return recordDemoCommit({
        operation: "split-entry",
        deviceId: existing.deviceId,
        nextEntries,
        nextHidden: hiddenSpans,
        entry: secondPart,
        hiddenSpan: null,
        affectedEntryIds: [firstPart.id, secondPart.id],
        affectedHiddenSpanIds: [],
        pushUndo: true,
      });
    },

    async mergeEntries(request: MergeEntriesRequestV1): Promise<EditMutationResponseV1> {
      assertExpectedRevision(request.expectedRevision);
      const first = entries.find(
        (item) => item.id === request.firstEntryId && item.deviceId === request.deviceId,
      );
      const second = entries.find(
        (item) => item.id === request.secondEntryId && item.deviceId === request.deviceId,
      );
      if (first === undefined || second === undefined) {
        throw new DayspliceApiError("One or both entries were not found.", 404, "not-found");
      }
      const compatibility = checkMergeCompatibility(first, second, entries);
      if (!compatibility.ok) {
        throw new DayspliceApiError(compatibility.reasons.join(" "), 400, "invalid-request");
      }
      const merged: SavedTimelineEntry = {
        ...compatibility.earlier,
        label: compatibility.label,
        note: compatibility.note,
        start: compatibility.mergedStart,
        end: compatibility.mergedEnd,
        updatedAt: DEMO_NOW_ISO,
      };
      const nextEntries = entries
        .filter((item) => item.id !== compatibility.later.id)
        .map((item) => (item.id === compatibility.earlier.id ? merged : item));
      return recordDemoCommit({
        operation: "merge-entries",
        deviceId: request.deviceId,
        nextEntries,
        nextHidden: hiddenSpans,
        entry: merged,
        hiddenSpan: null,
        affectedEntryIds: [compatibility.earlier.id, compatibility.later.id],
        affectedHiddenSpanIds: [],
        pushUndo: true,
      });
    },

    async deleteEntry(entryId: string, request): Promise<EditMutationResponseV1> {
      assertExpectedRevision(request.expectedRevision);
      const existing = entries.find((item) => item.id === entryId);
      if (existing === undefined) {
        throw new DayspliceApiError("Saved entry was not found.", 404, "not-found");
      }
      const nextEntries = entries.filter((item) => item.id !== existing.id);
      const nextHidden =
        existing.hiddenSpanId !== null
          ? hiddenSpans.map((span) =>
              span.id === existing.hiddenSpanId ? { ...span, linkedEntryId: null } : span,
            )
          : hiddenSpans;
      return recordDemoCommit({
        operation: "delete-entry",
        deviceId: existing.deviceId,
        nextEntries,
        nextHidden,
        entry: null,
        hiddenSpan: null,
        affectedEntryIds: [existing.id],
        affectedHiddenSpanIds: existing.hiddenSpanId !== null ? [existing.hiddenSpanId] : [],
        pushUndo: true,
      });
    },

    async hideSpan(request: HideCapturedSpanRequestV1): Promise<EditMutationResponseV1> {
      assertExpectedRevision(request.expectedRevision);
      const created: HiddenTimelineSpan = {
        id: nextId("demo-hidden"),
        deviceId: request.deviceId,
        start: toUtcIso(request.start),
        end: toUtcIso(request.end),
        reason: "deleted",
        linkedEntryId: null,
        sourceAnchors: (request.sourceAnchors ?? []).map((a) => ({
          bucketId: a.bucketId,
          eventId: a.eventId,
          originalStart: toUtcIso(a.originalStart),
          originalEnd: toUtcIso(a.originalEnd),
        })),
        createdAt: DEMO_NOW_ISO,
      };
      return recordDemoCommit({
        operation: "hide-span",
        deviceId: request.deviceId,
        nextEntries: entries,
        nextHidden: [...hiddenSpans, created],
        entry: null,
        hiddenSpan: created,
        affectedEntryIds: [],
        affectedHiddenSpanIds: [created.id],
        pushUndo: true,
      });
    },

    async correctCapturedSpan(
      request: CorrectCapturedSpanRequestV1,
    ): Promise<EditMutationResponseV1> {
      assertExpectedRevision(request.expectedRevision);
      const startIso = toUtcIso(request.start);
      const endIso = toUtcIso(request.end);
      const resolved = resolveDemoConflicts(
        request.deviceId,
        startIso,
        endIso,
        request.conflictResolution ?? "reject",
      );
      const entryId = nextId("demo-entry");
      const hiddenId = nextId("demo-hidden");
      const anchors = (request.sourceAnchors ?? []).map((a) => ({
        bucketId: a.bucketId,
        eventId: a.eventId,
        originalStart: toUtcIso(a.originalStart),
        originalEnd: toUtcIso(a.originalEnd),
      }));
      const hiddenSpan: HiddenTimelineSpan = {
        id: hiddenId,
        deviceId: request.deviceId,
        start: toUtcIso(request.anchorStart),
        end: toUtcIso(request.anchorEnd),
        reason: request.reason,
        linkedEntryId: entryId,
        sourceAnchors: anchors,
        createdAt: DEMO_NOW_ISO,
      };
      const entry: SavedTimelineEntry = {
        id: entryId,
        deviceId: request.deviceId,
        kind: "correction",
        label: request.label.trim(),
        note: request.note ?? "",
        start: startIso,
        end: endIso,
        hiddenSpanId: hiddenId,
        sourceAnchors: anchors,
        createdAt: DEMO_NOW_ISO,
        updatedAt: DEMO_NOW_ISO,
      };
      return recordDemoCommit({
        operation: "correct-span",
        deviceId: request.deviceId,
        nextEntries: [...resolved.nextEntries, entry],
        nextHidden: [...resolved.nextHidden, hiddenSpan],
        entry,
        hiddenSpan,
        affectedEntryIds: [...resolved.affectedEntryIds, entry.id],
        affectedHiddenSpanIds: [...resolved.unlinkedHiddenIds, hiddenSpan.id],
        pushUndo: true,
      });
    },

    async restoreSpan(request: RestoreCorrectionRequestV1): Promise<EditMutationResponseV1> {
      assertExpectedRevision(request.expectedRevision);
      if (request.hiddenSpanId === undefined && request.entryId === undefined) {
        throw new DayspliceApiError(
          "Either hiddenSpanId or entryId is required to restore a correction.",
          400,
          "invalid-request",
        );
      }

      let hidden: HiddenTimelineSpan | undefined;
      if (request.hiddenSpanId !== undefined) {
        hidden = hiddenSpans.find(
          (item) => item.id === request.hiddenSpanId && item.deviceId === request.deviceId,
        );
        if (hidden === undefined) {
          throw new DayspliceApiError("Hidden span was not found for this device.", 404, "not-found");
        }
      }

      let entry: SavedTimelineEntry | undefined;
      if (request.entryId !== undefined) {
        entry = entries.find(
          (item) => item.id === request.entryId && item.deviceId === request.deviceId,
        );
        if (entry === undefined) {
          throw new DayspliceApiError("Saved entry was not found for this device.", 404, "not-found");
        }
      }

      if (hidden !== undefined && entry !== undefined) {
        if (hidden.linkedEntryId !== entry.id || entry.hiddenSpanId !== hidden.id) {
          throw new DayspliceApiError(
            "The supplied hiddenSpanId and entryId do not belong to the same linked correction.",
            400,
            "invalid-request",
          );
        }
      } else if (entry !== undefined) {
        if (entry.kind !== "correction" || entry.hiddenSpanId === null) {
          throw new DayspliceApiError(
            "Only linked captured-span corrections can be restored; delete plain manual entries directly.",
            400,
            "invalid-request",
          );
        }
        hidden = hiddenSpans.find(
          (item) => item.id === entry?.hiddenSpanId && item.deviceId === request.deviceId,
        );
      } else if (hidden !== undefined && hidden.linkedEntryId !== null) {
        entry = entries.find(
          (item) => item.id === hidden?.linkedEntryId && item.deviceId === request.deviceId,
        );
      }

      const nextEntries =
        entry !== undefined ? entries.filter((item) => item.id !== entry.id) : entries;
      const nextHidden =
        hidden !== undefined ? hiddenSpans.filter((item) => item.id !== hidden.id) : hiddenSpans;
      return recordDemoCommit({
        operation: "restore-span",
        deviceId: request.deviceId,
        nextEntries,
        nextHidden,
        entry: null,
        hiddenSpan: null,
        affectedEntryIds: entry !== undefined ? [entry.id] : [],
        affectedHiddenSpanIds: hidden !== undefined ? [hidden.id] : [],
        pushUndo: true,
      });
    },

    async undoLatest(request): Promise<EditMutationResponseV1> {
      assertExpectedRevision(request.expectedRevision);
      const previous = undoStack.pop();
      if (previous === undefined) {
        throw new DayspliceApiError("There are no edits available to undo.", 409, "revision-conflict");
      }
      return recordDemoCommit({
        operation: "undo",
        deviceId: null,
        nextEntries: [...previous.entries],
        nextHidden: [...previous.hiddenSpans],
        entry: null,
        hiddenSpan: null,
        affectedEntryIds: [],
        affectedHiddenSpanIds: [],
        pushUndo: false,
      });
    },
  };
}
