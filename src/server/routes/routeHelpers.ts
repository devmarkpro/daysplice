import type { FastifyReply, FastifyRequest } from "fastify";
import {
  CONTRACT_VERSION,
  MCP_MAX_PREVIEW_CONFLICTS,
  parseApiErrorResponseV1,
  parseEntryConflictResponseV1,
  timelineHttpQueryV1Schema,
  type ApiErrorResponseV1,
  type AssignmentRuleDraftInputV1,
  type TimelineQueryV1,
  type TimelineResponseQueryV1,
} from "../../contracts/index.ts";
import {
  computeActivityReport,
  createDefaultGlobalCategories,
  MAX_REPORT_RANGE_DAYS,
  MAX_REPORT_RANGE_MS,
  previewAssignmentRuleset,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  resolveObservedTimelineRange,
  type ActivityReport,
  type ObservedTimelineQuery,
  type ReconstructedEditedTimeline,
  type ReconstructedObservedTimeline,
  type ReportBasis,
  type RulesetPreviewResult,
  type TimelineOrganizationFilter,
} from "../../domain/index.ts";
import {
  ActivityWatchAdapterError,
  type ActivityWatchAdapter,
  type DeviceActivityEvidence,
} from "../activitywatch/index.ts";
import {
  sha256Hex,
  stableJsonStringify,
  StorageConflictError,
  StorageDuplicateProposalError,
  StorageNotFoundError,
  StorageNothingToUndoError,
  StorageProposalAlreadyResolvedError,
  StorageProposalExpiredError,
  StorageProposalQueueFullError,
  StorageProposalTooLargeError,
  StorageRevisionConflictError,
  type DeviceEditState,
  type PrecomputedRulesDryRun,
  type TimelineStorageRepository,
} from "../storage/index.ts";

export function getOptionalWebIncompleteRangesField(
  evidence: DeviceActivityEvidence,
): { readonly webIncompleteRanges: NonNullable<DeviceActivityEvidence["webIncompleteRanges"]> } | Record<string, never> {
  return evidence.webIncompleteRanges !== undefined && evidence.webIncompleteRanges.length > 0
    ? { webIncompleteRanges: evidence.webIncompleteRanges }
    : {};
}

export function createResponseAbortSignal(reply: FastifyReply): {
  readonly signal: AbortSignal;
  readonly cleanup: () => void;
} {
  const controller = new AbortController();
  const onClose = (): void => {
    if (!reply.raw.writableEnded) {
      controller.abort();
    }
  };
  reply.raw.once("close", onClose);
  return {
    signal: controller.signal,
    cleanup: () => {
      reply.raw.off("close", onClose);
    },
  };
}

export function sendAdapterError(
  reply: FastifyReply,
  error: ActivityWatchAdapterError,
): FastifyReply {
  const payload: ApiErrorResponseV1 = parseApiErrorResponseV1({
    contractVersion: CONTRACT_VERSION,
    code: error.code,
    message: error.message,
  });
  return reply.code(error.httpStatus).send(payload);
}

export function sendInvalidRequest(reply: FastifyReply, message: string): FastifyReply {
  return reply.code(400).send(
    parseApiErrorResponseV1({
      contractVersion: CONTRACT_VERSION,
      code: "invalid-request",
      message,
    }),
  );
}

export function sendStorageError(reply: FastifyReply, error: unknown): FastifyReply {
  if (error instanceof StorageConflictError) {
    return reply.code(409).send(
      parseEntryConflictResponseV1({
        contractVersion: CONTRACT_VERSION,
        code: "entry-conflict",
        message: error.message,
        conflicts: error.conflicts.slice(0, MCP_MAX_PREVIEW_CONFLICTS),
      }),
    );
  }
  if (error instanceof StorageRevisionConflictError || error instanceof StorageNothingToUndoError) {
    return reply.code(409).send(
      parseApiErrorResponseV1({
        contractVersion: CONTRACT_VERSION,
        code: "revision-conflict",
        message: error.message,
      }),
    );
  }
  if (error instanceof StorageDuplicateProposalError) {
    return reply.code(409).send(
      parseApiErrorResponseV1({
        contractVersion: CONTRACT_VERSION,
        code: "duplicate-proposal",
        message: error.message,
      }),
    );
  }
  if (error instanceof StorageProposalExpiredError) {
    return reply.code(409).send(
      parseApiErrorResponseV1({
        contractVersion: CONTRACT_VERSION,
        code: "proposal-expired",
        message: error.message,
      }),
    );
  }
  if (error instanceof StorageProposalAlreadyResolvedError) {
    return reply.code(409).send(
      parseApiErrorResponseV1({
        contractVersion: CONTRACT_VERSION,
        code: "proposal-already-resolved",
        message: error.message,
      }),
    );
  }
  if (error instanceof StorageProposalQueueFullError) {
    return reply.code(409).send(
      parseApiErrorResponseV1({
        contractVersion: CONTRACT_VERSION,
        code: "proposal-queue-full",
        message: error.message,
      }),
    );
  }
  if (error instanceof StorageProposalTooLargeError) {
    return reply.code(413).send(
      parseApiErrorResponseV1({
        contractVersion: CONTRACT_VERSION,
        code: "response-too-large",
        message: error.message,
      }),
    );
  }
  if (error instanceof StorageNotFoundError) {
    return reply.code(404).send(
      parseApiErrorResponseV1({
        contractVersion: CONTRACT_VERSION,
        code: "not-found",
        message: error.message,
      }),
    );
  }
  if (error instanceof RangeError) {
    return sendInvalidRequest(reply, error.message);
  }
  throw error;
}

function toDomainTimelineQuery(
  query: TimelineQueryV1,
  reportingTimeZone: string,
): ObservedTimelineQuery {
  if (query.kind === "local-day") {
    return {
      kind: "local-day",
      deviceId: query.deviceId,
      reportingTimeZone,
      localDate: query.localDate,
    };
  }
  return {
    kind: "half-open-range",
    deviceId: query.deviceId,
    reportingTimeZone,
    start: query.start,
    end: query.end,
  };
}

function toResponseTimelineQuery(query: TimelineQueryV1): TimelineResponseQueryV1 {
  if (query.kind === "local-day") {
    return {
      kind: "local-day",
      localDate: query.localDate,
    };
  }
  return {
    kind: "half-open-range",
  };
}

export type ObservedEvidenceReadResult =
  | { readonly ok: false; readonly reply: FastifyReply }
  | {
      readonly ok: true;
      readonly deviceId: string;
      readonly domainQuery: ObservedTimelineQuery;
      readonly responseQuery: TimelineResponseQueryV1;
      readonly resolvedRange: {
        readonly rangeStart: string;
        readonly rangeEnd: string;
        readonly rangeDurationMs: number;
      };
      readonly evidence: DeviceActivityEvidence;
      readonly uncertainIdleRanges: readonly { readonly start: string; readonly end: string }[];
    };

export async function readObservedEvidenceForQuery(
  query: TimelineQueryV1,
  reply: FastifyReply,
  options: {
    readonly reportingTimeZone: string;
    readonly activityWatchAdapter: ActivityWatchAdapter;
    readonly maxRangeMs?: number;
    readonly maxRangeErrorMessage?: string;
  },
): Promise<ObservedEvidenceReadResult> {
  const domainQuery = toDomainTimelineQuery(query, options.reportingTimeZone);
  let resolvedRange;
  try {
    resolvedRange = resolveObservedTimelineRange(domainQuery);
  } catch {
    return {
      ok: false,
      reply: sendInvalidRequest(reply, "Invalid timeline date or range parameters."),
    };
  }

  if (options.maxRangeMs !== undefined && resolvedRange.rangeDurationMs > options.maxRangeMs) {
    return {
      ok: false,
      reply: sendInvalidRequest(
        reply,
        options.maxRangeErrorMessage ??
          `Query range cannot exceed ${String(MAX_REPORT_RANGE_DAYS)} days (336 hours).`,
      ),
    };
  }

  const { signal, cleanup } = createResponseAbortSignal(reply);
  try {
    const result = await options.activityWatchAdapter.readDeviceEvidence(
      {
        deviceId: query.deviceId,
        start: resolvedRange.rangeStart,
        end: resolvedRange.rangeEnd,
      },
      signal,
    );
    if (!result.found) {
      return {
        ok: false,
        reply: reply.code(404).send(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: "device-not-found",
            message: "The requested device was not found in ActivityWatch.",
          }),
        ),
      };
    }

    const uncertainIdleRanges = result.evidence.incompleteRanges
      .filter((entry) => entry.watcher === "afk")
      .map((entry) => ({ start: entry.start, end: entry.end }));

    return {
      ok: true,
      deviceId: query.deviceId,
      domainQuery,
      responseQuery: toResponseTimelineQuery(query),
      resolvedRange: {
        rangeStart: resolvedRange.rangeStart,
        rangeEnd: resolvedRange.rangeEnd,
        rangeDurationMs: resolvedRange.rangeDurationMs,
      },
      evidence: result.evidence,
      uncertainIdleRanges,
    };
  } catch (error: unknown) {
    if (error instanceof ActivityWatchAdapterError) {
      return { ok: false, reply: sendAdapterError(reply, error) };
    }
    throw error;
  } finally {
    cleanup();
  }
}

export type ObservedTimelineReadResult =
  | { readonly ok: false; readonly reply: FastifyReply }
  | {
      readonly ok: true;
      readonly deviceId: string;
      readonly responseQuery: TimelineResponseQueryV1;
      readonly evidence: DeviceActivityEvidence;
      readonly observed: ReconstructedObservedTimeline;
    };

export async function readObservedTimelineForQuery(
  query: TimelineQueryV1,
  reply: FastifyReply,
  options: {
    readonly reportingTimeZone: string;
    readonly activityWatchAdapter: ActivityWatchAdapter;
    readonly getRepositoryForRead?: () => TimelineStorageRepository | null;
    readonly maxRangeMs?: number;
    readonly maxRangeErrorMessage?: string;
  },
): Promise<ObservedTimelineReadResult> {
  const evidenceRead = await readObservedEvidenceForQuery(query, reply, options);
  if (!evidenceRead.ok) {
    return evidenceRead;
  }

  const activeRules = options.getRepositoryForRead?.()?.listRules().rules ?? [];
  const observed = reconstructObservedTimeline({
    query: evidenceRead.domainQuery,
    windowEvents: evidenceRead.evidence.windowEvents,
    idleEvents: evidenceRead.evidence.idleEvents,
    ...(evidenceRead.evidence.webEvents !== undefined
      ? { webEvents: evidenceRead.evidence.webEvents }
      : {}),
    ...(activeRules.length > 0 ? { rules: activeRules } : {}),
    uncertainIdleRanges: evidenceRead.uncertainIdleRanges,
  });

  return {
    ok: true,
    deviceId: evidenceRead.deviceId,
    responseQuery: evidenceRead.responseQuery,
    evidence: evidenceRead.evidence,
    observed,
  };
}

export async function readObservedTimelineForRequest(
  request: FastifyRequest,
  reply: FastifyReply,
  options: {
    readonly reportingTimeZone: string;
    readonly activityWatchAdapter: ActivityWatchAdapter;
    readonly getRepositoryForRead?: () => TimelineStorageRepository | null;
  },
): Promise<ObservedTimelineReadResult> {
  const parsedQuery = timelineHttpQueryV1Schema.safeParse(request.query);
  if (!parsedQuery.success) {
    return {
      ok: false,
      reply: sendInvalidRequest(reply, "Invalid timeline query parameters."),
    };
  }

  return readObservedTimelineForQuery(parsedQuery.data, reply, options);
}

export function readDeviceEditStateForRange(
  repo: TimelineStorageRepository | null,
  deviceId: string,
  range: { readonly start: string; readonly end: string },
): DeviceEditState {
  if (repo !== null) {
    return repo.listDeviceState(deviceId, range);
  }
  return {
    revision: 0,
    canUndo: false,
    entries: [],
    hiddenSpans: [],
    fieldOverrides: [],
    workBlocks: [],
    projects: [],
    categories: createDefaultGlobalCategories(),
  };
}

export type EditedTimelineReadResult =
  | { readonly ok: false; readonly reply: FastifyReply }
  | {
      readonly ok: true;
      readonly deviceId: string;
      readonly responseQuery: TimelineResponseQueryV1;
      readonly evidence: DeviceActivityEvidence;
      readonly observed: ReconstructedObservedTimeline;
      readonly deviceState: DeviceEditState;
      readonly edited: ReconstructedEditedTimeline;
    };

export async function readEditedTimelineForQuery(
  query: TimelineQueryV1,
  reply: FastifyReply,
  options: {
    readonly reportingTimeZone: string;
    readonly activityWatchAdapter: ActivityWatchAdapter;
    readonly getRepositoryForRead: () => TimelineStorageRepository | null;
    readonly maxRangeMs?: number;
    readonly maxRangeErrorMessage?: string;
  },
): Promise<EditedTimelineReadResult> {
  const evidenceRead = await readObservedEvidenceForQuery(query, reply, options);
  if (!evidenceRead.ok) {
    return evidenceRead;
  }

  // Read rules and device state synchronously back-to-back with no intervening await
  // so rule-based assignments and revision metadata always describe one repository snapshot.
  const repo = options.getRepositoryForRead();
  const activeRules = repo?.listRules().rules ?? [];
  const deviceState = readDeviceEditStateForRange(repo, evidenceRead.deviceId, {
    start: evidenceRead.resolvedRange.rangeStart,
    end: evidenceRead.resolvedRange.rangeEnd,
  });

  const observed = reconstructObservedTimeline({
    query: evidenceRead.domainQuery,
    windowEvents: evidenceRead.evidence.windowEvents,
    idleEvents: evidenceRead.evidence.idleEvents,
    ...(evidenceRead.evidence.webEvents !== undefined
      ? { webEvents: evidenceRead.evidence.webEvents }
      : {}),
    ...(activeRules.length > 0 ? { rules: activeRules } : {}),
    uncertainIdleRanges: evidenceRead.uncertainIdleRanges,
  });

  const edited = reconstructEditedTimeline({
    deviceId: evidenceRead.deviceId,
    observed,
    entries: deviceState.entries,
    hiddenSpans: deviceState.hiddenSpans,
    fieldOverrides: deviceState.fieldOverrides,
    workBlocks: deviceState.workBlocks,
  });

  return {
    ok: true,
    deviceId: evidenceRead.deviceId,
    responseQuery: evidenceRead.responseQuery,
    evidence: evidenceRead.evidence,
    observed,
    deviceState,
    edited,
  };
}

export type ReportSummaryReadResult =
  | { readonly ok: false; readonly reply: FastifyReply }
  | {
      readonly ok: true;
      readonly deviceId: string;
      readonly responseQuery: TimelineResponseQueryV1;
      readonly evidence: DeviceActivityEvidence;
      readonly deviceState: DeviceEditState;
      readonly report: ActivityReport;
    };

export async function readReportSummaryForQuery(
  query: TimelineQueryV1,
  filterInput: {
    readonly basis: ReportBasis;
    readonly filter: TimelineOrganizationFilter;
  },
  reply: FastifyReply,
  options: {
    readonly reportingTimeZone: string;
    readonly activityWatchAdapter: ActivityWatchAdapter;
    readonly getRepositoryForRead: () => TimelineStorageRepository | null;
    readonly maxRangeMs?: number;
  },
): Promise<ReportSummaryReadResult> {
  const effectiveMaxRangeMs = options.maxRangeMs ?? MAX_REPORT_RANGE_MS;
  const read = await readEditedTimelineForQuery(query, reply, {
    ...options,
    maxRangeMs: effectiveMaxRangeMs,
    maxRangeErrorMessage: `Report range cannot exceed ${String(MAX_REPORT_RANGE_DAYS)} days (336 hours).`,
  });
  if (!read.ok) {
    return read;
  }

  const report = computeActivityReport({
    basis: filterInput.basis,
    reportingTimeZone: options.reportingTimeZone,
    rangeStart: read.observed.rangeStart,
    rangeEnd: read.observed.rangeEnd,
    rangeDurationMs: read.observed.rangeDurationMs,
    observed: read.observed,
    edited: read.edited,
    projects: read.deviceState.projects,
    categories: read.deviceState.categories,
    filter: filterInput.filter,
    workBlocks: read.deviceState.workBlocks,
  });

  return {
    ok: true,
    deviceId: read.deviceId,
    responseQuery: read.responseQuery,
    evidence: read.evidence,
    deviceState: read.deviceState,
    report,
  };
}

export function computeSampleEvidenceHash(input: {
  readonly deviceId: string;
  readonly rangeStart: string;
  readonly rangeEnd: string;
  readonly evidence: DeviceActivityEvidence;
  readonly uncertainIdleRanges: readonly { readonly start: string; readonly end: string }[];
}): string {
  return sha256Hex(
    stableJsonStringify({
      deviceId: input.deviceId,
      rangeStart: input.rangeStart,
      rangeEnd: input.rangeEnd,
      state: input.evidence.state,
      windowEvents: input.evidence.windowEvents,
      idleEvents: input.evidence.idleEvents,
      webEvents: input.evidence.webEvents ?? [],
      uncertainIdleRanges: input.uncertainIdleRanges,
      incompleteRanges: input.evidence.incompleteRanges,
      webIncompleteRanges: input.evidence.webIncompleteRanges ?? [],
      truncated: input.evidence.truncated,
    }),
  );
}

export type RulesDryRunComputeResult =
  | { readonly ok: false; readonly reply: FastifyReply }
  | {
      readonly ok: true;
      readonly preview: RulesetPreviewResult;
      readonly dryRun: PrecomputedRulesDryRun;
    };

export async function computeRulesDryRunPreview(
  input: {
    readonly query: TimelineQueryV1;
    readonly rules: readonly AssignmentRuleDraftInputV1[];
    readonly maxExamples?: number;
  },
  reply: FastifyReply,
  options: {
    readonly reportingTimeZone: string;
    readonly activityWatchAdapter: ActivityWatchAdapter;
    readonly getRepositoryForRead: () => TimelineStorageRepository | null;
    readonly maxRangeMs?: number;
    readonly maxRangeErrorMessage?: string;
  },
): Promise<RulesDryRunComputeResult> {
  const evidenceRead = await readObservedEvidenceForQuery(input.query, reply, options);
  if (!evidenceRead.ok) {
    return evidenceRead;
  }

  // Strictly read-only: NEVER calls getRepositoryForWrite() or modifies storage.
  // Read current rules and device state synchronously back-to-back with no intervening await.
  const repo = options.getRepositoryForRead();
  const currentRules = repo !== null ? repo.listRules().rules : [];
  const deviceState = readDeviceEditStateForRange(repo, evidenceRead.deviceId, {
    start: evidenceRead.resolvedRange.rangeStart,
    end: evidenceRead.resolvedRange.rangeEnd,
  });

  const preview = previewAssignmentRuleset({
    query: evidenceRead.domainQuery,
    windowEvents: evidenceRead.evidence.windowEvents,
    idleEvents: evidenceRead.evidence.idleEvents,
    ...(evidenceRead.evidence.webEvents !== undefined
      ? { webEvents: evidenceRead.evidence.webEvents }
      : {}),
    uncertainIdleRanges: evidenceRead.uncertainIdleRanges,
    currentRules,
    candidateRules: input.rules,
    entries: deviceState.entries,
    hiddenSpans: deviceState.hiddenSpans,
    fieldOverrides: deviceState.fieldOverrides,
    workBlocks: deviceState.workBlocks,
    projects: deviceState.projects,
    categories: deviceState.categories,
    ...(input.maxExamples !== undefined ? { maxExamples: input.maxExamples } : {}),
  });

  const range = {
    start: evidenceRead.resolvedRange.rangeStart,
    end: evidenceRead.resolvedRange.rangeEnd,
    durationMs: evidenceRead.resolvedRange.rangeDurationMs,
  };
  const sampleEvidenceHash = computeSampleEvidenceHash({
    deviceId: evidenceRead.deviceId,
    rangeStart: range.start,
    rangeEnd: range.end,
    evidence: evidenceRead.evidence,
    uncertainIdleRanges: evidenceRead.uncertainIdleRanges,
  });

  return {
    ok: true,
    preview,
    dryRun: {
      reportingTimeZone: options.reportingTimeZone,
      deviceId: evidenceRead.deviceId,
      baseRevision: deviceState.revision,
      range,
      sampleEvidenceHash,
      summary: preview.summary,
      examples: preview.examples,
    },
  };
}

export type SampleEvidenceFreshnessResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly kind: "drifted"; readonly message: string }
  | { readonly ok: false; readonly kind: "adapter-error"; readonly error: ActivityWatchAdapterError };

export async function verifyLiveSampleEvidenceHash(
  query: TimelineQueryV1,
  expectedHash: string,
  reply: FastifyReply,
  options: {
    readonly reportingTimeZone: string;
    readonly activityWatchAdapter: ActivityWatchAdapter;
  },
): Promise<SampleEvidenceFreshnessResult> {
  const domainQuery = toDomainTimelineQuery(query, options.reportingTimeZone);
  let resolvedRange;
  try {
    resolvedRange = resolveObservedTimelineRange(domainQuery);
  } catch {
    return {
      ok: false,
      kind: "drifted",
      message: "Sampled activity query is no longer valid. Request a fresh rule preview.",
    };
  }

  const { signal, cleanup } = createResponseAbortSignal(reply);
  try {
    const result = await options.activityWatchAdapter.readDeviceEvidence(
      {
        deviceId: query.deviceId,
        start: resolvedRange.rangeStart,
        end: resolvedRange.rangeEnd,
      },
      signal,
    );
    if (!result.found) {
      return {
        ok: false,
        kind: "drifted",
        message:
          "Sampled ActivityWatch device is no longer available. Reject and request a fresh rule preview.",
      };
    }

    const uncertainIdleRanges = result.evidence.incompleteRanges
      .filter((entry) => entry.watcher === "afk")
      .map((entry) => ({ start: entry.start, end: entry.end }));

    const currentHash = computeSampleEvidenceHash({
      deviceId: query.deviceId,
      rangeStart: resolvedRange.rangeStart,
      rangeEnd: resolvedRange.rangeEnd,
      evidence: result.evidence,
      uncertainIdleRanges,
    });
    if (currentHash !== expectedHash) {
      return {
        ok: false,
        kind: "drifted",
        message:
          "Sampled ActivityWatch activity changed since this rule preview was generated. Reject and request a fresh dry-run preview.",
      };
    }
    return { ok: true };
  } catch (error: unknown) {
    if (error instanceof ActivityWatchAdapterError) {
      return { ok: false, kind: "adapter-error", error };
    }
    return {
      ok: false,
      kind: "adapter-error",
      error: new ActivityWatchAdapterError(
        "activitywatch-unavailable",
        503,
        "Could not reach ActivityWatch to verify sampled evidence freshness. Retry once ActivityWatch is available.",
      ),
    };
  } finally {
    cleanup();
  }
}
