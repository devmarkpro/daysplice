import { directChoices, type DirectChoice } from "../../domain/corrections.ts";
import { correctionRequest } from "../../contracts/corrections.ts";
import denseWeekRaw from "../../../fixtures/synthetic/dense-week.v1.json";
import type { AutopilotRun } from "../../contracts/autopilot.ts";
import { approvedPolicy, createsCatalog, defaultAutopilot } from "../../domain/autopilot.ts";
import { autoResponse, consent, describeChanges, newRun, planAutomaticChanges } from "../../shared/autopilot.ts";
import demoRuns from "../../../fixtures/contracts/ai-runs.v1.json";
import { makeNarrative, projectNarrative, savedNarrative, verifyNarrativeScope } from "../../shared/narrative.ts";
import type { NarrativeScope, NarrativeArtifact } from "../../contracts/aiNarrative.ts";
import { computeFocusAnalysis } from "../../domain/focusMetrics.ts";
import { assignmentReviewSchema, type AssignmentProposal, type AssignmentOutput } from "../../contracts/aiAssignments.ts";
import { planAssignments } from "../../domain/aiSuggestions.ts";
import { assignmentResults, assignmentRows, sampleQuery } from "../../shared/assignments.ts";
import {
  starterSchema, catalogGenerationSchema, catalogReviewSchema, catalogScopeSchema, type CatalogOutput, type CatalogResults, type CatalogSuggestion,
} from "../../contracts/aiCatalog.ts";
import type { AiPacketV1 } from "../../contracts/aiPolicy.ts";
import { catalogResults, catalogRows, currentCatalogRows } from "../../shared/catalogSuggestions.ts";
import { titleReviewSchema, type TitleSuggestion } from "../../contracts/aiTitles.ts";
import { planTitleBlocks, selectTitles } from "../../domain/aiTitles.ts";
import { titleResults, titleRows, verifyTitleScope } from "../../shared/titles.ts";
import { aiBriefV1Schema, type BriefArtifactV1 } from "../../contracts/aiBrief.ts";
import { briefRun, makeBrief, savedBrief, verifyBriefScope } from "../../shared/brief.ts";
import { AiPacketPreviewStore, AiPolicyConflict, defaultAiPolicy, policyResponse, revisePolicy,
  setInspectorPreference, timelineQuery } from "../../shared/aiPolicy.ts";
import { aiPacketPreviewRequestV1Schema, parseAiRunsListResponseV1, verifyAiPacketRequestV1Schema,
  type AiPacketPreviewRequestV1 } from "../../contracts/aiPolicy.ts";
import {
  AI_PROVIDER_IDS,
  aiProviderPreferenceV1Schema,
  type AiProviderPreferenceV1,
  AI_RUN_QUEUE_MAX_QUEUED,
  batchAssignRequestV1Schema,
  CONTRACT_VERSION,
  convertWorkBlockToEntryRequestV1Schema,
  createWorkBlockRequestV1Schema,
  DEFAULT_AI_PROVIDER_SETTINGS_V1,
  DEFAULT_ICON_SETTINGS_V1,
  DEFAULT_REVIEW_SETTINGS_V1,
  deleteWorkBlockRequestV1Schema,
  getPatchSettingsValidationMessage,
  iconCacheRefreshRequestV1Schema,
  MCP_DEFAULT_PROPOSAL_TTL_MS,
  mergeWorkBlocksRequestV1Schema,
  parseAiProvidersResponseV1,
  parseAiProviderTestResponseV1,
  parseDevicesResponseV1,
  parseEditedTimelineResponseV1,
  parseEditMutationResponseV1,
  parseHealthResponseV1,
  parseIconCacheClearResponseV1,
  parseIconCacheRefreshResponseV1,
  parseIconCacheStatusResponseV1,
  parseOrganizationResponseV1,
  parseReportSummaryResponseV1,
  parseRollupSummaryResponseV1,
  parseSettingsResponseV1,
  patchAiProviderSettingsRequestV1Schema,
  patchSettingsRequestV1Schema,
  repairCorrectionsToWorkBlocksRequestV1Schema,
  rollupSummaryHttpQueryV1Schema,
  splitWorkBlockRequestV1Schema,
  testAiProviderRequestV1Schema,
  updateWorkBlockRequestV1Schema,
  parseRevisionsResponseV1,
  parseRulesPreviewResponseV1,
  parseRulesResponseV1,
  parseSyntheticActivityDatasetV1,
  parseTimelineResponseV1,
  parseUiAgentProposalsResponseV1,
  parseUiSessionResponseV1,
  type ActivityReadStateV1,
  type AiDisplayProviderIdV1,
  type AiProviderSettingsV1,
  type AiProvidersResponseV1,
  type AiProviderTestResponseV1,
  type AppSettingsV1,
  type BatchAssignRequestV1,
  type ConvertWorkBlockToEntryRequestV1,
  type CorrectCapturedSpanRequestV1,
  type CreateCategoryRequestV1,
  type CreateManualEntryRequestV1,
  type CreateProjectRequestV1,
  type CreateWorkBlockRequestV1,
  type DeleteWorkBlockRequestV1,
  type DeviceActivityResponseV1,
  MAX_EVIDENCE_EVENTS,
  watcherEvidenceQuerySchema,
  watcherEvidenceSchema,
  type DevicesResponseV1,
  type DiscoveredDeviceV1,
  type EditedTimelineResponseV1,
  type EditMutationResponseV1,
  type EditOperationV1,
  type HealthResponseV1,
  type HideCapturedSpanRequestV1,
  type IconCacheClearResponseV1,
  type IconCacheRefreshRequestV1,
  type IconCacheRefreshResponseV1,
  type IconCacheStatusResponseV1,
  type IncompleteRangeV1,
  type MergeEntriesRequestV1,
  type MergeWorkBlocksRequestV1,
  type OrganizationResponseV1,
  type PatchAiProviderSettingsRequestV1,
  type PatchSettingsRequestV1,
  type PreviewRulesRequestV1,
  type RepairCorrectionsToWorkBlocksRequestV1,
  type ReplaceRulesRequestV1,
  type ReportSummaryResponseV1,
  type RollupResponseQueryV1,
  type RollupSummaryResponseV1,
  type RestoreCorrectionRequestV1,
  type RevisionsResponseV1,
  type RevisionSummaryV1,
  type RulesPreviewResponseV1,
  type RulesResponseV1,
  type SettingsResponseV1,
  type SetSpanFieldOverrideRequestV1,
  type SplitEntryRequestV1,
  type SplitWorkBlockRequestV1,
  type TestAiProviderRequestV1,
  type TimelineQueryV1,
  type TimelineResponseV1,
  type UiSessionResponseV1,
  type UpdateCategoryRequestV1,
  type UpdateManualEntryRequestV1,
  type UpdateProjectRequestV1,
  type UpdateWorkBlockRequestV1,
} from "../../contracts/index.ts";
import {
  assembleLongRangeRollup,
  checkMergeCompatibility,
  checkWorkBlockMergeEligibility,
  compareLexicographically,
  computeActivityReport,
  computeEvidenceFingerprintForRange,
  createDefaultGlobalCategories,
  DEFAULT_ICON_CACHE_MAX_BYTES,
  DEFAULT_ICON_CACHE_MAX_ENTRIES,
  extractDailyRollupFactsFromChunk,
  findConflictingWorkBlocks,
  findRepairableLegacyCorrections,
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
  validateSplitWorkBlock,
  type AssignmentRule,
  type CapturedWorkBlock,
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
import { EMPTY_ORGANIZATION_FILTER, suggestOrganizationColor } from "../../domain/organization.ts";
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

interface DemoEvidence {
  readonly windowEvents: readonly ObservedWindowEventInput[];
  readonly idleEvents: readonly ObservedIdleEventInput[];
  readonly incompleteRanges?: readonly IncompleteRangeV1[];
}

function coverageForRange(
  evidence: DemoEvidence,
  { rangeStart, rangeEnd }: { rangeStart: string; rangeEnd: string },
) {
  const incompleteRanges = (evidence.incompleteRanges ?? [])
    .filter(({ start, end }) => start < rangeEnd && end > rangeStart)
    .map((range) => ({
      ...range,
      start: range.start < rangeStart ? rangeStart : range.start,
      end: range.end > rangeEnd ? rangeEnd : range.end,
    }));
  return { truncated: incompleteRanges.length > 0, incompleteRanges };
}

function buildDemoEvidenceForDevice(device: DiscoveredDeviceV1): DemoEvidence {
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
  readonly appliedRevision: number;
  readonly autoRuns: AutopilotRun[];
  readonly entries: readonly SavedTimelineEntry[];
  readonly hiddenSpans: readonly HiddenTimelineSpan[];
  readonly projects: readonly Project[];
  readonly categories: readonly Category[];
  readonly fieldOverrides: readonly SpanFieldOverride[];
  readonly workBlocks: readonly CapturedWorkBlock[];
  readonly rules: readonly AssignmentRule[];
}

/**
 * Pure local synthetic DayspliceClient powered by fixtures/synthetic/dense-week.v1.json
 * and the shared domain reconstruction engine. Never sends any network or ActivityWatch traffic.
 */
// The demo names groups from their labels, like a cautious provider, and never calls one.
const DEMO_CATEGORY_NAMES: readonly (readonly [RegExp, string])[] = [
  [/chat|mail|call|meet/i, "Communication"], [/design|canvas/i, "Design"], [/code|studio|terminal/i, "Engineering"],
  [/docs|notebook|notes|reader/i, "Writing"], [/calendar/i, "Planning"],
];

/** App and site groups carry no topic, so the demo guesses a kind of ongoing work from the tool. */
const DEMO_PROJECT_NAMES: readonly (readonly [RegExp, string])[] = [
  [/call|meet/i, "Client meetings"], [/chat|mail/i, "Team updates"], [/design|canvas/i, "Brand refresh"],
];

function demoCatalogNames(packet: AiPacketV1): CatalogOutput {
  const taken = new Set((packet.catalog ?? []).map((item) => item.name.toLowerCase()));
  const suggestions: CatalogOutput["suggestions"] = [];
  for (const group of packet.groups ?? []) {
    const plain = /^[\p{L} &'-]{2,40}$/u.test(group.label);
    const project = group.kind === "title"
      ? (plain ? group.label : null)
      : DEMO_PROJECT_NAMES.find(([pattern]) => pattern.test(group.label))?.[1] ?? null;
    const category = group.kind !== "title" ? DEMO_CATEGORY_NAMES.find(([pattern]) => pattern.test(group.label))?.[1] ?? null : null;
    if (project && group.unassigned.includes("project") && !taken.has(project.toLowerCase())) {
      const rationale = group.kind === "title" ? `Titles in this group mention ${project}.` : "Time in this app looks like an ongoing piece of work.";
      suggestions.push({ group: group.handle, field: "project", name: project, rationale });
    }
    if (category && group.unassigned.includes("category") && !taken.has(category.toLowerCase())) {
      const rationale = plain ? `${group.label} is used for this kind of work.` : "The app in this group fits this kind of work.";
      suggestions.push({ group: group.handle, field: "category", name: category, rationale });
    }
  }
  return { suggestions };
}

export function createDemoClient({ sampleRules = false, evidence: exampleEvidence, extraProjects = [] }: {
  readonly sampleRules?: boolean;
  readonly evidence?: typeof buildDemoEvidenceForDevice;
  readonly extraProjects?: readonly Project[];
} = {}): DayspliceClient {
  const discoveredDevices = buildDemoDiscoveredDevices();
  const deviceMap = new Map(discoveredDevices.map((device) => [device.deviceId, device]));
  const buildEvidence = exampleEvidence ?? buildDemoEvidenceForDevice;
  const evidenceByDevice = new Map(
    discoveredDevices.map((device) => [device.deviceId, buildEvidence(device)]),
  );

  let nextIdCounter = 1;
  let revision = 0;
  let entries: SavedTimelineEntry[] = [];
  let hiddenSpans: HiddenTimelineSpan[] = [];
  let projects: Project[] = [
    ...extraProjects,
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
  let workBlocks: CapturedWorkBlock[] = [];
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
  let autoSettings = defaultAutopilot();
  let autoRuns: AutopilotRun[] = [];
  type Plan = Awaited<ReturnType<typeof planAutomaticChanges>>;
  const plans = new Map<string, { plan: Plan; originals: CapturedWorkBlock[]; created?: Set<string> }>();
  let pendingRun: { plan: Plan; hash: string; revision: number; consentHash: string | null } | undefined;
  const revisionLog: RevisionSummaryV1[] = [];
  const corrections = new Map<number, DirectChoice[]>();
  const demoDailyFactsCache = new Map<string, DailyRollupFacts>();

  function getEvidenceForLocalDates(
    device: DiscoveredDeviceV1,
    dates: readonly string[],
  ): DemoEvidence {
    const base = evidenceByDevice.get(device.deviceId) ?? { windowEvents: [], idleEvents: [] };
    // An explicit example owns its whole date range, including empty days.
    if (exampleEvidence) return base;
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
    const deviceWorkBlocks = workBlocks.filter((item) => item.deviceId === device.deviceId);
    const edited = reconstructEditedTimeline({
      deviceId: device.deviceId,
      observed,
      entries: deviceEntries,
      hiddenSpans: deviceHidden,
      fieldOverrides: deviceOverrides,
      workBlocks: deviceWorkBlocks,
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
      incompleteRanges: coverageForRange(evidence, observed).incompleteRanges,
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
    prefix: "demo-entry" | "demo-hidden" | "demo-proj" | "demo-cat" | "demo-ovr" | "demo-blk",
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
    readonly autopilotRunId?: string;
    readonly sourceSuggestionId?: string;
    readonly operation: EditOperationV1;
    readonly deviceId: string | null;
    readonly nextEntries: SavedTimelineEntry[];
    readonly nextHidden: HiddenTimelineSpan[];
    readonly nextProjects?: Project[];
    readonly nextCategories?: Category[];
    readonly nextFieldOverrides?: SpanFieldOverride[];
    readonly nextWorkBlocks?: CapturedWorkBlock[];
    readonly nextRules?: AssignmentRule[];
    readonly entry: SavedTimelineEntry | null;
    readonly hiddenSpan: HiddenTimelineSpan | null;
    readonly project?: Project | null;
    readonly category?: Category | null;
    readonly fieldOverride?: SpanFieldOverride | null;
    readonly workBlock?: CapturedWorkBlock | null;
    readonly affectedEntryIds: readonly string[];
    readonly affectedHiddenSpanIds: readonly string[];
    readonly affectedWorkBlockIds?: readonly string[];
    readonly pushUndo: boolean;
  }): EditMutationResponseV1 {
    if (params.pushUndo) {
      undoStack.push({
        appliedRevision: revision + 1,
        autoRuns,
        entries: [...entries],
        hiddenSpans: [...hiddenSpans],
        projects: [...projects],
        categories: [...categories],
        fieldOverrides: [...fieldOverrides],
        workBlocks: [...workBlocks],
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
    if (params.nextWorkBlocks !== undefined) {
      workBlocks = params.nextWorkBlocks;
    }
    if (params.nextRules !== undefined) {
      rules = params.nextRules;
    }
    revision += 1;
    revisionLog.unshift({
      ...(params.autopilotRunId ? { autopilotRunId: params.autopilotRunId, actorKind: "autopilot" as const } : {}),
      ...(params.sourceSuggestionId ? { sourceSuggestionId: params.sourceSuggestionId, sourceProvider: "demo" } : {}),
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
      ...(params.workBlock !== undefined ? { workBlock: params.workBlock } : {}),
      affectedEntryIds: [...params.affectedEntryIds],
      affectedHiddenSpanIds: [...params.affectedHiddenSpanIds],
      ...(params.affectedWorkBlockIds !== undefined
        ? { affectedWorkBlockIds: [...params.affectedWorkBlockIds] }
        : {}),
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

  function parseDemoRequest<T>(
    schema: {
      safeParse: (input: unknown) =>
        | { readonly success: true; readonly data: T }
        | { readonly success: false; readonly error: { readonly issues: readonly { readonly message?: string }[] } };
    },
    payload: unknown,
    fallbackMessage: string,
  ): T {
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new DayspliceApiError(
        parsed.error.issues[0]?.message ?? fallbackMessage,
        400,
        "invalid-request",
      );
    }
    return parsed.data;
  }

  function clearDemoIntervalOverrides(
    deviceId: string,
    startIso: string,
    endIso: string,
    clear: { readonly project?: boolean | undefined; readonly category?: boolean | undefined } | undefined,
    nowIso: string,
    deviceOverrides: readonly SpanFieldOverride[],
  ): SpanFieldOverride[] {
    if (clear === undefined || (clear.project !== true && clear.category !== true)) {
      return [...deviceOverrides];
    }
    const clearPlan = planSpanFieldOverrideMutation({
      deviceId,
      startIso,
      endIso,
      ...(clear.project === true ? { project: { mode: "automatic" as const } } : {}),
      ...(clear.category === true ? { category: { mode: "automatic" as const } } : {}),
      sourceAnchors: [],
      existingDeviceOverrides: deviceOverrides,
      nowIso,
      createId: () => nextId("demo-ovr"),
    });
    const removedIds = new Set(clearPlan.removed.map((item) => item.id));
    return [
      ...deviceOverrides.filter((item) => !removedIds.has(item.id)),
      ...clearPlan.upserted,
    ];
  }

  function assertValidDemoWorkBlockModeIds(
    projectMode: "inherit" | "manual",
    projectId: string | null | undefined,
    categoryMode: "inherit" | "manual",
    categoryId: string | null | undefined,
  ): void {
    if (projectMode === "inherit" && projectId !== undefined && projectId !== null) {
      throw new DayspliceApiError(
        "projectId must be null when projectMode is inherit.",
        400,
        "invalid-request",
      );
    }
    if (categoryMode === "inherit" && categoryId !== undefined && categoryId !== null) {
      throw new DayspliceApiError(
        "categoryId must be null when categoryMode is inherit.",
        400,
        "invalid-request",
      );
    }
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
      coverage: coverageForRange(evidence, reconstructed),
      state,
      responseQuery:
        query.kind === "local-day"
          ? ({ kind: "local-day", localDate: query.localDate } as const)
          : ({ kind: "half-open-range" } as const),
    };
  }

  let demoSettings: AppSettingsV1 = {
    icons: { ...DEFAULT_ICON_SETTINGS_V1 },
    review: { ...DEFAULT_REVIEW_SETTINGS_V1 },
  };
  let demoAiSettings: AiProviderSettingsV1 = {
    enabled: DEFAULT_AI_PROVIDER_SETTINGS_V1.enabled,
    activeProvider: DEFAULT_AI_PROVIDER_SETTINGS_V1.activeProvider,
    timeoutMs: DEFAULT_AI_PROVIDER_SETTINGS_V1.timeoutMs,
    providers: {
      claude: { ...DEFAULT_AI_PROVIDER_SETTINGS_V1.providers.claude },
      codex: { ...DEFAULT_AI_PROVIDER_SETTINGS_V1.providers.codex },
      agy: { ...DEFAULT_AI_PROVIDER_SETTINGS_V1.providers.agy },
      opencode: { ...DEFAULT_AI_PROVIDER_SETTINGS_V1.providers.opencode },
    },
  };
  let demoPreference: AiProviderPreferenceV1 = { model: "default", effort: "default" };
  let demoIconCache = {
    cacheVersion: 0,
    entryCount: 9,
    negativeEntryCount: 0,
    totalBytes: 18_432,
    lastRefreshedAt: null as string | null,
  };

  function buildDemoIconCacheStatus(): IconCacheStatusResponseV1 {
    return parseIconCacheStatusResponseV1({
      contractVersion: CONTRACT_VERSION,
      enabled: demoSettings.icons.enabled,
      fetchOnline: demoSettings.icons.fetchOnline,
      source: demoSettings.icons.source,
      cacheVersion: demoIconCache.cacheVersion,
      cacheDir: "demo://in-memory/data/icon-cache",
      entryCount: demoIconCache.entryCount,
      negativeEntryCount: demoIconCache.negativeEntryCount,
      // The demo never makes icon requests, so nothing can fail.
      failedLookups: [],
      totalBytes: demoIconCache.totalBytes,
      maxEntries: DEFAULT_ICON_CACHE_MAX_ENTRIES,
      maxBytes: DEFAULT_ICON_CACHE_MAX_BYTES,
      lastRefreshedAt: demoIconCache.lastRefreshedAt,
    });
  }

  function buildDemoAiProvidersResponse(): AiProvidersResponseV1 {
    return parseAiProvidersResponseV1({
      contractVersion: CONTRACT_VERSION,
      mode: "demo",
      demoPreference,
      settings: {
        enabled: demoAiSettings.enabled,
        activeProvider: demoAiSettings.activeProvider,
        timeoutMs: demoAiSettings.timeoutMs,
        providers: {
          claude: { ...demoAiSettings.providers.claude },
          codex: { ...demoAiSettings.providers.codex },
          agy: { ...demoAiSettings.providers.agy },
          opencode: { ...demoAiSettings.providers.opencode },
        },
      },
      providers: [
        {
          id: "demo",
          label: "Demo provider",
          transport: "demo",
          status: "demo",
          available: true,
          version: "synthetic-1.0",
          commandSource: "demo",
          hasCustomExecutablePath: false,
          flagsVerified: true,
          missingFlags: [],
          allowedModels: ["default", "demo-fast"],
          allowedEfforts: ["default", "low", "medium", "high"],
          error: null,
        },
      ],
      queue: {
        activeCount: 0,
        queuedCount: 0,
        maxQueued: AI_RUN_QUEUE_MAX_QUEUED,
      },
      checkedAt: new Date().toISOString(),
    });
  }

  function buildDemoSettingsResponse(): SettingsResponseV1 {
    return parseSettingsResponseV1({
      contractVersion: CONTRACT_VERSION,
      settings: {
        icons: { ...demoSettings.icons },
        review: { ...demoSettings.review },
      },
      service: {
        appVersion: "demo",
        host: "127.0.0.1",
        port: 43110,
        reportingTimeZone: parsedDemoDataset.reportingTimeZone,
        activityWatchUrl: "http://127.0.0.1:5600",
        hasActivityWatchApiKey: false,
        mcpTokenCount: 0,
        mcpProposalTtlMs: MCP_DEFAULT_PROPOSAL_TTL_MS,
        serveClient: true,
      },
      paths: {
        dataDir: "demo://in-memory/data",
        configPath: "demo://in-memory/data/config.json",
        databasePath: "demo://in-memory/data/daysplice.sqlite",
        backupsDir: "demo://in-memory/data/backups",
        configExists: true,
        configPermissionsOk: true,
        configPermissionWarning: null,
        databaseExists: true,
      },
    });
  }

  const previews = new AiPacketPreviewStore();
  const briefs = new Map<string, BriefArtifactV1>();
  const suggestions = new Map<string, TitleSuggestion>();
  const forDay = ({ deviceId, date }: { deviceId: string; date?: string | undefined }) => [...suggestions.values()]
    .filter((s) => s.deviceId === deviceId && s.date === date);
  let policy = defaultAiPolicy();
  let runs: ReturnType<typeof parseAiRunsListResponseV1>["runs"] = parseAiRunsListResponseV1(demoRuns).runs.map((run) => ({
    ...run, providerId: "demo" as const, providerVersion: "synthetic-1.0", model: "demo-fast",
  }));

  const narratives = new Map<string, NarrativeArtifact>();
  async function narrativeSource(scope: NarrativeScope) {
    const source = await projectNarrative(scope, policy, { id: "demo", model: demoPreference.model, now: Date.now(), hidden: [] },
      (query) => client.getRollupSummary(query), async (rollup) => {
        const { deviceId, basis, period: { projectId, categoryId } } = scope;
        const report = await client.getReportSummary({ timelineQuery: { kind: "half-open-range", deviceId,
          start: rollup.range.start, end: rollup.range.end }, basis, projectId, categoryId });
        return computeFocusAnalysis({ reportingTimeZone: report.reportingTimeZone, rangeStart: report.range.start,
          rangeEnd: report.range.end, byDay: report.byDay, intervals: report.intervals, coverageSpans: report.coverageSpans ?? [],
          incompleteRanges: report.incompleteRanges, categories: report.categories, projects: report.projects, binMinutes: 30 });
      });
    if (!source || source.narrative.revision !== revision || source.preview.model !== demoPreference.model ||
      source.preview.manifest.policyRevision !== policy.policyRevision) throw new AiPolicyConflict("packet-changed");
    return source;
  }

  async function rebuildPreview(query: AiPacketPreviewRequestV1, automaticNaming = false) {
    const { projectTimelinePacket } = await import("../../shared/aiTimeline.ts");
    if (policy.policyRevision !== query.expectedRevision) throw new AiPolicyConflict("packet-changed");
    if (query.period && query.basis) return narrativeSource({ deviceId: query.deviceId, basis: query.basis, period: query.period });
    const domainQuery = toDomainQuery(timelineQuery(query));
    if (resolveObservedTimelineRange(domainQuery).rangeDurationMs > MAX_REPORT_RANGE_MS) {
      throw new DayspliceApiError("Choose a range of up to 336 hours.", 400, "invalid-request");
    }
    const { device, reconstructed, coverage } = computeDemoTimeline(timelineQuery(query));
    const deviceId = device.deviceId;
    const blocks = workBlocks.filter((item) => item.deviceId === deviceId);
    const edited = reconstructEditedTimeline({
      deviceId, observed: reconstructed, workBlocks: blocks,
      entries: entries.filter((item) => item.deviceId === deviceId),
      fieldOverrides: fieldOverrides.filter((item) => item.deviceId === deviceId),
      hiddenSpans: hiddenSpans.filter((item) => item.deviceId === deviceId),
    });
    const currentRevision = revision;
    const result = await projectTimelinePacket({
      readWatchers: (range, signal) => client.getWatcherEvidence(range, signal),
      policy: (query.feature === "autopilot" || automaticNaming) && autoSettings.preferences ? approvedPolicy(policy, autoSettings.preferences) : policy,
      query, edited, projects, categories, workBlocks: blocks, rules, titles: forDay(query),
      incomplete: coverage.incompleteRanges,
      reportingTimeZone: parsedDemoDataset.reportingTimeZone, hiddenStrings: [deviceId, device.hostname],
      providerId: "demo", model: demoPreference.model, now: Date.now(),
    });
    if (currentRevision !== revision || result.preview.model !== demoPreference.model ||
        policy.policyRevision !== query.expectedRevision) throw new AiPolicyConflict("packet-changed");
    return result;
  }

  const catalogSuggestions = new Map<string, CatalogSuggestion>();
  const catalogView = (scope: Parameters<typeof catalogResults>[1], created: CatalogResults["created"] = null) =>
    catalogResults([...catalogSuggestions.values()], scope, { projects, categories }, { enabled: true, created });

  const assignmentProposals = new Map<string, AssignmentProposal>();
  const scopeRows = ({ deviceId, date }: { deviceId: string; date: string }) => [...assignmentProposals.values()]
    .filter((r) => r.deviceId === deviceId && r.date === date);
  const drafts = () => rules.map((r) => ({ id: r.id, name: r.name, priority: r.priority, matchMode: r.matchMode,
    enabled: r.enabled, conditions: [...r.conditions], projectId: r.projectId, categoryId: r.categoryId }));
  async function inspectAssignments({ deviceId, date }: { deviceId: string; date: string }) {
    const snapshot = revision;
    const source = await rebuildPreview({ deviceId, date, feature: "classify-rules", expectedRevision: policy.policyRevision });
    const result = await assignmentResults(source, scopeRows({ deviceId, date }), async (rule) => {
      return client.previewRules({ query: sampleQuery(source), rules: [...drafts(), rule], maxExamples: 5 }, "demo");
    }, true);
    if (snapshot !== revision) throw new AiPolicyConflict("packet-changed");
    return { result, source };
  }
  const client: DayspliceClient = {
    async webPush() { throw new Error("Web Push is unavailable in Demo."); },
    async autopilot(command) {
      const describe = (plan: Plan) => describeChanges(plan.run, plan.changes, (id) => [...projects, ...categories, ...plan.changes.projects, ...plan.changes.categories].find((v) => v.id === id)?.name ?? "Archived");
      const respond = (message: string) => autoResponse(autoSettings, autoRuns, { message, details: autoRuns.flatMap((r) => {
        const saved = plans.get(r.id);
        return !saved || r.status !== "applied" ? [] : describe(saved.plan).map((item) => ({ ...item,
          owned: saved.plan.changes.blocks.some((b) => b.id === item.id && workBlocks.includes(b)) ||
            saved.plan.changes.overrides.some((o) => o.id === item.id && fieldOverrides.includes(o)) }));
      }) });
      if (command.action === "status") return respond("");
      const { digestJson } = await import("../../shared/aiPreview.ts");
      if (command.action === "settings") {
        const { next, pendingHash } = await consent(autoSettings, policy, command.input, nextDemoNowIso(), DEMO_REPORTING_TIME_ZONE, { projects, categories });
        if (pendingHash) return { ...respond(""), pendingHash };
        pendingRun = undefined;
        autoSettings = next;
        return respond(next.preferences ? "Autopilot enabled. Preview your first run." : "Autopilot is off. Earlier changes are kept.");
      }
      if (command.action === "rollback") {
        const saved = plans.get(command.id);
        const run = autoRuns.find((r) => r.id === command.id && r.status === "applied");
        if (!run || !saved) throw new Error("This run has already changed.");
        const { blocks, overrides } = saved.plan.changes;
        const requested = run.items.filter((i) => !i.reverted && (!command.input.itemIds || command.input.itemIds.includes(i.id)));
        const remove = new Set(requested.filter(({ id }) => blocks.some((b) => b.id === id && workBlocks.includes(b)) ||
          overrides.some((o) => o.id === id && fieldOverrides.includes(o))).map((i) => i.id));
        const created = saved.created ?? new Set<string>();
        const drop = !command.input.itemIds && run.revision === revision && remove.size === run.items.length;
        const retained = requested.length - remove.size + (drop ? 0 : created.size);
        const base = revision;
        const pendingHash = await digestJson([base, command.id, command.input.itemIds, [...remove]]);
        if (base !== revision) throw new AiPolicyConflict("packet-changed");
        if (!command.input.confirm) return { ...respond(""), pendingHash, preview: run, retained };
        if (pendingHash !== command.input.confirm) throw new AiPolicyConflict("packet-changed");
        const items = run.items.map((i) => remove.has(i.id) ? { ...i, reverted: true } : i);
        recordDemoCommit({ deviceId: run.deviceId, operation: "autopilot-rollback", autopilotRunId: run.id, nextEntries: entries, nextHidden: hiddenSpans,
          ...(drop ? { nextProjects: projects.filter((p) => !created.has(p.id)), nextCategories: categories.filter((c) => !created.has(c.id)) } : {}),
          nextWorkBlocks: [...workBlocks.filter((b) => !remove.has(b.id)), ...saved.originals.filter((b) => remove.has(b.id))],
          nextFieldOverrides: fieldOverrides.filter((o) => !remove.has(o.id)), entry: null, hiddenSpan: null, affectedEntryIds: [], affectedHiddenSpanIds: [], pushUndo: true });
        autoRuns = autoRuns.map((r) => r !== run ? r : { ...run, items, rollbackRevision: revision,
          status: !command.input.itemIds || items.every((i) => i.reverted) ? "undone" : "applied" });
        return { ...respond(`Reverted eligible changes. Kept ${retained} edited items.`), retained };
      }
      const prefs = autoSettings.preferences;
      if (!prefs) return respond("Autopilot is off.");
      if (command.action === "pause" || command.action === "resume") {
        pendingRun = undefined;
        autoSettings = { ...autoSettings, revision: autoSettings.revision + 1, state: command.action === "pause" ? "paused" : "active" };
        return respond(command.action === "pause" ? "Paused. Earlier changes are kept." : "Resumed.");
      }
      if (autoSettings.state !== "active" || autoSettings.policyRevision !== policy.policyRevision) return respond("Paused. Review your current data settings.");
      const input = command.action === "run" ? command.input : { date: DEMO_DEFAULT_DATE };
      if (prefs.suggestOnly && input.confirm) throw new AiPolicyConflict("packet-changed");
      const date = input.date === "yesterday" ? DEMO_DEFAULT_DATE : input.date;
      const { deviceId } = prefs;
      const initialSettings = autoSettings;
      const base = revision;
      const assertCurrent = () => {
        if (base !== revision || autoSettings !== initialSettings || autoSettings.policyRevision !== policy.policyRevision) throw new AiPolicyConflict("packet-changed");
      };
      const source = await rebuildPreview({ feature: "autopilot", date, deviceId, expectedRevision: policy.policyRevision });
      assertCurrent();
      if (input.confirm) {
        if (!pendingRun || input.confirm !== pendingRun.hash || pendingRun.revision !== revision || pendingRun.consentHash !== autoSettings.consentHash ||
            pendingRun.plan.run.date !== date) throw new AiPolicyConflict("packet-changed");
      } else {
        const { packet, packetHash } = source.preview;
        const titles = prefs.actions.titles ? packet.sessions.filter((s) => s.canTitle).slice(0, 5).map(({ handle }) => ({ handle, title: "Review design notes" })) : [];
        const choice = packet.catalog?.find((c) => c.id.startsWith("c"))?.id;
        const assignments = choice && prefs.actions.assignments ? packet.sessions.filter((s) => s.unassigned?.includes("category")).slice(0, 2).map(({ handle }) => ({ handle, choice })) : [];
        const initial = newRun(prefs, "manual", date, packetHash, nextDemoNowIso());
        const plan = await planAutomaticChanges(source, prefs, { titles, assignments, rules: [] }, initial, autoRuns,
          { workBlocks, fieldOverrides }, new Map(), new Map([[choice ?? "", 0.5]]), nextDemoNowIso());
        assertCurrent();
        if (command.action === "quarantine-demo" || plan.run.status === "quarantined") {
          autoSettings = { ...autoSettings, state: "paused", revision: autoSettings.revision + 1 };
          autoRuns = [{ ...initial, status: "quarantined", reason: "anomaly", rejected: 4 }, ...autoRuns];
          return respond("Unusual assignments. Autopilot paused without applying changes.");
        }
        if (createsCatalog(prefs)) {
          const { appendCatalog, hasRecurringGroups } = await import("../../shared/handsOff.ts");
          const { addCalendarDays, getLocalDayRange } = await import("../../domain/timeZone.ts");
          const start = getLocalDayRange(addCalendarDays(date, -6), DEMO_REPORTING_TIME_ZONE).start;
          const end = getLocalDayRange(date, DEMO_REPORTING_TIME_ZONE).end;
          const names = await rebuildPreview({ feature: "name-catalog", deviceId, start, end, expectedRevision: policy.policyRevision }, true);
          if (hasRecurringGroups(names, date)) await appendCatalog(plan, names, demoCatalogNames(names.preview.packet), prefs,
            fieldOverrides.filter((o) => o.deviceId === deviceId), autoRuns, new Date(), autoSettings.firstRun || !!input.dryRun);
          assertCurrent();
          if (plan.run.flags?.includes("high-share")) {
            autoRuns = [{ ...plan.run, status: "unchanged" }, ...autoRuns];
            return respond("Nothing applied. Use Preview again to review the proposed name.");
          }
        }
        const hash = await digestJson([plan, revision]);
        assertCurrent();
        pendingRun = { plan, hash, revision, consentHash: autoSettings.consentHash };
        if (autoSettings.firstRun || input.dryRun || prefs.suggestOnly) return { ...respond(""), pendingHash: hash, details: describe(plan), preview: { ...plan.run, status: "preview" } };
      }
      const { plan } = pendingRun;
      pendingRun = undefined;
      const { blocks, overrides } = plan.changes;
      const ids = blocks.map((b) => b.id);
      const created = new Set([...plan.changes.projects, ...plan.changes.categories].map((v) => v.id));
      plans.set(plan.run.id, { plan, created, originals: workBlocks.filter((b) => ids.includes(b.id)) });
      recordDemoCommit({ deviceId, operation: "autopilot-apply", autopilotRunId: plan.run.id, nextEntries: entries, nextHidden: hiddenSpans,
        nextProjects: [...projects, ...plan.changes.projects], nextCategories: [...categories, ...plan.changes.categories],
        nextWorkBlocks: [...workBlocks.filter((b) => !ids.includes(b.id)), ...blocks], nextFieldOverrides: [...fieldOverrides, ...overrides],
        entry: null, hiddenSpan: null, affectedEntryIds: [], affectedHiddenSpanIds: [], affectedWorkBlockIds: ids, pushUndo: true });
      autoRuns = [{ ...plan.run, revision, status: "applied" }, ...autoRuns];
      autoSettings = { ...autoSettings, firstRun: false };
      return respond("Run complete. Review applied changes below.");
    },
    async readNarrative(scope) {
      const source = await narrativeSource(scope);
      return savedNarrative(narratives.get(JSON.stringify(source.key)) ?? null, source, true);
    },
    async generateNarrative(input, _csrf, signal) {
      const binding = previews.consume("demo", input.approval, Date.now());
      verifyNarrativeScope(binding.query, input);
      const source = await narrativeSource({ deviceId: input.deviceId, basis: input.basis, period: input.period });
      const { packet } = source.preview;
      const first = packet.evidence?.[0];
      if (!first) throw new Error("No coverage in the selected period.");
      const highlights = [{ text: `Active time totaled {${first.metricIds[0]}}.`, citation: first.handle }];
      const delta = packet.facts.find((fact) => !!fact.direction && first.metricIds.includes(fact.id));
      if (delta) highlights.push({ text: `Change from the preceding period: {${delta.id}}.`, citation: first.handle });
      const groups = packet.evidence?.filter((p) => p.handle !== "period") ?? [];
      const category = groups.find((item) => item.handle.startsWith("cat"));
      if (category) highlights.push({ text: `The leading category accounted for {${category.metricIds[0]}}.`, citation: category.handle });
      const peak = groups.find((item) => /^(w|d):/.test(item.handle));
      const suggestions = peak ? [{ text: `Check how the {${peak.metricIds[0]}} of activity was assigned.`, citation: peak.handle }] : [];
      const output = { highlights, suggestions };
      const { digestJson } = await import("../../shared/aiPreview.ts");
      const run = briefRun(source, { id: crypto.randomUUID(), providerVersion: "synthetic-1.0", effort: demoPreference.effort,
        status: "ok", errorCode: null, outputHash: await digestJson(output), latencyMs: 0, createdAt: new Date().toISOString() });
      signal?.throwIfAborted();
      binding.verify(source.preview, Date.now());
      if (revision !== source.narrative.revision || demoPreference.model !== source.preview.model) throw new AiPolicyConflict("packet-changed");
      const artifact = makeNarrative(source, output, run);
      policy = setInspectorPreference(policy, source.preview, input.approval.remember, run.createdAt).policy;
      narratives.set(JSON.stringify(source.key), artifact);
      runs.unshift(run);
      return savedNarrative(artifact, source, true);
    },
    async corrections(raw, _csrf, signal) {
      const { correctionQuery, previewCorrections } = await import("../../shared/corrections.ts");
      const input = correctionRequest.parse(raw);
      const base = revision;
      const now = new Date("2026-03-15T21:00:00.000Z");
      const source = await rebuildPreview(correctionQuery(input, DEMO_REPORTING_TIME_ZONE, now.getTime()));
      const choices = revisionLog.slice(0, 200).flatMap((r) => r.deviceId === input.deviceId && !r.sourceSuggestionId && !r.proposalId &&
        (!r.actorKind || r.actorKind === "ui") ? corrections.get(r.revision) ?? [] : []);
      const { plan, result } = await previewCorrections(input, source, base, choices,
        fieldOverrides.filter((o) => o.deviceId === input.deviceId), now);
      signal?.throwIfAborted();
      if (base !== revision || policy.policyRevision !== input.expectedRevision) throw new AiPolicyConflict("packet-changed");
      if (plan) {
        recordDemoCommit({ deviceId: input.deviceId, operation: "autopilot-apply", autopilotRunId: plan.run.id,
          nextEntries: entries, nextHidden: hiddenSpans, nextFieldOverrides: [...fieldOverrides, ...plan.changes.overrides],
          entry: null, hiddenSpan: null, affectedEntryIds: [], affectedHiddenSpanIds: [], pushUndo: true });
        plans.set(plan.run.id, { plan, originals: [] });
        autoRuns = [{ ...plan.run, revision, status: "applied" }, ...autoRuns];
      }
      return result;
    },
    async starter(raw, _csrf, signal) {
      const { planStarter, starterQuery } = await import("../../shared/starter.ts");
      const input = starterSchema.parse(raw);
      const base = revision;
      const source = await rebuildPreview(starterQuery(input));
      const plan = await planStarter(input, source, base, fieldOverrides.filter((o) => o.deviceId === input.deviceId), new Date());
      signal?.throwIfAborted();
      if (revision !== base || policy.policyRevision !== input.expectedRevision || demoPreference.model !== source.preview.model) {
        throw new AiPolicyConflict("packet-changed");
      }
      if (input.confirm) {
        const batch = plan.changes;
        recordDemoCommit({ deviceId: input.deviceId, operation: "autopilot-apply", autopilotRunId: plan.run.id,
          nextEntries: entries, nextHidden: hiddenSpans, nextProjects: [...projects, ...batch.projects],
          nextCategories: [...categories, ...batch.categories], nextFieldOverrides: [...fieldOverrides, ...batch.overrides],
          entry: null, hiddenSpan: null, affectedEntryIds: [], affectedHiddenSpanIds: [], pushUndo: true });
        const created = new Set([...batch.projects, ...batch.categories].map((item) => item.id));
        plans.set(plan.run.id, { plan, originals: [], created });
        autoRuns = [{ ...plan.run, revision, status: "applied" }, ...autoRuns];
      }
      return plan.result;
    },
    async readCatalog(scope) { return catalogView(catalogScopeSchema.parse(scope)); },
    async generateCatalog(raw, _csrf, signal) {
      const { approval, filter, ...scope } = catalogGenerationSchema.parse(raw);
      const binding = previews.consume("demo", approval, Date.now());
      const { query } = binding;
      const approved = query.filter ?? EMPTY_ORGANIZATION_FILTER;
      if (query.feature !== "name-catalog" || query.deviceId !== scope.deviceId || query.start !== scope.start ||
        query.end !== scope.end || approved.projectId !== filter.projectId || approved.categoryId !== filter.categoryId ||
        query.basis === "observed") throw new AiPolicyConflict("packet-changed");
      const source = await rebuildPreview(query);
      binding.verify(source.preview, Date.now());
      const output = demoCatalogNames(source.preview.packet);
      const { digestJson } = await import("../../shared/aiPreview.ts");
      const run = briefRun(source, { id: crypto.randomUUID(), providerVersion: "synthetic-1.0", effort: demoPreference.effort,
        status: "ok", errorCode: null, outputHash: await digestJson(output), latencyMs: 0, createdAt: new Date().toISOString() });
      const rows = await catalogRows(source, output, run.id, scope, [...catalogSuggestions.values()]);
      signal?.throwIfAborted();
      policy = setInspectorPreference(policy, source.preview, approval.remember, run.createdAt).policy;
      runs.unshift(run);
      for (const row of rows) catalogSuggestions.set(row.id, row);
      return currentCatalogRows(catalogView(scope), source);
    },
    async reviewCatalog(raw) {
      const { action, ids, ...scope } = catalogReviewSchema.parse(raw);
      const selected = catalogView(scope).items.filter((row) => ids.includes(row.id));
      const row = selected[0];
      if (!row || selected.length !== ids.length) throw new DayspliceApiError("Refresh the suggestions.", 409, "suggestion-stale");
      let created: CatalogResults["created"] = null;
      if (action === "accept") {
        const active = (row.field === "project" ? projects : categories).filter((item) => !item.archivedAt);
        const request = { name: row.name, color: suggestOrganizationColor(row.name, active.map((item) => item.color)), expectedRevision: revision };
        const response = row.field === "project" ? await client.createProject(request, "demo") : await client.createCategory(request, "demo");
        const item = row.field === "project" ? response.project : response.category;
        if (!item) throw new DayspliceApiError("Refresh the suggestions.", 409, "suggestion-stale");
        const latest = revisionLog[0];
        if (latest) revisionLog[0] = { ...latest, sourceSuggestionId: row.id, sourceProvider: "demo" };
        created = { field: row.field, id: item.id, name: item.name, color: item.color, condition: row.group.condition };
      }
      for (const chosen of selected) catalogSuggestions.set(chosen.id, { ...chosen, status: action === "accept" ? "accepted" : "dismissed" });
      return catalogView(scope, created);
    },
    async readAssignments(scope) { return (await inspectAssignments(scope)).result; },
    async generateAssignments(input, _csrf, signal) {
      const binding = previews.consume("demo", input.approval, Date.now());
      const { query } = binding;
      if (query.date !== input.date || query.deviceId !== input.deviceId || query.feature !== "classify-rules" || query.basis === "observed") throw new AiPolicyConflict("packet-changed");
      const source = await rebuildPreview(query);
      binding.verify(source.preview, Date.now());
      const { packet } = source.preview;
      const proposals: AssignmentOutput["proposals"] = [];
      const patterns = new Set<string>();
      for (const session of packet.sessions) {
        const app = session.tools.find((t) => t.kind === "app")?.name;
        const field = session.unassigned?.includes("category") ? "category" : session.unassigned?.[0];
        if (!app || !field || proposals.length > 36) continue;
        const preferred = /chat|mail|call/i.test(app) ? "Meeting" : /design/i.test(app) ? "Development" : "Research";
        const choices = packet.catalog?.filter((c) => c.id.startsWith(field === "project" ? "p" : "c"));
        const choice = (choices?.find((c) => c.name === preferred) ?? choices?.[0])?.id;
        if (!choice) continue;
        const rationale = /^[A-Za-z ]{2,50}$/.test(app) ? `The session used ${app}.` : "Based on the app in this session.";
        const item = { handle: session.handle, field, choice, rationale };
        proposals.push({ ...item, match: "session", pattern: "" });
        if (!patterns.has(app) && patterns.size < 3) {
          proposals.push({ ...item, match: "app", pattern: app });
          patterns.add(app);
        }
      }
      const { digestJson } = await import("../../shared/aiPreview.ts");
      const run = briefRun(source, { id: crypto.randomUUID(), providerVersion: "synthetic-1.0", effort: demoPreference.effort,
        status: "ok", errorCode: null, outputHash: await digestJson(proposals), latencyMs: 0, createdAt: new Date().toISOString() });
      const rows = await assignmentRows(source, { proposals }, run.id, scopeRows(input));
      signal?.throwIfAborted();
      policy = setInspectorPreference(policy, source.preview, input.approval.remember, run.createdAt).policy;
      runs.unshift(run);
      for (const row of rows) assignmentProposals.set(row.id, row);
      return (await inspectAssignments(input)).result;
    },
    async reviewAssignments(raw) {
      const input = assignmentReviewSchema.parse(raw);
      const { result, source } = await inspectAssignments(input);
      const selected = result.items.filter((row) => input.ids.includes(row.id));
      const first = selected[0];
      if (!first || selected.length !== input.ids.length || (input.action === "assign" && selected.some((s) => s.rule)) ||
        (input.action === "apply-rule" && first.sample?.previewHash !== input.previewHash)) throw new DayspliceApiError("Refresh the suggestions.", 409, "suggestion-stale");
      if (input.action === "apply-rule" && first.rule) {
        await client.replaceRules({ rules: [...drafts(), first.rule], expectedRevision: revision }, "demo");
      } else if (input.action === "assign") {
        const ranges = planAssignments(selected, source.spans).map((r) => ({ ...r, sourceAnchors: [...r.sourceAnchors] }));
        await client.batchAssign({ deviceId: input.deviceId, expectedRevision: revision, ranges, entryUpdates: [] }, "demo");
      }
      const latest = revisionLog[0];
      if (input.action !== "dismiss" && latest) revisionLog[0] = { ...latest, sourceSuggestionId: first.id, sourceProvider: "demo" };
      for (const { sample: _sample, ...row } of selected) assignmentProposals.set(row.id, { ...row, status: input.action === "dismiss" ? "dismissed" : "accepted" });
      return { ...result, changed: selected.length, items: [] };
    },
    async readTitles(scope) {
      const source = await rebuildPreview({ ...scope, feature: "session-titles", expectedRevision: policy.policyRevision });
      return titleResults(forDay(scope), source.targets, true);
    },
    async generateTitles(input, _csrf, signal) {
      const binding = previews.consume("demo", input.approval, Date.now());
      verifyTitleScope(binding.query, input);
      const source = await rebuildPreview(binding.query);
      binding.verify(source.preview, Date.now());
      const output = { suggestions: source.preview.packet.sessions.slice(0, 40).map((s) => {
        const context = [s.project, s.tools[0]?.name, s.category].find((name) => name && /^[\p{L} &'-]{1,36}$/u.test(name));
        return { handle: s.handle, title: context ? `Work with ${context}` : "Review ongoing work",
          summary: `Active for {${s.durationFactId}} in this session.` };
      }) };
      const { digestJson } = await import("../../shared/aiPreview.ts");
      const run = briefRun(source, { id: crypto.randomUUID(), providerVersion: "synthetic-1.0", effort: demoPreference.effort,
        status: "ok", errorCode: null, outputHash: await digestJson(output), latencyMs: 0, createdAt: new Date().toISOString() });
      signal?.throwIfAborted();
      const rows = titleRows(source, output, run.id);
      policy = setInspectorPreference(policy, source.preview, input.approval.remember, run.createdAt).policy;
      for (const row of rows) suggestions.set(row.id, row);
      runs.unshift(run);
      return titleResults(forDay(input), source.targets, true);
    },
    async reviewTitles(raw) {
      const input = titleReviewSchema.parse(raw);
      const { deviceId, date } = input;
      const source = await rebuildPreview({ deviceId, date, feature: "session-titles", expectedRevision: policy.policyRevision });
      const { accepted, dismissed } = selectTitles(input, forDay(input), source.targets);
      const changed = accepted.length + dismissed.length;
      if (!changed) throw new DayspliceApiError("The selected work changed. Refresh the suggestions.", 409, "suggestion-stale");
      const first = accepted[0]?.suggestion;
      if (first) {
        const { after } = planTitleBlocks(accepted, workBlocks, DEMO_NOW_ISO, () => `blk-${crypto.randomUUID()}`);
        const ids = after.map((block) => block.id);
        recordDemoCommit({ deviceId, operation: "accept-ai-suggestions", nextEntries: entries, nextHidden: hiddenSpans,
          nextWorkBlocks: [...workBlocks.filter((b) => !ids.includes(b.id)), ...after], sourceSuggestionId: first.id,
          entry: null, hiddenSpan: null, affectedEntryIds: [], affectedHiddenSpanIds: [], affectedWorkBlockIds: ids, pushUndo: true });
      }
      for (const row of [...dismissed, ...accepted.map((item) => item.suggestion)]) suggestions.set(row.id, row);
      return titleResults(forDay(input), source.targets, true, changed);
    },
    async readBrief({ deviceId, date }) {
      const source = await rebuildPreview({ deviceId, date, feature: "daily-brief", expectedRevision: policy.policyRevision });
      return savedBrief(briefs.get(JSON.stringify(source.key)) ?? null, source, true);
    },
    async generateBrief(input, _csrf, signal) {
      const binding = previews.consume("demo", input.approval, Date.now());
      verifyBriefScope(binding.query, input);
      const approvedRevision = revision;
      const source = await rebuildPreview(binding.query);
      const { preview } = source;
      binding.verify(preview, Date.now());
      const { sessions, facts } = preview.packet;
      const duration = new Map(facts.map((f) => [f.id, f.durationMs ?? 0]));
      const longest = [...sessions].sort((a, b) => (duration.get(b.durationFactId) ?? 0) - (duration.get(a.durationFactId) ?? 0));
      const first = longest[0];
      if (!first) throw new Error("There are no included sessions for this day.");
      const seen = new Set<string>();
      const highlights = longest.flatMap((s) => {
        const subject = [s.project, s.label, s.tools[0]?.name, s.category].find((value) =>
          value && /^[\p{L} &'-]+$/u.test(value) && value.length < 60 && !seen.has(value));
        if (!subject && s !== first) return [];
        if (subject) seen.add(subject);
        const text = subject ? `${subject}: {${s.durationFactId}} of active time.` : `Longest session: {${s.durationFactId}}.`;
        return [{ text, citations: [s.handle] }];
      }).slice(0, input.style.length === "short" ? 1 : 3);
      const distractions = sessions.flatMap((s) => {
        const fact = facts.find((f) => f.label === `${s.handle} distractions`);
        return fact ? [{ text: `Brief interruptions: {${fact.id}}.`, citations: [s.handle] }] : [];
      }).slice(0, 2);
      const followUp = longest.find((s) => !highlights.some((h) => h.citations.includes(s.handle))) ?? first;
      const brief = aiBriefV1Schema.parse({ highlights, distractions,
        nextFocus: [{ text: "Review the work from this session before continuing.", citations: [followUp.handle] }], blockerSources: [] });
      const { digestJson } = await import("../../shared/aiPreview.ts");
      const run = briefRun(source, { id: crypto.randomUUID(), providerVersion: "synthetic-1.0", effort: demoPreference.effort,
        status: "ok", errorCode: null, outputHash: await digestJson(brief), latencyMs: 0, createdAt: new Date().toISOString() });
      signal?.throwIfAborted();
      binding.verify(preview, Date.now());
      if (revision !== approvedRevision || preview.model !== demoPreference.model) throw new AiPolicyConflict("packet-changed");
      const artifact = makeBrief(source, brief, run);
      policy = setInspectorPreference(policy, preview, input.approval.remember, run.createdAt).policy;
      briefs.set(JSON.stringify(source.key), artifact);
      runs.unshift(run);
      return savedBrief(artifact, source, true);
    },
    async getAiPolicy() { return policyResponse(structuredClone(policy)); },
    async putAiPolicy(input) {
      const result = revisePolicy(policy, input, new Date().toISOString());
      policy = result.policy;
      return structuredClone(result);
    },
    async previewAiPacket(input) {
      const query = aiPacketPreviewRequestV1Schema.parse(input);
      const { preview } = await rebuildPreview(query);
      previews.register("demo", query, preview);
      return preview;
    },
    async verifyAiPacket(input) {
      const request = verifyAiPacketRequestV1Schema.parse(input);
      const receipt = previews.consume("demo", request, Date.now());
      const { preview } = await rebuildPreview(receipt.query);
      receipt.verify(preview, Date.now());
      const result = setInspectorPreference(policy, preview, request.remember, new Date().toISOString());
      policy = result.policy;
      return structuredClone(result);
    },
    async getAiRuns() { return { contractVersion: CONTRACT_VERSION, totalCount: runs.length, runs: structuredClone(runs) }; },
    async clearAiRuns() {
      const removedCount = runs.length;
      runs = [];
      return { contractVersion: CONTRACT_VERSION, removedCount };
    },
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

    async getWatcherEvidence(input) {
      const query = watcherEvidenceQuerySchema.parse(input);
      const { reconstructed, device, coverage } = computeDemoTimeline({ kind: "half-open-range", ...query });
      const sources = reconstructed.spans.flatMap((span) => span.kind === "idle" ? [] : span.sources);
      const unique = [...new Map(sources.map((source) => [source.eventId, source])).values()];
      const limited = unique.length > MAX_EVIDENCE_EVENTS;
      const buckets = [];
      if (device.windowBucketId) {
        buckets.push({
          bucketId: device.windowBucketId, client: "Window", type: "currentwindow",
          status: limited ? "partial" : "ok", withheld: false,
          events: unique.slice(0, MAX_EVIDENCE_EVENTS).map((source) => ({
            id: source.eventId, start: source.originalStart, end: source.originalEnd,
            role: "contributing", data: { app: source.app, title: source.title },
          })),
        });
      }
      if (sources.length > 0) {
        buckets.push({
          bucketId: "demo-notebook", client: "Notebook", type: "notebook.page", status: "ok", withheld: false,
          events: [{ id: "demo-1", start: toUtcIso(query.start), end: toUtcIso(query.end), role: "overlapping",
            data: { workspace: "Design studio", page: "Sketchbook", tools: ["Pencil", "Ink"], version: { draft: true, number: 2 } } }],
        });
      }
      return watcherEvidenceSchema.parse({ contractVersion: CONTRACT_VERSION, query, incomplete: limited || coverage.truncated, buckets });
    },

    async getDeviceActivity(): Promise<DeviceActivityResponseV1> {
      throw new DayspliceApiError(
        "Raw activity reads are not supported in synthetic demo mode; use getTimeline.",
        400,
        "invalid-request",
      );
    },

    async getTimeline(query: TimelineQueryV1): Promise<TimelineResponseV1> {
      const { device, reconstructed, state, responseQuery, coverage } = computeDemoTimeline(query);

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
        ...coverage,
        spans: reconstructed.spans,
        totals: reconstructed.totals,
      });
    },

    getSession: buildDemoSession,
    establishSession: buildDemoSession,

    async getEditedTimeline(query: TimelineQueryV1): Promise<EditedTimelineResponseV1> {
      const { device, reconstructed, state, responseQuery, coverage } = computeDemoTimeline(query);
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

      const deviceWorkBlocks = workBlocks
        .filter(
          (block) =>
            block.deviceId === device.deviceId &&
            Date.parse(block.start) < rangeEndMs &&
            Date.parse(block.end) > rangeStartMs,
        )
        .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));

      const edited = reconstructEditedTimeline({
        deviceId: device.deviceId,
        observed: reconstructed,
        entries: deviceEntries,
        hiddenSpans: deviceHidden,
        fieldOverrides: deviceOverrides,
        workBlocks: deviceWorkBlocks,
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
        ...coverage,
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
          workBlocks: deviceWorkBlocks,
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
      const { device, reconstructed, state, responseQuery, coverage } = computeDemoTimeline(
        query.timelineQuery,
      );
      const deviceEntries = entries.filter((item) => item.deviceId === device.deviceId);
      const deviceHidden = hiddenSpans.filter((item) => item.deviceId === device.deviceId);
      const deviceOverrides = fieldOverrides.filter((item) => item.deviceId === device.deviceId);
      const deviceWorkBlocks = workBlocks.filter((item) => item.deviceId === device.deviceId);
      const edited = reconstructEditedTimeline({
        deviceId: device.deviceId,
        observed: reconstructed,
        entries: deviceEntries,
        hiddenSpans: deviceHidden,
        fieldOverrides: deviceOverrides,
        workBlocks: deviceWorkBlocks,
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
        workBlocks: deviceWorkBlocks,
      });

      return parseReportSummaryResponseV1({
        contractVersion: CONTRACT_VERSION,
        basis: report.basis,
        reportingTimeZone: report.reportingTimeZone,
        device,
        query: responseQuery,
        range: report.range,
        state,
        ...coverage,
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
        ...(report.hiddenCoverage.length > 0 ? { hiddenCoverage: report.hiddenCoverage } : {}),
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
          if (request.entryId === undefined) {
            const hiddenBlock = workBlocks.find(
              (item) =>
                item.id === request.hiddenSpanId &&
                item.deviceId === request.deviceId &&
                item.hidden,
            );
            if (hiddenBlock !== undefined) {
              const nowIso = nextDemoNowIso();
              const updatedBlock: CapturedWorkBlock = {
                ...hiddenBlock,
                hidden: false,
                updatedAt: nowIso,
              };
              return recordDemoCommit({
                operation: "restore-span",
                deviceId: request.deviceId,
                nextEntries: entries,
                nextHidden: hiddenSpans,
                nextWorkBlocks: workBlocks.map((item) =>
                  item.id === updatedBlock.id ? updatedBlock : item,
                ),
                entry: null,
                hiddenSpan: null,
                workBlock: updatedBlock,
                affectedEntryIds: [],
                affectedHiddenSpanIds: [],
                affectedWorkBlockIds: [updatedBlock.id],
                pushUndo: true,
              });
            }
          }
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

      corrections.set(revision + 1, directChoices(plan.resultOverride, request.project?.mode === "manual", request.category?.mode === "manual"));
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

    async batchAssign(rawRequest: BatchAssignRequestV1): Promise<EditMutationResponseV1> {
      const request = parseDemoRequest(
        batchAssignRequestV1Schema,
        rawRequest,
        "Invalid batch assignment payload.",
      );
      assertExpectedRevision(request.expectedRevision);
      const entryUpdates = request.entryUpdates ?? [];
      const pinSpec = request.pinWorkBlock;
      const updateBlockSpec = request.updateWorkBlock;
      if (
        request.ranges.length === 0 &&
        entryUpdates.length === 0 &&
        pinSpec === undefined &&
        updateBlockSpec === undefined
      ) {
        throw new DayspliceApiError(
          "Batch assignment requires at least one range, entry update, or pinned Work Block.",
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

      let pinnedBlock: CapturedWorkBlock | null = null;
      if (pinSpec !== undefined) {
        const pinStart = toUtcIso(pinSpec.start);
        const pinEnd = toUtcIso(pinSpec.end);
        if (Date.parse(pinEnd) <= Date.parse(pinStart)) {
          throw new DayspliceApiError("Work Block end must be after start.", 400, "invalid-request");
        }
        const conflicts = findConflictingWorkBlocks(workBlocks, request.deviceId, pinStart, pinEnd);
        if (conflicts.length > 0) {
          throw new DayspliceApiError(
            "Pinned Work Block overlaps an existing Work Block.",
            409,
            "entry-conflict",
            conflicts.map((b) => ({
              entryId: b.id,
              label: b.label.trim().length > 0 ? b.label.trim() : "Work Block",
              start: b.start,
              end: b.end,
            })),
          );
        }
        const projectMode = pinSpec.projectMode ?? "inherit";
        const categoryMode = pinSpec.categoryMode ?? "inherit";
        if (projectMode === "manual") assertValidDemoProjectId(pinSpec.projectId ?? null);
        if (categoryMode === "manual") assertValidDemoCategoryId(pinSpec.categoryId ?? null);
        pinnedBlock = {
          id: nextId("demo-blk"),
          deviceId: request.deviceId,
          label: (pinSpec.label ?? "").trim(),
          note: "",
          start: pinStart,
          end: pinEnd,
          projectMode,
          projectId: projectMode === "manual" ? (pinSpec.projectId ?? null) : null,
          categoryMode,
          categoryId: categoryMode === "manual" ? (pinSpec.categoryId ?? null) : null,
          hidden: false,
          evidenceFingerprint: pinSpec.evidenceFingerprint ?? null,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
      }

      let updatedBlock: CapturedWorkBlock | null = null;
      if (updateBlockSpec !== undefined) {
        const existingBlock = workBlocks.find(
          (item) => item.id === updateBlockSpec.blockId && item.deviceId === request.deviceId,
        );
        if (existingBlock === undefined) {
          throw new DayspliceApiError("Work Block was not found on this device.", 404, "not-found");
        }
        const nextProjectMode = updateBlockSpec.projectMode ?? existingBlock.projectMode;
        const nextCategoryMode = updateBlockSpec.categoryMode ?? existingBlock.categoryMode;
        assertValidDemoWorkBlockModeIds(
          nextProjectMode,
          updateBlockSpec.projectId,
          nextCategoryMode,
          updateBlockSpec.categoryId,
        );
        const rawProjectId =
          updateBlockSpec.projectId !== undefined
            ? updateBlockSpec.projectId
            : existingBlock.projectId;
        const rawCategoryId =
          updateBlockSpec.categoryId !== undefined
            ? updateBlockSpec.categoryId
            : existingBlock.categoryId;
        if (nextProjectMode === "manual") assertValidDemoProjectId(rawProjectId);
        if (nextCategoryMode === "manual") assertValidDemoCategoryId(rawCategoryId);
        updatedBlock = {
          ...existingBlock,
          projectMode: nextProjectMode,
          projectId: nextProjectMode === "manual" ? rawProjectId : null,
          categoryMode: nextCategoryMode,
          categoryId: nextCategoryMode === "manual" ? rawCategoryId : null,
          evidenceFingerprint:
            updateBlockSpec.evidenceFingerprint !== undefined
              ? updateBlockSpec.evidenceFingerprint
              : existingBlock.evidenceFingerprint,
          updatedAt: nowIso,
        };
      }

      let workingDeviceOverrides = fieldOverrides.filter(
        (item) => item.deviceId === request.deviceId,
      );
      let lastResultOverride: (typeof fieldOverrides)[number] | null = null;

      if (pinnedBlock !== null) {
        workingDeviceOverrides = clearDemoIntervalOverrides(
          request.deviceId,
          pinnedBlock.start,
          pinnedBlock.end,
          pinSpec?.clearIntervalOverrides,
          nowIso,
          workingDeviceOverrides,
        );
      } else if (updatedBlock !== null) {
        workingDeviceOverrides = clearDemoIntervalOverrides(
          request.deviceId,
          updatedBlock.start,
          updatedBlock.end,
          updateBlockSpec?.clearIntervalOverrides,
          nowIso,
          workingDeviceOverrides,
        );
      }

      const batchChoices: DirectChoice[] = [];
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
          batchChoices.push(...directChoices(plan.resultOverride, range.project?.mode === "manual", range.category?.mode === "manual"));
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

      const resultBlock = pinnedBlock ?? updatedBlock;
      const nextWorkBlocksForBatch =
        pinnedBlock !== null
          ? [...workBlocks, pinnedBlock]
          : updatedBlock !== null
            ? workBlocks.map((item) => (item.id === updatedBlock.id ? updatedBlock : item))
            : undefined;

      corrections.set(revision + 1, batchChoices);
      return recordDemoCommit({
        operation: "batch-assign",
        deviceId: request.deviceId,
        nextEntries,
        nextHidden: hiddenSpans,
        nextFieldOverrides: nextOverrides,
        ...(nextWorkBlocksForBatch !== undefined ? { nextWorkBlocks: nextWorkBlocksForBatch } : {}),
        entry: firstUpdatedEntry,
        hiddenSpan: null,
        fieldOverride: lastResultOverride,
        ...(resultBlock !== null ? { workBlock: resultBlock, affectedWorkBlockIds: [resultBlock.id] } : {}),
        affectedEntryIds,
        affectedHiddenSpanIds: [],
        pushUndo: true,
      });
    },

    async createWorkBlock(rawRequest: CreateWorkBlockRequestV1): Promise<EditMutationResponseV1> {
      const request = parseDemoRequest(
        createWorkBlockRequestV1Schema,
        rawRequest,
        "Invalid Work Block creation payload.",
      );
      assertExpectedRevision(request.expectedRevision);
      const startIso = toUtcIso(request.start);
      const endIso = toUtcIso(request.end);
      const conflicts = findConflictingWorkBlocks(workBlocks, request.deviceId, startIso, endIso);
      if (conflicts.length > 0) {
        throw new DayspliceApiError(
          "Work Block overlaps an existing Work Block.",
          409,
          "entry-conflict",
          conflicts.map((b) => ({
            entryId: b.id,
            label: b.label.trim().length > 0 ? b.label.trim() : "Work Block",
            start: b.start,
            end: b.end,
          })),
        );
      }
      const projectMode = request.projectMode;
      const categoryMode = request.categoryMode;
      if (projectMode === "manual") assertValidDemoProjectId(request.projectId);
      if (categoryMode === "manual") assertValidDemoCategoryId(request.categoryId);

      const nowIso = nextDemoNowIso();
      const clearedDeviceOverrides = clearDemoIntervalOverrides(
        request.deviceId,
        startIso,
        endIso,
        request.clearIntervalOverrides,
        nowIso,
        fieldOverrides.filter((item) => item.deviceId === request.deviceId),
      );
      const nextOverrides = [
        ...fieldOverrides.filter((item) => item.deviceId !== request.deviceId),
        ...clearedDeviceOverrides,
      ];

      const block: CapturedWorkBlock = {
        id: nextId("demo-blk"),
        deviceId: request.deviceId,
        label: request.label.trim(),
        note: request.note,
        start: startIso,
        end: endIso,
        projectMode,
        projectId: projectMode === "manual" ? request.projectId : null,
        categoryMode,
        categoryId: categoryMode === "manual" ? request.categoryId : null,
        hidden: request.hidden,
        evidenceFingerprint: request.evidenceFingerprint ?? null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      return recordDemoCommit({
        operation: "create-work-block",
        deviceId: request.deviceId,
        nextEntries: entries,
        nextHidden: hiddenSpans,
        nextFieldOverrides: nextOverrides,
        nextWorkBlocks: [...workBlocks, block],
        entry: null,
        hiddenSpan: null,
        workBlock: block,
        affectedEntryIds: [],
        affectedHiddenSpanIds: [],
        affectedWorkBlockIds: [block.id],
        pushUndo: true,
      });
    },

    async updateWorkBlock(
      blockId: string,
      rawRequest: UpdateWorkBlockRequestV1,
    ): Promise<EditMutationResponseV1> {
      const request = parseDemoRequest(
        updateWorkBlockRequestV1Schema,
        rawRequest,
        "Invalid Work Block update payload.",
      );
      assertExpectedRevision(request.expectedRevision);
      const existing = workBlocks.find((item) => item.id === blockId);
      if (existing === undefined) {
        throw new DayspliceApiError("Work Block was not found.", 404, "not-found");
      }
      const nextStart = request.start !== undefined ? toUtcIso(request.start) : existing.start;
      const nextEnd = request.end !== undefined ? toUtcIso(request.end) : existing.end;
      const conflicts = findConflictingWorkBlocks(
        workBlocks,
        existing.deviceId,
        nextStart,
        nextEnd,
        existing.id,
      );
      if (conflicts.length > 0) {
        throw new DayspliceApiError(
          "Work Block overlaps an existing Work Block.",
          409,
          "entry-conflict",
          conflicts.map((b) => ({
            entryId: b.id,
            label: b.label.trim().length > 0 ? b.label.trim() : "Work Block",
            start: b.start,
            end: b.end,
          })),
        );
      }
      const nextProjectMode = request.projectMode ?? existing.projectMode;
      const nextCategoryMode = request.categoryMode ?? existing.categoryMode;
      assertValidDemoWorkBlockModeIds(
        nextProjectMode,
        request.projectId,
        nextCategoryMode,
        request.categoryId,
      );
      const rawProjectId =
        request.projectId !== undefined ? request.projectId : existing.projectId;
      const rawCategoryId =
        request.categoryId !== undefined ? request.categoryId : existing.categoryId;
      if (nextProjectMode === "manual") assertValidDemoProjectId(rawProjectId);
      if (nextCategoryMode === "manual") assertValidDemoCategoryId(rawCategoryId);

      const nowIso = nextDemoNowIso();
      const clearedDeviceOverrides = clearDemoIntervalOverrides(
        existing.deviceId,
        nextStart,
        nextEnd,
        request.clearIntervalOverrides,
        nowIso,
        fieldOverrides.filter((item) => item.deviceId === existing.deviceId),
      );
      const nextOverrides = [
        ...fieldOverrides.filter((item) => item.deviceId !== existing.deviceId),
        ...clearedDeviceOverrides,
      ];

      const boundsChanged = nextStart !== existing.start || nextEnd !== existing.end;
      const updated: CapturedWorkBlock = {
        ...existing,
        label: request.label !== undefined ? request.label.trim() : existing.label,
        note: request.note !== undefined ? request.note : existing.note,
        start: nextStart,
        end: nextEnd,
        projectMode: nextProjectMode,
        projectId: nextProjectMode === "manual" ? rawProjectId : null,
        categoryMode: nextCategoryMode,
        categoryId: nextCategoryMode === "manual" ? rawCategoryId : null,
        hidden: request.hidden !== undefined ? request.hidden : existing.hidden,
        evidenceFingerprint:
          request.evidenceFingerprint !== undefined
            ? request.evidenceFingerprint
            : boundsChanged
              ? null
              : existing.evidenceFingerprint,
        updatedAt: nowIso,
      };
      return recordDemoCommit({
        operation: "update-work-block",
        deviceId: existing.deviceId,
        nextEntries: entries,
        nextHidden: hiddenSpans,
        nextFieldOverrides: nextOverrides,
        nextWorkBlocks: workBlocks.map((item) => (item.id === updated.id ? updated : item)),
        entry: null,
        hiddenSpan: null,
        workBlock: updated,
        affectedEntryIds: [],
        affectedHiddenSpanIds: [],
        affectedWorkBlockIds: [updated.id],
        pushUndo: true,
      });
    },

    async deleteWorkBlock(
      blockId: string,
      rawRequest: DeleteWorkBlockRequestV1,
    ): Promise<EditMutationResponseV1> {
      const request = parseDemoRequest(
        deleteWorkBlockRequestV1Schema,
        rawRequest,
        "Invalid Work Block delete payload.",
      );
      assertExpectedRevision(request.expectedRevision);
      const existing = workBlocks.find((item) => item.id === blockId);
      if (existing === undefined) {
        throw new DayspliceApiError("Work Block was not found.", 404, "not-found");
      }
      return recordDemoCommit({
        operation: "delete-work-block",
        deviceId: existing.deviceId,
        nextEntries: entries,
        nextHidden: hiddenSpans,
        nextWorkBlocks: workBlocks.filter((item) => item.id !== existing.id),
        entry: null,
        hiddenSpan: null,
        workBlock: null,
        affectedEntryIds: [],
        affectedHiddenSpanIds: [],
        affectedWorkBlockIds: [existing.id],
        pushUndo: true,
      });
    },

    async splitWorkBlock(
      blockId: string,
      rawRequest: SplitWorkBlockRequestV1,
    ): Promise<EditMutationResponseV1> {
      const request = parseDemoRequest(
        splitWorkBlockRequestV1Schema,
        rawRequest,
        "Invalid Work Block split payload.",
      );
      assertExpectedRevision(request.expectedRevision);
      const existing = workBlocks.find((item) => item.id === blockId);
      if (existing === undefined) {
        throw new DayspliceApiError("Work Block was not found.", 404, "not-found");
      }
      const check = validateSplitWorkBlock(existing, request.splitAt);
      if (!check.ok) {
        throw new DayspliceApiError(check.message, 400, "invalid-request");
      }
      const nowIso = nextDemoNowIso();
      const first: CapturedWorkBlock = {
        ...existing,
        end: check.splitAtIso,
        evidenceFingerprint:
          request.firstFingerprint !== undefined ? request.firstFingerprint : null,
        updatedAt: nowIso,
      };
      const second: CapturedWorkBlock = {
        id: nextId("demo-blk"),
        deviceId: existing.deviceId,
        label: request.secondLabel !== undefined ? request.secondLabel.trim() : existing.label,
        note: request.secondNote !== undefined ? request.secondNote : existing.note,
        start: check.splitAtIso,
        end: existing.end,
        projectMode: existing.projectMode,
        projectId: existing.projectId,
        categoryMode: existing.categoryMode,
        categoryId: existing.categoryId,
        hidden: existing.hidden,
        evidenceFingerprint:
          request.secondFingerprint !== undefined ? request.secondFingerprint : null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      return recordDemoCommit({
        operation: "split-work-block",
        deviceId: existing.deviceId,
        nextEntries: entries,
        nextHidden: hiddenSpans,
        nextWorkBlocks: [
          ...workBlocks.filter((item) => item.id !== existing.id),
          first,
          second,
        ],
        entry: null,
        hiddenSpan: null,
        workBlock: first,
        affectedEntryIds: [],
        affectedHiddenSpanIds: [],
        affectedWorkBlockIds: [first.id, second.id],
        pushUndo: true,
      });
    },

    async mergeWorkBlocks(rawRequest: MergeWorkBlocksRequestV1): Promise<EditMutationResponseV1> {
      const request = parseDemoRequest(
        mergeWorkBlocksRequestV1Schema,
        rawRequest,
        "Invalid Work Block merge payload.",
      );
      assertExpectedRevision(request.expectedRevision);
      const first = workBlocks.find(
        (item) => item.id === request.firstBlockId && item.deviceId === request.deviceId,
      );
      const second = workBlocks.find(
        (item) => item.id === request.secondBlockId && item.deviceId === request.deviceId,
      );
      if (first === undefined || second === undefined) {
        throw new DayspliceApiError("Work Block was not found on this device.", 404, "not-found");
      }
      const check = checkWorkBlockMergeEligibility(
        first,
        second,
        workBlocks.filter((item) => item.deviceId === request.deviceId),
      );
      if (!check.ok) {
        throw new DayspliceApiError(
          check.reasons[0] ?? "Work Blocks cannot be merged.",
          400,
          "invalid-request",
        );
      }
      if (request.note === undefined && check.combinedNoteExceedsLimit) {
        throw new DayspliceApiError(
          `Combined private notes (${String(check.combinedNoteLength)} characters) exceed the 4000-character limit. Provide an explicit merged note.`,
          400,
          "invalid-request",
        );
      }
      if (request.hidden === undefined && check.hiddenDiffers) {
        throw new DayspliceApiError(
          "Work Blocks have different visibility states (one hidden, one visible). Provide an explicit hidden value when merging.",
          400,
          "invalid-request",
        );
      }
      const projectMode = request.projectMode ?? check.earlier.projectMode;
      const categoryMode = request.categoryMode ?? check.earlier.categoryMode;
      assertValidDemoWorkBlockModeIds(
        projectMode,
        request.projectId,
        categoryMode,
        request.categoryId,
      );
      const projectId =
        projectMode === "manual"
          ? request.projectId !== undefined
            ? request.projectId
            : check.earlier.projectId
          : null;
      const categoryId =
        categoryMode === "manual"
          ? request.categoryId !== undefined
            ? request.categoryId
            : check.earlier.categoryId
          : null;
      if (projectMode === "manual") assertValidDemoProjectId(projectId);
      if (categoryMode === "manual") assertValidDemoCategoryId(categoryId);

      const nowIso = nextDemoNowIso();
      const merged: CapturedWorkBlock = {
        ...check.earlier,
        label: request.label !== undefined ? request.label.trim() : check.suggestedLabel,
        note: request.note !== undefined ? request.note : check.suggestedNote,
        start: check.mergedStart,
        end: check.mergedEnd,
        projectMode,
        projectId,
        categoryMode,
        categoryId,
        hidden: request.hidden !== undefined ? request.hidden : check.earlier.hidden,
        evidenceFingerprint:
          request.evidenceFingerprint !== undefined ? request.evidenceFingerprint : null,
        updatedAt: nowIso,
      };
      return recordDemoCommit({
        operation: "merge-work-blocks",
        deviceId: request.deviceId,
        nextEntries: entries,
        nextHidden: hiddenSpans,
        nextWorkBlocks: [
          ...workBlocks.filter((item) => item.id !== check.earlier.id && item.id !== check.later.id),
          merged,
        ],
        entry: null,
        hiddenSpan: null,
        workBlock: merged,
        affectedEntryIds: [],
        affectedHiddenSpanIds: [],
        affectedWorkBlockIds: [check.earlier.id, check.later.id],
        pushUndo: true,
      });
    },

    async convertWorkBlockToEntry(
      blockId: string,
      rawRequest: ConvertWorkBlockToEntryRequestV1,
    ): Promise<EditMutationResponseV1> {
      const request = parseDemoRequest(
        convertWorkBlockToEntryRequestV1Schema,
        rawRequest,
        "Invalid Work Block conversion payload.",
      );
      assertExpectedRevision(request.expectedRevision);
      const existing = workBlocks.find((item) => item.id === blockId);
      if (existing === undefined) {
        throw new DayspliceApiError("Work Block was not found.", 404, "not-found");
      }
      const trimmedLabel = request.label.trim();
      if (trimmedLabel.length === 0) {
        throw new DayspliceApiError("Entry label is required.", 400, "invalid-request");
      }
      const projectId =
        request.projectId !== undefined
          ? request.projectId
          : existing.projectMode === "manual"
            ? existing.projectId
            : null;
      const categoryId =
        request.categoryId !== undefined
          ? request.categoryId
          : existing.categoryMode === "manual"
            ? existing.categoryId
            : null;
      assertValidDemoProjectId(projectId);
      assertValidDemoCategoryId(categoryId);

      const resolved = resolveDemoConflicts(
        existing.deviceId,
        existing.start,
        existing.end,
        request.conflictResolution ?? "reject",
      );
      const nowIso = nextDemoNowIso();
      const entry: SavedTimelineEntry = {
        id: nextId("demo-entry"),
        deviceId: existing.deviceId,
        kind: "manual",
        label: trimmedLabel,
        note: request.note !== undefined ? request.note : existing.note,
        start: existing.start,
        end: existing.end,
        projectId,
        categoryId,
        hiddenSpanId: null,
        sourceAnchors: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      return recordDemoCommit({
        operation: "convert-work-block-to-entry",
        deviceId: existing.deviceId,
        nextEntries: [...resolved.nextEntries, entry],
        nextHidden: resolved.nextHidden,
        nextWorkBlocks: workBlocks.filter((item) => item.id !== existing.id),
        entry,
        hiddenSpan: null,
        workBlock: null,
        affectedEntryIds: [...resolved.affectedEntryIds, entry.id],
        affectedHiddenSpanIds: resolved.unlinkedHiddenIds,
        affectedWorkBlockIds: [existing.id],
        pushUndo: true,
      });
    },

    async repairCorrectionsToWorkBlocks(
      rawRequest: RepairCorrectionsToWorkBlocksRequestV1,
    ): Promise<EditMutationResponseV1> {
      const request = parseDemoRequest(
        repairCorrectionsToWorkBlocksRequestV1Schema,
        rawRequest,
        "Invalid legacy correction repair payload.",
      );
      assertExpectedRevision(request.expectedRevision);
      const nowIso = nextDemoNowIso();
      const removeEntryIds = new Set<string>();
      const removeHiddenIds = new Set<string>();
      const createdBlocks: CapturedWorkBlock[] = [];
      for (const id of request.correctionIds) {
        const entry = entries.find((item) => item.id === id && item.deviceId === request.deviceId);
        if (entry === undefined || entry.kind !== "correction" || entry.hiddenSpanId === null) {
          throw new DayspliceApiError("Correction entry cannot be repaired.", 400, "invalid-request");
        }
        const hidden = hiddenSpans.find(
          (item) => item.id === entry.hiddenSpanId && item.deviceId === request.deviceId,
        );
        if (
          hidden === undefined ||
          Date.parse(hidden.start) !== Date.parse(entry.start) ||
          Date.parse(hidden.end) !== Date.parse(entry.end)
        ) {
          throw new DayspliceApiError("Correction bounds do not match hidden span.", 400, "invalid-request");
        }
        if (entry.sourceAnchors.length === 0) {
          throw new DayspliceApiError(
            "Correction has no captured source anchors and cannot be repaired safely.",
            400,
            "invalid-request",
          );
        }
        const observed = computeDemoTimeline({
          kind: "half-open-range",
          deviceId: request.deviceId,
          start: entry.start,
          end: entry.end,
        }).reconstructed;
        const verified = findRepairableLegacyCorrections({
          deviceId: request.deviceId,
          entries: [entry],
          hiddenSpans,
          observed,
          existingWorkBlocks: [...workBlocks, ...createdBlocks],
        });
        if (verified.length !== 1) {
          throw new DayspliceApiError(
            "Correction no longer matches Observed evidence or overlaps a Work Block.",
            400,
            "invalid-request",
          );
        }
        const fingerprint = computeEvidenceFingerprintForRange(
          observed.spans,
          parseIsoInstantMs(entry.start),
          parseIsoInstantMs(entry.end),
        );
        const hasProject = entry.projectId !== undefined && entry.projectId !== null;
        const hasCategory = entry.categoryId !== undefined && entry.categoryId !== null;
        createdBlocks.push({
          id: nextId("demo-blk"),
          deviceId: request.deviceId,
          label: entry.label.trim(),
          note: entry.note,
          start: entry.start,
          end: entry.end,
          projectMode: hasProject ? "manual" : "inherit",
          projectId: hasProject ? (entry.projectId ?? null) : null,
          categoryMode: hasCategory ? "manual" : "inherit",
          categoryId: hasCategory ? (entry.categoryId ?? null) : null,
          hidden: false,
          evidenceFingerprint: fingerprint,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        removeEntryIds.add(entry.id);
        removeHiddenIds.add(hidden.id);
      }
      return recordDemoCommit({
        operation: "repair-corrections-to-work-blocks",
        deviceId: request.deviceId,
        nextEntries: entries.filter((item) => !removeEntryIds.has(item.id)),
        nextHidden: hiddenSpans.filter((item) => !removeHiddenIds.has(item.id)),
        nextWorkBlocks: [...workBlocks, ...createdBlocks],
        entry: null,
        hiddenSpan: null,
        workBlock: createdBlocks[0] ?? null,
        affectedEntryIds: [...removeEntryIds],
        affectedHiddenSpanIds: [...removeHiddenIds],
        affectedWorkBlockIds: createdBlocks.map((item) => item.id),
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
        workBlocks: workBlocks.filter((b) => b.deviceId === device.deviceId),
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
      corrections.delete(previous.appliedRevision);
      autoRuns = autoRuns.map((r) => previous.autoRuns.find((old) => old.id === r.id) ??
        (r.status === "applied" ? { ...r, status: "undone", items: r.items.map((i) => ({ ...i, reverted: true })) } : r));
      return recordDemoCommit({
        operation: "undo",
        deviceId: null,
        nextEntries: [...previous.entries],
        nextHidden: [...previous.hiddenSpans],
        nextProjects: [...previous.projects],
        nextCategories: [...previous.categories],
        nextFieldOverrides: [...previous.fieldOverrides],
        nextWorkBlocks: [...previous.workBlocks],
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

    async getSettings(): Promise<SettingsResponseV1> {
      return buildDemoSettingsResponse();
    },

    async updateSettings(rawRequest: PatchSettingsRequestV1): Promise<SettingsResponseV1> {
      const parsed = patchSettingsRequestV1Schema.safeParse(rawRequest);
      if (!parsed.success) {
        throw new DayspliceApiError(
          getPatchSettingsValidationMessage(parsed.error, "Invalid settings update payload."),
          400,
          "invalid-request",
        );
      }
      const request = parsed.data;
      demoSettings = {
        icons: {
          enabled: request.icons?.enabled ?? demoSettings.icons.enabled,
          fetchOnline: request.icons?.fetchOnline ?? demoSettings.icons.fetchOnline,
          source: request.icons?.source ?? demoSettings.icons.source,
        },
        review: {
          foldGapsUnderSeconds:
            request.review?.foldGapsUnderSeconds ?? demoSettings.review.foldGapsUnderSeconds,
        },
      };
      return buildDemoSettingsResponse();
    },

    async getIconCacheStatus(): Promise<IconCacheStatusResponseV1> {
      return buildDemoIconCacheStatus();
    },

    async refreshIconCache(
      rawRequest: IconCacheRefreshRequestV1,
    ): Promise<IconCacheRefreshResponseV1> {
      const request = parseDemoRequest(
        iconCacheRefreshRequestV1Schema,
        rawRequest,
        "Invalid icon cache refresh payload.",
      );
      const refreshedCount = demoSettings.icons.enabled
        ? request.scope === "all"
          ? Math.max(demoIconCache.entryCount, 9)
          : 1
        : 0;
      const skippedCount = demoSettings.icons.enabled ? 0 : Math.max(demoIconCache.entryCount, 1);
      demoIconCache = {
        cacheVersion: demoIconCache.cacheVersion + 1,
        entryCount: demoSettings.icons.enabled ? Math.max(demoIconCache.entryCount, 9) : demoIconCache.entryCount,
        negativeEntryCount: 0,
        totalBytes: demoSettings.icons.enabled ? Math.max(demoIconCache.totalBytes, 18_432) : demoIconCache.totalBytes,
        lastRefreshedAt: new Date().toISOString(),
      };
      return parseIconCacheRefreshResponseV1({
        contractVersion: CONTRACT_VERSION,
        scope: request.scope,
        refreshedCount,
        failedCount: 0,
        skippedCount,
        status: buildDemoIconCacheStatus(),
      });
    },

    async clearIconCache(): Promise<IconCacheClearResponseV1> {
      const removedCount = demoIconCache.entryCount;
      demoIconCache = {
        cacheVersion: demoIconCache.cacheVersion + 1,
        entryCount: 0,
        negativeEntryCount: 0,
        totalBytes: 0,
        lastRefreshedAt: demoIconCache.lastRefreshedAt,
      };
      return parseIconCacheClearResponseV1({
        contractVersion: CONTRACT_VERSION,
        removedCount,
        status: buildDemoIconCacheStatus(),
      });
    },

    async getAiProviders(): Promise<AiProvidersResponseV1> {
      return buildDemoAiProvidersResponse();
    },

    async updateAiProviderSettings(
      rawRequest: PatchAiProviderSettingsRequestV1 & { demoPreference?: AiProviderPreferenceV1 },
    ): Promise<AiProvidersResponseV1> {
      const { demoPreference: selected, ...patch } = rawRequest;
      const request = parseDemoRequest(
        patchAiProviderSettingsRequestV1Schema,
        patch,
        "Invalid AI provider settings payload.",
      );
      if (selected) demoPreference = aiProviderPreferenceV1Schema.parse(selected);
      const nextProviders = {
        claude: { ...demoAiSettings.providers.claude },
        codex: { ...demoAiSettings.providers.codex },
        agy: { ...demoAiSettings.providers.agy },
        opencode: { ...demoAiSettings.providers.opencode },
      };
      if (request.providers !== undefined) {
        for (const id of AI_PROVIDER_IDS) {
          const entry = request.providers[id];
          if (entry !== undefined) {
            nextProviders[id] = {
              model: entry.model ?? nextProviders[id].model,
              effort: entry.effort ?? nextProviders[id].effort,
            };
          }
        }
      }
      demoAiSettings = {
        enabled: request.enabled ?? demoAiSettings.enabled,
        activeProvider:
          request.activeProvider !== undefined
            ? request.activeProvider
            : demoAiSettings.activeProvider,
        timeoutMs: request.timeoutMs ?? demoAiSettings.timeoutMs,
        providers: nextProviders,
      };
      return buildDemoAiProvidersResponse();
    },

    async testAiProvider(
      providerId: AiDisplayProviderIdV1,
      rawRequest: TestAiProviderRequestV1 = {},
    ): Promise<AiProviderTestResponseV1> {
      const request = parseDemoRequest(
        testAiProviderRequestV1Schema,
        rawRequest,
        "Invalid AI provider test payload.",
      );
      return parseAiProviderTestResponseV1({
        contractVersion: CONTRACT_VERSION,
        ok: true,
        providerId: providerId === "demo" ? "demo" : providerId,
        transport: "demo",
        providerVersion: "synthetic-1.0",
        model: request.model ?? demoPreference.model,
        effort: request.effort ?? demoPreference.effort,
        latencyMs: 12,
        checkedAt: new Date().toISOString(),
        syntheticPingOnly: true,
        error: null,
      });
    },
  };
  return client;
}
