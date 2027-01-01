import denseWeekRaw from "../../../fixtures/synthetic/dense-week.v1.json";
import {
  CONTRACT_VERSION,
  parseDevicesResponseV1,
  parseEditedTimelineResponseV1,
  parseEditMutationResponseV1,
  parseHealthResponseV1,
  parseOrganizationResponseV1,
  parseReportSummaryResponseV1,
  parseRollupSummaryResponseV1,
  rollupSummaryHttpQueryV1Schema,
  parseRevisionsResponseV1,
  parseRulesPreviewResponseV1,
  parseRulesResponseV1,
  parseSyntheticActivityDatasetV1,
  parseTimelineResponseV1,
  parseUiAgentProposalsResponseV1,
  parseUiSessionResponseV1,
  type ActivityReadStateV1,
  type BatchAssignRequestV1,
  type CorrectCapturedSpanRequestV1,
  type CreateCategoryRequestV1,
  type CreateManualEntryRequestV1,
  type CreateProjectRequestV1,
  type DeviceActivityResponseV1,
  type DevicesResponseV1,
  type DiscoveredDeviceV1,
  type EditedTimelineResponseV1,
  type EditMutationResponseV1,
  type EditOperationV1,
  type HealthResponseV1,
  type HideCapturedSpanRequestV1,
  type MergeEntriesRequestV1,
  type OrganizationResponseV1,
  type PreviewRulesRequestV1,
  type ReplaceRulesRequestV1,
  type ReportSummaryResponseV1,
  type RollupResponseQueryV1,
  type RollupSummaryResponseV1,
  type RestoreCorrectionRequestV1,
  type RevisionsResponseV1,
  type RevisionSummaryV1,
  type RulesPreviewResponseV1,
  type RulesResponseV1,
  type SetSpanFieldOverrideRequestV1,
  type SplitEntryRequestV1,
  type TimelineQueryV1,
  type TimelineResponseV1,
  type UiSessionResponseV1,
  type UpdateCategoryRequestV1,
  type UpdateManualEntryRequestV1,
  type UpdateProjectRequestV1,
} from "../../contracts/index.ts";
import {
  assembleLongRangeRollup,
  checkMergeCompatibility,
  compareLexicographically,
  computeActivityReport,
  createDefaultGlobalCategories,
  extractDailyRollupFactsFromChunk,
  formatLocalDateInTimeZone,
  getLocalCustomRange,
  getLocalMonthRange,
  getLocalQuarterRange,
  getLocalYearRange,
  MAX_REPORT_RANGE_DAYS,
  MAX_REPORT_RANGE_MS,
  materializeAssignmentRules,
  parseIsoInstantMs,
  planEntryConflictResolution,
  planSpanFieldOverrideMutation,
  previewAssignmentRuleset,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  resolveObservedTimelineRange,
  resolveUniformOverrideFieldForRange,
  sortAssignmentRules,
  sortCatalogItems,
  validateAssignmentRuleset,
  validateSplitEntry,
  type AssignmentRule,
  type Category,
  type DailyRollupFacts,
  type HiddenTimelineSpan,
  type ObservedIdleEventInput,
  type ObservedTimelineQuery,
  type ObservedWindowEventInput,
  type Project,
  type ResolvedLongRangeBounds,
  type SavedTimelineEntry,
  type SpanFieldOverride,
} from "../../domain/index.ts";
import {
  DayspliceApiError,
  type DayspliceClient,
  type ReportSummaryQuery,
  type RollupSummaryQuery,
} from "../api/index.ts";
import {
  enumerateDatesInRange,
  generateDemoSyntheticYearEventsForDates,
} from "./demoSyntheticYear.ts";

const parsedDemoDataset = parseSyntheticActivityDatasetV1(denseWeekRaw);

export const DEMO_DEFAULT_DATE = parsedDemoDataset.dateRange.startDate;
export const DEMO_DATE_RANGE = parsedDemoDataset.dateRange;
export const DEMO_REPORTING_TIME_ZONE = parsedDemoDataset.reportingTimeZone;

export const DEMO_DEVICE_DISPLAY_NAMES: Readonly<Record<string, string>> = Object.fromEntries(
  parsedDemoDataset.devices.map((device) => [device.deviceId, device.displayName]),
);

const DEMO_NOW_BASE_MS = Date.parse("2026-03-09T18:00:00.000Z");
const DEMO_NOW_ISO = new Date(DEMO_NOW_BASE_MS).toISOString();

function buildDemoDiscoveredDevices(): DiscoveredDeviceV1[] {
  return [...parsedDemoDataset.devices]
    .sort((left, right) => compareLexicographically(left.deviceId, right.deviceId))
    .map((device) => ({
      deviceId: device.deviceId,
      hostname: device.hostname,
      windowBucketId: device.windowBucketId,
      afkBucketId: device.afkBucketId,
      webBucketIds: [],
      watchers: {
        window: device.windowBucketId !== null ? "present" : "missing",
        afk: device.afkBucketId !== null ? "present" : "missing",
        web: "missing",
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
  readonly projects: readonly Project[];
  readonly categories: readonly Category[];
  readonly fieldOverrides: readonly SpanFieldOverride[];
  readonly rules: readonly AssignmentRule[];
}

/**
 * Pure local synthetic DayspliceClient powered by fixtures/synthetic/dense-week.v1.json
 * and the shared domain reconstruction engine. Never sends any network or ActivityWatch traffic.
 */
export function createDemoClient({ sampleRules = false } = {}): DayspliceClient {
  const discoveredDevices = buildDemoDiscoveredDevices();
  const deviceMap = new Map(discoveredDevices.map((device) => [device.deviceId, device]));
  const evidenceByDevice = new Map(
    discoveredDevices.map((device) => [device.deviceId, buildDemoEvidenceForDevice(device)]),
  );

  let nextIdCounter = 1;
  let revision = 0;
  let entries: SavedTimelineEntry[] = [];
  let hiddenSpans: HiddenTimelineSpan[] = [];
  let projects: Project[] = [
    {
      id: "proj-atlas",
      name: "Atlas",
      color: "teal",
      archivedAt: null,
      createdAt: DEMO_NOW_ISO,
      updatedAt: DEMO_NOW_ISO,
    },
    {
      id: "proj-orbit",
      name: "Orbit",
      color: "indigo",
      archivedAt: null,
      createdAt: DEMO_NOW_ISO,
      updatedAt: DEMO_NOW_ISO,
    },
  ];
  let categories: Category[] = createDefaultGlobalCategories(DEMO_NOW_ISO);
  let fieldOverrides: SpanFieldOverride[] = [];
  const sampleAssignments = [
    ["Code Studio", "cat-development", "proj-atlas"],
    ["Terminal", "cat-development", "proj-atlas"],
    ["Docs Reader", "cat-research", "proj-orbit"],
    ["Notebook", "cat-study", "proj-orbit"],
    ["Video Call", "cat-meeting", null],
    ["Calendar", "cat-meeting", null],
  ] as const;
  let rules: AssignmentRule[] = sampleRules ? materializeAssignmentRules(
    sampleAssignments.map(([app, categoryId, projectId], priority) => ({
      id: `demo-rule-${priority}`, name: `Sample: ${app}`, enabled: true, priority, matchMode: "all",
      conditions: [{ field: "app", operator: "equals", value: app }], categoryId, projectId,
    })), [], DEMO_NOW_ISO,
  ) : [];
  const undoStack: DemoSnapshot[] = [];
  const revisionLog: RevisionSummaryV1[] = [];
  const demoDailyFactsCache = new Map<string, DailyRollupFacts>();

  function getEvidenceForLocalDates(
    device: DiscoveredDeviceV1,
    dates: readonly string[],
  ): {
    readonly windowEvents: readonly ObservedWindowEventInput[];
    readonly idleEvents: readonly ObservedIdleEventInput[];
  } {
    const base = evidenceByDevice.get(device.deviceId) ?? { windowEvents: [], idleEvents: [] };
    const generated = generateDemoSyntheticYearEventsForDates(
      device,
      dates,
      parsedDemoDataset.reportingTimeZone,
    );
    if (generated.windowEvents.length === 0 && generated.idleEvents.length === 0) {
      return base;
    }
    return {
      windowEvents: [...base.windowEvents, ...generated.windowEvents],
      idleEvents: [...base.idleEvents, ...generated.idleEvents],
    };
  }

  function getOrComputeDemoDailyFacts(
    device: DiscoveredDeviceV1,
    localDate: string,
  ): DailyRollupFacts {
    const cacheKey = `${device.deviceId}\0${localDate}\0${String(revision)}`;
    const cached = demoDailyFactsCache.get(cacheKey);
    if (cached !== undefined) {
      return cached;
    }
    const evidence = getEvidenceForLocalDates(device, [localDate]);
    const observed = reconstructObservedTimeline({
      query: {
        kind: "local-day",
        deviceId: device.deviceId,
        reportingTimeZone: parsedDemoDataset.reportingTimeZone,
        localDate,
      },
      windowEvents: evidence.windowEvents,
      idleEvents: evidence.idleEvents,
      ...(rules.length > 0 ? { rules } : {}),
    });
    const deviceEntries = entries.filter((item) => item.deviceId === device.deviceId);
    const deviceHidden = hiddenSpans.filter((item) => item.deviceId === device.deviceId);
    const deviceOverrides = fieldOverrides.filter((item) => item.deviceId === device.deviceId);
    const edited = reconstructEditedTimeline({
      deviceId: device.deviceId,
      observed,
      entries: deviceEntries,
      hiddenSpans: deviceHidden,
      fieldOverrides: deviceOverrides,
    });
    const watcherState: ActivityReadStateV1 =
      device.watchers.window === "missing"
        ? "missing-watcher"
        : observed.spans.length === 0
          ? "empty"
          : "ok";
    const [dayFacts] = extractDailyRollupFactsFromChunk({
      dates: [localDate],
      reportingTimeZone: parsedDemoDataset.reportingTimeZone,
      watcherState,
      observed,
      edited,
      incompleteRanges: [],
    });
    if (dayFacts === undefined) {
      throw new Error(`Failed to compute demo rollup facts for ${localDate}.`);
    }
    if (demoDailyFactsCache.size >= 1_200) {
      demoDailyFactsCache.clear();
    }
    demoDailyFactsCache.set(cacheKey, dayFacts);
    return dayFacts;
  }

  const nextId = (
    prefix: "demo-entry" | "demo-hidden" | "demo-proj" | "demo-cat" | "demo-ovr",
  ): string => {
    const id = `${prefix}-${String(nextIdCounter)}`;
    nextIdCounter += 1;
    return id;
  };

  const nextDemoNowIso = (): string => new Date(DEMO_NOW_BASE_MS + (revision + 1) * 1000).toISOString();

  function assertValidDemoProjectId(projectId: string | null | undefined): string | null {
    if (projectId === undefined || projectId === null) {
      return null;
    }
    if (!projects.some((item) => item.id === projectId)) {
      throw new DayspliceApiError(`Project "${projectId}" does not exist.`, 400, "invalid-request");
    }
    return projectId;
  }

  function assertValidDemoCategoryId(categoryId: string | null | undefined): string | null {
    if (categoryId === undefined || categoryId === null) {
      return null;
    }
    if (!categories.some((item) => item.id === categoryId)) {
      throw new DayspliceApiError(
        `Category "${categoryId}" does not exist.`,
        400,
        "invalid-request",
      );
    }
    return categoryId;
  }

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
    readonly nextProjects?: Project[];
    readonly nextCategories?: Category[];
    readonly nextFieldOverrides?: SpanFieldOverride[];
    readonly nextRules?: AssignmentRule[];
    readonly entry: SavedTimelineEntry | null;
    readonly hiddenSpan: HiddenTimelineSpan | null;
    readonly project?: Project | null;
    readonly category?: Category | null;
    readonly fieldOverride?: SpanFieldOverride | null;
    readonly affectedEntryIds: readonly string[];
    readonly affectedHiddenSpanIds: readonly string[];
    readonly pushUndo: boolean;
  }): EditMutationResponseV1 {
    if (params.pushUndo) {
      undoStack.push({
        entries: [...entries],
        hiddenSpans: [...hiddenSpans],
        projects: [...projects],
        categories: [...categories],
        fieldOverrides: [...fieldOverrides],
        rules: [...rules],
      });
    }
    entries = params.nextEntries;
    hiddenSpans = params.nextHidden;
    if (params.nextProjects !== undefined) {
      projects = params.nextProjects;
    }
    if (params.nextCategories !== undefined) {
      categories = params.nextCategories;
    }
    if (params.nextFieldOverrides !== undefined) {
      fieldOverrides = params.nextFieldOverrides;
    }
    if (params.nextRules !== undefined) {
      rules = params.nextRules;
    }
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
      ...(params.project !== undefined ? { project: params.project } : {}),
      ...(params.category !== undefined ? { category: params.category } : {}),
      ...(params.fieldOverride !== undefined ? { fieldOverride: params.fieldOverride } : {}),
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
        projectId: split.fromEntry.projectId ?? null,
        categoryId: split.fromEntry.categoryId ?? null,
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

    const domainQuery = toDomainQuery(query);
    const resolvedRange = resolveObservedTimelineRange(domainQuery);
    const startDate = formatLocalDateInTimeZone(
      resolvedRange.rangeStartMs,
      parsedDemoDataset.reportingTimeZone,
    );
    const endDate = formatLocalDateInTimeZone(
      Math.max(resolvedRange.rangeStartMs, resolvedRange.rangeEndMs - 1),
      parsedDemoDataset.reportingTimeZone,
    );
    const evidence = getEvidenceForLocalDates(device, enumerateDatesInRange(startDate, endDate));
    const reconstructed = reconstructObservedTimeline({
      query: domainQuery,
      windowEvents: evidence.windowEvents,
      idleEvents: evidence.idleEvents,
      ...(rules.length > 0 ? { rules } : {}),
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

      const deviceOverrides = fieldOverrides
        .filter(
          (override) =>
            override.deviceId === device.deviceId &&
            Date.parse(override.start) < rangeEndMs &&
            Date.parse(override.end) > rangeStartMs,
        )
        .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));

      const edited = reconstructEditedTimeline({
        deviceId: device.deviceId,
        observed: reconstructed,
        entries: deviceEntries,
        hiddenSpans: deviceHidden,
        fieldOverrides: deviceOverrides,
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
        projects: sortCatalogItems(projects),
        categories: sortCatalogItems(categories),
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
          fieldOverrides: deviceOverrides,
        },
      });
    },

    async getReportSummary(query: ReportSummaryQuery): Promise<ReportSummaryResponseV1> {
      const domainQuery = toDomainQuery(query.timelineQuery);
      let resolvedRange;
      try {
        resolvedRange = resolveObservedTimelineRange(domainQuery);
      } catch {
        throw new DayspliceApiError(
          "Invalid report date or range parameters.",
          400,
          "invalid-request",
        );
      }
      if (resolvedRange.rangeDurationMs > MAX_REPORT_RANGE_MS) {
        throw new DayspliceApiError(
          `Report range cannot exceed ${String(MAX_REPORT_RANGE_DAYS)} days (336 hours).`,
          400,
          "invalid-request",
        );
      }
      const { device, reconstructed, state, responseQuery } = computeDemoTimeline(
        query.timelineQuery,
      );
      const deviceEntries = entries.filter((item) => item.deviceId === device.deviceId);
      const deviceHidden = hiddenSpans.filter((item) => item.deviceId === device.deviceId);
      const deviceOverrides = fieldOverrides.filter((item) => item.deviceId === device.deviceId);
      const edited = reconstructEditedTimeline({
        deviceId: device.deviceId,
        observed: reconstructed,
        entries: deviceEntries,
        hiddenSpans: deviceHidden,
        fieldOverrides: deviceOverrides,
      });

      const sortedProjects = sortCatalogItems(projects);
      const sortedCategories = sortCatalogItems(categories);

      const report = computeActivityReport({
        basis: query.basis ?? "edited",
        reportingTimeZone: parsedDemoDataset.reportingTimeZone,
        rangeStart: reconstructed.rangeStart,
        rangeEnd: reconstructed.rangeEnd,
        rangeDurationMs: reconstructed.rangeDurationMs,
        observed: reconstructed,
        edited,
        projects: sortedProjects,
        categories: sortedCategories,
        filter: {
          projectId: query.projectId ?? null,
          categoryId: query.categoryId ?? null,
        },
      });

      return parseReportSummaryResponseV1({
        contractVersion: CONTRACT_VERSION,
        basis: report.basis,
        reportingTimeZone: report.reportingTimeZone,
        device,
        query: responseQuery,
        range: report.range,
        state,
        truncated: false,
        incompleteRanges: [],
        revision,
        projects: sortedProjects,
        categories: sortedCategories,
        filter: report.filter,
        totals: report.totals,
        byCategory: report.byCategory,
        byProject: report.byProject,
        byAttribution: report.byAttribution,
        byDay: report.byDay,
        intervals: report.intervals,
        coverageSpans: report.coverageSpans,
      });
    },

    async getRollupSummary(query: RollupSummaryQuery): Promise<RollupSummaryResponseV1> {
      const device = deviceMap.get(query.deviceId);
      if (device === undefined) {
        throw new DayspliceApiError(
          "The requested demo device was not found.",
          404,
          "device-not-found",
        );
      }

      const parsedQuery = rollupSummaryHttpQueryV1Schema.safeParse({
        ...query,
        ...(query.projectId === null || query.projectId === undefined
          ? { projectId: undefined }
          : { projectId: query.projectId }),
        ...(query.categoryId === null || query.categoryId === undefined
          ? { categoryId: undefined }
          : { categoryId: query.categoryId }),
      });
      if (!parsedQuery.success) {
        throw new DayspliceApiError(
          "Invalid rollup horizon, date range, basis, or filter parameters.",
          400,
          "invalid-request",
        );
      }

      let bounds: ResolvedLongRangeBounds;
      let responseQuery: RollupResponseQueryV1;
      try {
        if (query.horizon === "month") {
          bounds = getLocalMonthRange(query.month, parsedDemoDataset.reportingTimeZone);
          responseQuery = { horizon: "month", month: query.month };
        } else if (query.horizon === "quarter") {
          bounds = getLocalQuarterRange(query.quarter, parsedDemoDataset.reportingTimeZone);
          responseQuery = { horizon: "quarter", quarter: query.quarter };
        } else if (query.horizon === "year") {
          bounds = getLocalYearRange(query.year, parsedDemoDataset.reportingTimeZone);
          responseQuery = { horizon: "year", year: query.year };
        } else {
          bounds = getLocalCustomRange(
            query.startDate,
            query.endDate,
            parsedDemoDataset.reportingTimeZone,
          );
          responseQuery = {
            horizon: "custom",
            startDate: query.startDate,
            endDate: query.endDate,
          };
        }
      } catch (error: unknown) {
        throw new DayspliceApiError(
          error instanceof Error ? error.message : "Invalid rollup horizon bounds.",
          400,
          "invalid-request",
        );
      }

      const dailyFacts = bounds.dates.map((localDate) =>
        getOrComputeDemoDailyFacts(device, localDate),
      );
      const sortedProjects = sortCatalogItems(projects);
      const sortedCategories = sortCatalogItems(categories);

      const rollup = assembleLongRangeRollup({
        basis: query.basis ?? "edited",
        reportingTimeZone: parsedDemoDataset.reportingTimeZone,
        bounds,
        dailyFacts,
        deviceWindowWatcher: device.watchers.window,
        projects: sortedProjects,
        categories: sortedCategories,
        filter: {
          projectId: query.projectId ?? null,
          categoryId: query.categoryId ?? null,
        },
      });

      return parseRollupSummaryResponseV1({
        contractVersion: CONTRACT_VERSION,
        basis: rollup.basis,
        reportingTimeZone: rollup.reportingTimeZone,
        device,
        query: responseQuery,
        range: rollup.range,
        recommendedGranularity: rollup.recommendedGranularity,
        state: rollup.state,
        truncated: rollup.truncated,
        incompleteRanges: rollup.incompleteRanges,
        coverage: rollup.coverage,
        revision,
        projects: sortedProjects,
        categories: sortedCategories,
        filter: rollup.filter,
        totals: rollup.totals,
        byCategory: rollup.byCategory,
        byProject: rollup.byProject,
        byAttribution: rollup.byAttribution,
        otherAttribution: rollup.otherAttribution,
        byDay: rollup.byDay,
        byWeek: rollup.byWeek,
        byMonth: rollup.byMonth,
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

    async getOrganization(): Promise<OrganizationResponseV1> {
      return parseOrganizationResponseV1({
        contractVersion: CONTRACT_VERSION,
        revision,
        canUndo: undoStack.length > 0,
        projects: sortCatalogItems(projects),
        categories: sortCatalogItems(categories),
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
        projectId: request.projectId ?? null,
        categoryId: request.categoryId ?? null,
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
        projectId: request.projectId !== undefined ? request.projectId : (existing.projectId ?? null),
        categoryId:
          request.categoryId !== undefined ? request.categoryId : (existing.categoryId ?? null),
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
        projectId: existing.projectId ?? null,
        categoryId: existing.categoryId ?? null,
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
      const anchorStartIso = toUtcIso(request.anchorStart);
      const anchorEndIso = toUtcIso(request.anchorEnd);
      const resolvedProjectId =
        request.projectId !== undefined
          ? assertValidDemoProjectId(request.projectId)
          : resolveUniformOverrideFieldForRange(
              fieldOverrides,
              request.deviceId,
              anchorStartIso,
              anchorEndIso,
              "project",
            );
      const resolvedCategoryId =
        request.categoryId !== undefined
          ? assertValidDemoCategoryId(request.categoryId)
          : resolveUniformOverrideFieldForRange(
              fieldOverrides,
              request.deviceId,
              anchorStartIso,
              anchorEndIso,
              "category",
            );
      const nowIso = nextDemoNowIso();
      const hiddenSpan: HiddenTimelineSpan = {
        id: hiddenId,
        deviceId: request.deviceId,
        start: anchorStartIso,
        end: anchorEndIso,
        reason: request.reason,
        linkedEntryId: entryId,
        sourceAnchors: anchors,
        createdAt: nowIso,
      };
      const entry: SavedTimelineEntry = {
        id: entryId,
        deviceId: request.deviceId,
        kind: "correction",
        label: request.label.trim(),
        note: request.note ?? "",
        start: startIso,
        end: endIso,
        projectId: resolvedProjectId,
        categoryId: resolvedCategoryId,
        hiddenSpanId: hiddenId,
        sourceAnchors: anchors,
        createdAt: nowIso,
        updatedAt: nowIso,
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

    async createProject(request: CreateProjectRequestV1): Promise<EditMutationResponseV1> {
      assertExpectedRevision(request.expectedRevision);
      const name = request.name.trim();
      if (projects.some((item) => item.name.toLowerCase() === name.toLowerCase())) {
        throw new DayspliceApiError(`A project named "${name}" already exists.`, 400, "invalid-request");
      }
      const created: Project = {
        id: nextId("demo-proj"),
        name,
        color: request.color,
        archivedAt: null,
        createdAt: DEMO_NOW_ISO,
        updatedAt: DEMO_NOW_ISO,
      };
      return recordDemoCommit({
        operation: "create-project",
        deviceId: null,
        nextEntries: entries,
        nextHidden: hiddenSpans,
        nextProjects: [...projects, created],
        entry: null,
        hiddenSpan: null,
        project: created,
        affectedEntryIds: [],
        affectedHiddenSpanIds: [],
        pushUndo: true,
      });
    },

    async updateProject(
      projectId: string,
      request: UpdateProjectRequestV1,
    ): Promise<EditMutationResponseV1> {
      assertExpectedRevision(request.expectedRevision);
      const existing = projects.find((item) => item.id === projectId);
      if (existing === undefined) {
        throw new DayspliceApiError("Project was not found.", 404, "not-found");
      }
      const nextName = request.name !== undefined ? request.name.trim() : existing.name;
      if (
        projects.some(
          (item) => item.id !== existing.id && item.name.toLowerCase() === nextName.toLowerCase(),
        )
      ) {
        throw new DayspliceApiError(
          `A project named "${nextName}" already exists.`,
          400,
          "invalid-request",
        );
      }
      const updated: Project = {
        ...existing,
        name: nextName,
        color: request.color ?? existing.color,
        archivedAt:
          request.archived === true
            ? (existing.archivedAt ?? DEMO_NOW_ISO)
            : request.archived === false
              ? null
              : existing.archivedAt,
        updatedAt: DEMO_NOW_ISO,
      };
      return recordDemoCommit({
        operation: "update-project",
        deviceId: null,
        nextEntries: entries,
        nextHidden: hiddenSpans,
        nextProjects: projects.map((item) => (item.id === existing.id ? updated : item)),
        entry: null,
        hiddenSpan: null,
        project: updated,
        affectedEntryIds: [],
        affectedHiddenSpanIds: [],
        pushUndo: true,
      });
    },

    async createCategory(request: CreateCategoryRequestV1): Promise<EditMutationResponseV1> {
      assertExpectedRevision(request.expectedRevision);
      const name = request.name.trim();
      if (categories.some((item) => item.name.toLowerCase() === name.toLowerCase())) {
        throw new DayspliceApiError(
          `A category named "${name}" already exists.`,
          400,
          "invalid-request",
        );
      }
      const created: Category = {
        id: nextId("demo-cat"),
        name,
        color: request.color,
        scope: "global",
        projectId: null,
        archivedAt: null,
        createdAt: DEMO_NOW_ISO,
        updatedAt: DEMO_NOW_ISO,
      };
      return recordDemoCommit({
        operation: "create-category",
        deviceId: null,
        nextEntries: entries,
        nextHidden: hiddenSpans,
        nextCategories: [...categories, created],
        entry: null,
        hiddenSpan: null,
        category: created,
        affectedEntryIds: [],
        affectedHiddenSpanIds: [],
        pushUndo: true,
      });
    },

    async updateCategory(
      categoryId: string,
      request: UpdateCategoryRequestV1,
    ): Promise<EditMutationResponseV1> {
      assertExpectedRevision(request.expectedRevision);
      const existing = categories.find((item) => item.id === categoryId);
      if (existing === undefined) {
        throw new DayspliceApiError("Category was not found.", 404, "not-found");
      }
      const nextName = request.name !== undefined ? request.name.trim() : existing.name;
      if (
        categories.some(
          (item) => item.id !== existing.id && item.name.toLowerCase() === nextName.toLowerCase(),
        )
      ) {
        throw new DayspliceApiError(
          `A category named "${nextName}" already exists.`,
          400,
          "invalid-request",
        );
      }
      const updated: Category = {
        ...existing,
        name: nextName,
        color: request.color ?? existing.color,
        archivedAt:
          request.archived === true
            ? (existing.archivedAt ?? DEMO_NOW_ISO)
            : request.archived === false
              ? null
              : existing.archivedAt,
        updatedAt: DEMO_NOW_ISO,
      };
      return recordDemoCommit({
        operation: "update-category",
        deviceId: null,
        nextEntries: entries,
        nextHidden: hiddenSpans,
        nextCategories: categories.map((item) => (item.id === existing.id ? updated : item)),
        entry: null,
        hiddenSpan: null,
        category: updated,
        affectedEntryIds: [],
        affectedHiddenSpanIds: [],
        pushUndo: true,
      });
    },

    async setSpanFieldOverride(
      request: SetSpanFieldOverrideRequestV1,
    ): Promise<EditMutationResponseV1> {
      assertExpectedRevision(request.expectedRevision);
      const startIso = toUtcIso(request.start);
      const endIso = toUtcIso(request.end);
      if (request.project?.mode === "manual") {
        assertValidDemoProjectId(request.project.value);
      }
      if (request.category?.mode === "manual") {
        assertValidDemoCategoryId(request.category.value);
      }

      const nowIso = nextDemoNowIso();
      const normalizedAnchors = (request.sourceAnchors ?? []).map((a) => ({
        bucketId: a.bucketId,
        eventId: a.eventId,
        originalStart: toUtcIso(a.originalStart),
        originalEnd: toUtcIso(a.originalEnd),
      }));
      const plan = planSpanFieldOverrideMutation({
        deviceId: request.deviceId,
        startIso,
        endIso,
        ...(request.project !== undefined ? { project: request.project } : {}),
        ...(request.category !== undefined ? { category: request.category } : {}),
        sourceAnchors: normalizedAnchors,
        existingDeviceOverrides: fieldOverrides.filter((item) => item.deviceId === request.deviceId),
        nowIso,
        createId: () => nextId("demo-ovr"),
      });

      const removedIds = new Set(plan.removed.map((item) => item.id));
      const nextList = [
        ...fieldOverrides.filter((item) => !removedIds.has(item.id)),
        ...plan.upserted,
      ];

      return recordDemoCommit({
        operation: "set-field-override",
        deviceId: request.deviceId,
        nextEntries: entries,
        nextHidden: hiddenSpans,
        nextFieldOverrides: nextList,
        entry: null,
        hiddenSpan: null,
        fieldOverride: plan.resultOverride,
        affectedEntryIds: [],
        affectedHiddenSpanIds: [],
        pushUndo: true,
      });
    },

    async batchAssign(request: BatchAssignRequestV1): Promise<EditMutationResponseV1> {
      assertExpectedRevision(request.expectedRevision);
      const entryUpdates = request.entryUpdates ?? [];
      if (request.ranges.length === 0 && entryUpdates.length === 0) {
        throw new DayspliceApiError(
          "Batch assignment requires at least one range or entry update.",
          400,
          "invalid-request",
        );
      }
      if (request.ranges.length > 200 || entryUpdates.length > 200) {
        throw new DayspliceApiError(
          "Batch assignment exceeds the 200-item safety limit.",
          400,
          "invalid-request",
        );
      }
      const totalAnchors = request.ranges.reduce(
        (sum, range) => sum + (range.sourceAnchors?.length ?? 0),
        0,
      );
      if (totalAnchors > 1024) {
        throw new DayspliceApiError(
          "Batch assignment supports at most 1024 total source anchors across all ranges.",
          400,
          "invalid-request",
        );
      }

      // Validate all ranges and entries before applying any mutations.
      const normalizedRanges = request.ranges.map((range) => {
        const startIso = toUtcIso(range.start);
        const endIso = toUtcIso(range.end);
        if (Date.parse(endIso) <= Date.parse(startIso)) {
          throw new DayspliceApiError("Range end must be after start.", 400, "invalid-request");
        }
        if (range.project === undefined && range.category === undefined) {
          throw new DayspliceApiError(
            "At least one field action (project or category) must be specified per range.",
            400,
            "invalid-request",
          );
        }
        if (range.project?.mode === "manual") {
          assertValidDemoProjectId(range.project.value);
        }
        if (range.category?.mode === "manual") {
          assertValidDemoCategoryId(range.category.value);
        }
        return {
          startIso,
          endIso,
          project: range.project,
          category: range.category,
          sourceAnchors: (range.sourceAnchors ?? []).map((a) => ({
            bucketId: a.bucketId,
            eventId: a.eventId,
            originalStart: toUtcIso(a.originalStart),
            originalEnd: toUtcIso(a.originalEnd),
          })),
        };
      });

      const updateById = new Map<string, (typeof entryUpdates)[number]>();
      for (const item of entryUpdates) {
        if (updateById.has(item.entryId)) {
          throw new DayspliceApiError(
            `Duplicate entryId "${item.entryId}" in batch assignment.`,
            400,
            "invalid-request",
          );
        }
        if (item.projectId === undefined && item.categoryId === undefined) {
          throw new DayspliceApiError(
            "At least one field (projectId or categoryId) must be specified per entry update.",
            400,
            "invalid-request",
          );
        }
        const existing = entries.find(
          (entry) => entry.id === item.entryId && entry.deviceId === request.deviceId,
        );
        if (existing === undefined) {
          throw new DayspliceApiError("Saved entry was not found on this device.", 404, "not-found");
        }
        if (item.projectId !== undefined) {
          assertValidDemoProjectId(item.projectId);
        }
        if (item.categoryId !== undefined) {
          assertValidDemoCategoryId(item.categoryId);
        }
        updateById.set(item.entryId, item);
      }

      const nowIso = nextDemoNowIso();
      let workingDeviceOverrides = fieldOverrides.filter(
        (item) => item.deviceId === request.deviceId,
      );
      let lastResultOverride: (typeof fieldOverrides)[number] | null = null;

      for (const range of normalizedRanges) {
        const plan = planSpanFieldOverrideMutation({
          deviceId: request.deviceId,
          startIso: range.startIso,
          endIso: range.endIso,
          ...(range.project !== undefined ? { project: range.project } : {}),
          ...(range.category !== undefined ? { category: range.category } : {}),
          sourceAnchors: range.sourceAnchors,
          existingDeviceOverrides: workingDeviceOverrides,
          nowIso,
          createId: () => nextId("demo-ovr"),
        });
        const removedIds = new Set(plan.removed.map((item) => item.id));
        workingDeviceOverrides = [
          ...workingDeviceOverrides.filter((item) => !removedIds.has(item.id)),
          ...plan.upserted,
        ];
        if (plan.resultOverride !== null) {
          lastResultOverride = plan.resultOverride;
        }
      }

      const nextOverrides = [
        ...fieldOverrides.filter((item) => item.deviceId !== request.deviceId),
        ...workingDeviceOverrides,
      ];

      const affectedEntryIds: string[] = [];
      let firstUpdatedEntry: (typeof entries)[number] | null = null;
      const nextEntries = entries.map((entry) => {
        const patch = updateById.get(entry.id);
        if (patch === undefined) {
          return entry;
        }
        const nextProjectId =
          patch.projectId !== undefined ? patch.projectId : (entry.projectId ?? null);
        const nextCategoryId =
          patch.categoryId !== undefined ? patch.categoryId : (entry.categoryId ?? null);
        if (
          nextProjectId === (entry.projectId ?? null) &&
          nextCategoryId === (entry.categoryId ?? null)
        ) {
          return entry;
        }
        const updated = {
          ...entry,
          projectId: nextProjectId,
          categoryId: nextCategoryId,
          updatedAt: nowIso,
        };
        affectedEntryIds.push(updated.id);
        if (firstUpdatedEntry === null) {
          firstUpdatedEntry = updated;
        }
        return updated;
      });

      return recordDemoCommit({
        operation: "batch-assign",
        deviceId: request.deviceId,
        nextEntries,
        nextHidden: hiddenSpans,
        nextFieldOverrides: nextOverrides,
        entry: firstUpdatedEntry,
        hiddenSpan: null,
        fieldOverride: lastResultOverride,
        affectedEntryIds,
        affectedHiddenSpanIds: [],
        pushUndo: true,
      });
    },

    async deleteSpanFieldOverride(overrideId: string, request): Promise<EditMutationResponseV1> {
      assertExpectedRevision(request.expectedRevision);
      const existing = fieldOverrides.find((item) => item.id === overrideId);
      if (existing === undefined) {
        throw new DayspliceApiError("Field override was not found.", 404, "not-found");
      }
      return recordDemoCommit({
        operation: "delete-field-override",
        deviceId: existing.deviceId,
        nextEntries: entries,
        nextHidden: hiddenSpans,
        nextFieldOverrides: fieldOverrides.filter((item) => item.id !== existing.id),
        entry: null,
        hiddenSpan: null,
        fieldOverride: null,
        affectedEntryIds: [],
        affectedHiddenSpanIds: [],
        pushUndo: true,
      });
    },

    async getRules(): Promise<RulesResponseV1> {
      return parseRulesResponseV1({
        contractVersion: CONTRACT_VERSION,
        revision,
        canUndo: undoStack.length > 0,
        rules: sortAssignmentRules(rules),
      });
    },

    async previewRules(request: PreviewRulesRequestV1): Promise<RulesPreviewResponseV1> {
      const device = deviceMap.get(request.query.deviceId);
      if (device === undefined) {
        throw new DayspliceApiError(
          "The requested demo device was not found.",
          404,
          "device-not-found",
        );
      }
      const domainQuery = toDomainQuery(request.query);
      const resolvedRange = resolveObservedTimelineRange(domainQuery);
      const previewStartDate = formatLocalDateInTimeZone(
        resolvedRange.rangeStartMs,
        parsedDemoDataset.reportingTimeZone,
      );
      const previewEndDate = formatLocalDateInTimeZone(
        Math.max(resolvedRange.rangeStartMs, resolvedRange.rangeEndMs - 1),
        parsedDemoDataset.reportingTimeZone,
      );
      const evidence = getEvidenceForLocalDates(
        device,
        enumerateDatesInRange(previewStartDate, previewEndDate),
      );
      const preview = previewAssignmentRuleset({
        query: domainQuery,
        windowEvents: evidence.windowEvents,
        idleEvents: evidence.idleEvents,
        currentRules: rules,
        candidateRules: request.rules,
        entries: entries.filter((e) => e.deviceId === device.deviceId),
        hiddenSpans: hiddenSpans.filter((h) => h.deviceId === device.deviceId),
        fieldOverrides: fieldOverrides.filter((o) => o.deviceId === device.deviceId),
        projects,
        categories,
        ...(request.maxExamples !== undefined ? { maxExamples: request.maxExamples } : {}),
      });
      return parseRulesPreviewResponseV1({
        contractVersion: CONTRACT_VERSION,
        reportingTimeZone: parsedDemoDataset.reportingTimeZone,
        deviceId: device.deviceId,
        baseRevision: revision,
        range: {
          start: resolvedRange.rangeStart,
          end: resolvedRange.rangeEnd,
          durationMs: resolvedRange.rangeDurationMs,
        },
        validation: preview.validation,
        summary: preview.summary,
        examples: preview.examples,
      });
    },

    async replaceRules(request: ReplaceRulesRequestV1): Promise<RulesResponseV1> {
      assertExpectedRevision(request.expectedRevision);
      const validation = validateAssignmentRuleset(request.rules, { projects, categories });
      if (!validation.valid) {
        throw new DayspliceApiError(
          validation.issues[0]?.message ?? "Invalid assignment ruleset.",
          400,
          "invalid-request",
        );
      }
      const nowIso = nextDemoNowIso();
      const nextRules = materializeAssignmentRules(request.rules, rules, nowIso);
      recordDemoCommit({
        operation: "replace-rules",
        deviceId: null,
        nextEntries: entries,
        nextHidden: hiddenSpans,
        nextRules,
        entry: null,
        hiddenSpan: null,
        affectedEntryIds: [],
        affectedHiddenSpanIds: [],
        pushUndo: true,
      });
      return parseRulesResponseV1({
        contractVersion: CONTRACT_VERSION,
        revision,
        canUndo: undoStack.length > 0,
        rules: nextRules,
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
        nextProjects: [...previous.projects],
        nextCategories: [...previous.categories],
        nextFieldOverrides: [...previous.fieldOverrides],
        nextRules: [...previous.rules],
        entry: null,
        hiddenSpan: null,
        affectedEntryIds: [],
        affectedHiddenSpanIds: [],
        pushUndo: false,
      });
    },

    async listAgentProposals() {
      return parseUiAgentProposalsResponseV1({
        contractVersion: CONTRACT_VERSION,
        currentRevision: revision,
        canUndo: undoStack.length > 0,
        pendingCount: 0,
        proposals: [],
      });
    },

    async approveAgentProposal() {
      throw new DayspliceApiError(
        "Agent proposals are unavailable in synthetic Demo mode.",
        404,
        "not-found",
      );
    },

    async rejectAgentProposal() {
      throw new DayspliceApiError(
        "Agent proposals are unavailable in synthetic Demo mode.",
        404,
        "not-found",
      );
    },
  };
}
