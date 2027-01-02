import { Buffer } from "node:buffer";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AiPolicyRouteOptions } from "./aiPolicy.ts";
import { insightPaths, type Insight } from "../../contracts/mcpInsights.ts";
import { readInsight } from "./mcpInsights.ts";
import { z } from "zod";
import {
  agentProposalStatusV1Schema,
  CONTRACT_VERSION,
  createAgentProposalRequestV1Schema,
  MCP_ACTIVITY_ENDPOINT_PATH,
  MCP_CAPABILITIES_ENDPOINT_PATH,
  MCP_CATEGORIES_ENDPOINT_PATH,
  MCP_DEFAULT_CATALOG_LIMIT,
  MCP_DEFAULT_OFFSET,
  MCP_DEFAULT_REPORT_INTERVAL_LIMIT,
  MCP_DEFAULT_REPORT_ROW_LIMIT,
  MCP_DEFAULT_SOURCES_PER_SPAN,
  MCP_DEFAULT_SPAN_LIMIT,
  MCP_DEVICES_ENDPOINT_PATH,
  MCP_HOSTED_MODEL_WARNING,
  MCP_MAX_CATALOG_LIMIT,
  MCP_MAX_OFFSET,
  MCP_MAX_RANGE_DAYS,
  MCP_MAX_RANGE_MS,
  MCP_MAX_REPORT_INTERVAL_LIMIT,
  MCP_MAX_REPORT_ROW_LIMIT,
  MCP_MAX_RESPONSE_BYTES,
  MCP_MAX_SOURCES_PER_SPAN,
  MCP_MAX_SPAN_LIMIT,
  MCP_PROJECTS_ENDPOINT_PATH,
  MCP_PROPOSAL_UI_APPROVAL_NOTICE,
  MCP_PROPOSALS_ENDPOINT_PATH,
  MCP_READ_TOOL_DEFINITIONS,
  MCP_REPORT_SUMMARY_ENDPOINT_PATH,
  MCP_RULES_ENDPOINT_PATH,
  MCP_TIMELINE_ENDPOINT_PATH,
  MCP_UNTRUSTED_DATA_WARNING,
  MCP_WRITE_PROPOSAL_SCOPES,
  MCP_WRITE_PROPOSAL_TOOL_DEFINITIONS,
  parseApiErrorResponseV1,
  parseMcpCapabilitiesResponseV1,
  parseMcpCategoriesResponseV1,
  parseMcpDevicesResponseV1,
  parseMcpEditedTimelineResponseV1,
  parseMcpObservedActivityResponseV1,
  parseMcpProjectsResponseV1,
  parseMcpProposalResponseV1,
  parseMcpProposalsListResponseV1,
  parseMcpReportSummaryResponseV1,
  parseMcpRulesResponseV1,
  reportBasisV1Schema,
  timelineHttpQueryV1Schema,
  type McpCapabilitiesResponseV1,
  type McpCategoriesResponseV1,
  type McpDevicesResponseV1,
  type McpEditedTimelineResponseV1,
  type McpObservedActivityResponseV1,
  type McpPrivacyNoticeV1,
  type McpProjectsResponseV1,
  type McpProposalResponseV1,
  type McpProposalsListResponseV1,
  type McpReportSummaryResponseV1,
  type McpRulesResponseV1,
  type McpScopeV1,
  type TimelineQueryV1,
} from "../../contracts/index.ts";
import {
  buildMcpRedactionSummary,
  createDefaultGlobalCategories,
  projectMcpEditedTimeline,
  projectMcpObservedSpans,
  projectMcpReportBreakdowns,
  projectMcpRules,
  sliceWithMcpBounds,
  validateAssignmentRuleset,
} from "../../domain/index.ts";
import {
  ActivityWatchAdapterError,
  type ActivityWatchAdapter,
} from "../activitywatch/index.ts";
import type { McpTokenManager, VerifiedMcpPrincipal } from "../auth/index.ts";
import {
  getRequiredReadScopesForOperation,
  getRequiredWriteScopeForOperation,
  redactAgentProposalForMcp,
  type OrganizationState,
  type PrecomputedRulesDryRun,
  type TimelineStorageRepository,
} from "../storage/index.ts";
import {
  computeRulesDryRunPreview,
  createResponseAbortSignal,
  getOptionalWebIncompleteRangesField,
  readEditedTimelineForQuery,
  readObservedTimelineForQuery,
  readReportSummaryForQuery,
  sendAdapterError,
  sendInvalidRequest,
  sendStorageError,
} from "./routeHelpers.ts";

export interface McpRouteOptions extends AiPolicyRouteOptions {
  readonly appVersion: string;
  readonly reportingTimeZone: string;
  readonly maxRangeMs: number;
  readonly mcpProposalTtlMs: number;
  readonly activityWatchAdapter: ActivityWatchAdapter;
  readonly mcpTokens: McpTokenManager;
  readonly getRepositoryForRead: () => TimelineStorageRepository | null;
  readonly getRepositoryForWrite: () => Promise<TimelineStorageRepository>;
}

const STRICT_NON_NEGATIVE_INT_RE = /^(?:0|[1-9]\d{0,7})$/;

function createStrictQueryIntSchema(min: number, max: number) {
  return z
    .string()
    .regex(STRICT_NON_NEGATIVE_INT_RE, "Expected a non-negative integer.")
    .transform((raw) => Number(raw))
    .refine(
      (num) => Number.isInteger(num) && num >= min && num <= max,
      `Expected an integer between ${String(min)} and ${String(max)}.`,
    );
}

const strictQueryBooleanSchema = z
  .enum(["true", "false"])
  .transform((value) => value === "true");

const emptyQuerySchema = z.strictObject({});

const catalogPaginationQuerySchema = z.strictObject({
  limit: createStrictQueryIntSchema(1, MCP_MAX_CATALOG_LIMIT).optional(),
  offset: createStrictQueryIntSchema(0, MCP_MAX_OFFSET).optional(),
});

const organizationCatalogQuerySchema = z.strictObject({
  includeArchived: strictQueryBooleanSchema.optional(),
  limit: createStrictQueryIntSchema(1, MCP_MAX_CATALOG_LIMIT).optional(),
  offset: createStrictQueryIntSchema(0, MCP_MAX_OFFSET).optional(),
});

const rulesCatalogQuerySchema = z.strictObject({
  includeDisabled: strictQueryBooleanSchema.optional(),
  limit: createStrictQueryIntSchema(1, MCP_MAX_CATALOG_LIMIT).optional(),
  offset: createStrictQueryIntSchema(0, MCP_MAX_OFFSET).optional(),
});

const timelinePaginationQuerySchema = z.strictObject({
  limit: createStrictQueryIntSchema(1, MCP_MAX_SPAN_LIMIT).optional(),
  offset: createStrictQueryIntSchema(0, MCP_MAX_OFFSET).optional(),
  maxSourcesPerSpan: createStrictQueryIntSchema(1, MCP_MAX_SOURCES_PER_SPAN).optional(),
});

const proposalsListQuerySchema = z.strictObject({
  status: agentProposalStatusV1Schema.optional(),
  limit: createStrictQueryIntSchema(1, MCP_MAX_CATALOG_LIMIT).optional(),
  offset: createStrictQueryIntSchema(0, MCP_MAX_OFFSET).optional(),
});

const SAFE_PROPOSAL_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

const PROPOSAL_UNTRUSTED_FIELDS = [
  "proposal.rationale",
  "proposal.preview.summary",
  "proposal.preview.targetLabel",
  "proposal.preview.changes[].before",
  "proposal.preview.changes[].after",
  "proposal.preview.proposedNote",
  "proposal.preview.conflicts[].label",
  "proposal.preview.rulesPreview.summary.ruleMatchCounts[].ruleName",
  "proposal.preview.rulesPreview.proposedRules[].name",
  "proposal.preview.rulesPreview.proposedRules[].projectName",
  "proposal.preview.rulesPreview.proposedRules[].categoryName",
  "proposal.preview.rulesPreview.proposedRules[].conditions[].value",
  "proposal.preview.rulesPreview.examples[].app",
  "proposal.preview.rulesPreview.examples[].site",
  "proposal.preview.rulesPreview.examples[].after.explanation",
] as const;

const PROPOSALS_LIST_UNTRUSTED_FIELDS = [
  "proposals[].rationale",
  "proposals[].preview.summary",
  "proposals[].preview.targetLabel",
  "proposals[].preview.changes[].before",
  "proposals[].preview.changes[].after",
  "proposals[].preview.proposedNote",
  "proposals[].preview.conflicts[].label",
  "proposals[].preview.rulesPreview.summary.ruleMatchCounts[].ruleName",
  "proposals[].preview.rulesPreview.proposedRules[].name",
  "proposals[].preview.rulesPreview.proposedRules[].projectName",
  "proposals[].preview.rulesPreview.proposedRules[].categoryName",
  "proposals[].preview.rulesPreview.proposedRules[].conditions[].value",
  "proposals[].preview.rulesPreview.examples[].app",
  "proposals[].preview.rulesPreview.examples[].site",
  "proposals[].preview.rulesPreview.examples[].after.explanation",
] as const;

const reportSummaryExtraQuerySchema = z.strictObject({
  basis: reportBasisV1Schema.optional(),
  projectId: z.string().min(1).max(128).optional(),
  categoryId: z.string().min(1).max(128).optional(),
  rowLimit: createStrictQueryIntSchema(1, MCP_MAX_REPORT_ROW_LIMIT).optional(),
  intervalLimit: createStrictQueryIntSchema(0, MCP_MAX_REPORT_INTERVAL_LIMIT).optional(),
  intervalOffset: createStrictQueryIntSchema(0, MCP_MAX_OFFSET).optional(),
});

function getRawQueryRecord(request: FastifyRequest): Record<string, unknown> {
  return typeof request.query === "object" && request.query !== null
    ? (request.query as Record<string, unknown>)
    : {};
}

function buildPrivacyNotice(
  principal: VerifiedMcpPrincipal,
  untrustedFields: readonly string[],
): McpPrivacyNoticeV1 {
  return {
    untrustedDataWarning: MCP_UNTRUSTED_DATA_WARNING,
    hostedModelForwardingWarning: MCP_HOSTED_MODEL_WARNING,
    redaction: buildMcpRedactionSummary(principal.redactionPolicy),
    untrustedFields: [...untrustedFields],
  };
}

function authorizeMcpRoute(
  options: McpRouteOptions,
  request: FastifyRequest,
  reply: FastifyReply,
  requiredScope?: McpScopeV1,
): { readonly ok: true; readonly principal: VerifiedMcpPrincipal } | { readonly ok: false; readonly reply: FastifyReply } {
  const auth = options.mcpTokens.verifyRequest(request, requiredScope);
  if (!auth.ok) {
    return {
      ok: false,
      reply: reply.code(auth.status).send(
        parseApiErrorResponseV1({
          contractVersion: CONTRACT_VERSION,
          code: auth.code,
          message: auth.message,
        }),
      ),
    };
  }
  return { ok: true, principal: auth.principal };
}

function splitTimelineAndExtraQuery(
  rawQuery: Record<string, unknown>,
  extraKeys: readonly string[],
): {
  readonly timelinePart: Record<string, unknown>;
  readonly extraPart: Record<string, unknown>;
} {
  const extraSet = new Set(extraKeys);
  const timelinePart: Record<string, unknown> = {};
  const extraPart: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rawQuery)) {
    if (extraSet.has(key)) {
      extraPart[key] = value;
    } else {
      timelinePart[key] = value;
    }
  }
  return { timelinePart, extraPart };
}

function readOrganizationStateForMcp(
  getRepositoryForRead: () => TimelineStorageRepository | null,
): OrganizationState {
  const repo = getRepositoryForRead();
  if (repo !== null) {
    return repo.listOrganization();
  }
  return {
    revision: 0,
    canUndo: false,
    projects: [],
    categories: createDefaultGlobalCategories(),
  };
}

function parseTimelineAndBoundsQuery(
  request: FastifyRequest,
  reply: FastifyReply,
  label: string,
):
  | {
      readonly ok: true;
      readonly timeline: TimelineQueryV1;
      readonly limit: number;
      readonly offset: number;
      readonly maxSourcesPerSpan: number;
    }
  | { readonly ok: false; readonly reply: FastifyReply } {
  const { timelinePart, extraPart } = splitTimelineAndExtraQuery(getRawQueryRecord(request), [
    "limit",
    "offset",
    "maxSourcesPerSpan",
  ]);
  const parsedTimeline = timelineHttpQueryV1Schema.safeParse(timelinePart);
  if (!parsedTimeline.success) {
    return {
      ok: false,
      reply: sendInvalidRequest(reply, `Invalid MCP ${label} query parameters.`),
    };
  }
  const parsedBounds = timelinePaginationQuerySchema.safeParse(extraPart);
  if (!parsedBounds.success) {
    return {
      ok: false,
      reply: sendInvalidRequest(reply, `Invalid MCP ${label} pagination bounds.`),
    };
  }
  return {
    ok: true,
    timeline: parsedTimeline.data,
    limit: parsedBounds.data.limit ?? MCP_DEFAULT_SPAN_LIMIT,
    offset: parsedBounds.data.offset ?? MCP_DEFAULT_OFFSET,
    maxSourcesPerSpan: parsedBounds.data.maxSourcesPerSpan ?? MCP_DEFAULT_SOURCES_PER_SPAN,
  };
}

function measurePayloadUtf8Bytes(payload: unknown): number | null {
  if (typeof payload === "string") {
    return Buffer.byteLength(payload, "utf8");
  }
  if (Buffer.isBuffer(payload)) {
    return payload.byteLength;
  }
  if (payload instanceof Uint8Array) {
    return payload.byteLength;
  }
  return null;
}

export function registerMcpRoutes(app: FastifyInstance, options: McpRouteOptions): void {
  const effectiveMaxRangeMs = Math.min(MCP_MAX_RANGE_MS, options.maxRangeMs);

  void app.register(async (mcpApp) => {
    // Reject missing, forged, expired, or revoked MCP tokens and forged scope headers immediately
    mcpApp.addHook("onRequest", async (request, reply) => {
      const auth = options.mcpTokens.verifyRequest(request);
      if (!auth.ok) {
        return reply.code(auth.status).send(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: auth.code,
            message: auth.message,
          }),
        );
      }
      return undefined;
    });

    // Enforce the advertised 256 KiB MCP response byte cap server-side before sending
    mcpApp.addHook("onSend", async (_request, reply, payload) => {
      const sizeBytes = measurePayloadUtf8Bytes(payload);
      if (sizeBytes !== null && sizeBytes > MCP_MAX_RESPONSE_BYTES) {
        reply.code(413);
        reply.header("content-type", "application/json; charset=utf-8");
        reply.removeHeader("content-length");
        return JSON.stringify(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: "response-too-large",
            message: `MCP response exceeded the ${String(MCP_MAX_RESPONSE_BYTES)}-byte safety limit. Narrow the time range or lower limit/maxSourcesPerSpan.`,
          }),
        );
      }
      return payload;
    });

    for (const kind of Object.keys(insightPaths) as Insight[]) {
      const scope = ({ watchers: "read:watchers", sessions: "read:timeline", artifacts: "read:ai", runs: "read:ai",
        focus: "read:reports", rollup: "read:reports" } as const)[kind];
      mcpApp.get(insightPaths[kind], async (request, reply) => {
        const auth = authorizeMcpRoute(options, request, reply, scope);
        if (!auth.ok) return auth.reply;
        const notice = buildPrivacyNotice(auth.principal, ["deviceId", "byCategory[].name", "byProject[].name", "sessions[].label",
          "sessions[].titles", "sessions[].urls", "sessions[].note", "artifacts[].text", "artifacts[].citations", "topDrivers[]", ...(kind === "watchers" ? ["items[].context"] : [])]);
        return readInsight(kind, getRawQueryRecord(request), auth.principal, notice, reply, options);
      });
    }

    mcpApp.get(
      MCP_CAPABILITIES_ENDPOINT_PATH,
      async (request, reply): Promise<McpCapabilitiesResponseV1 | FastifyReply> => {
        const auth = authorizeMcpRoute(options, request, reply);
        if (!auth.ok) {
          return auth.reply;
        }
        const parsedQuery = emptyQuerySchema.safeParse(getRawQueryRecord(request));
        if (!parsedQuery.success) {
          return sendInvalidRequest(reply, "Capabilities endpoint does not accept query parameters.");
        }

        const hasWriteProposalScope = MCP_WRITE_PROPOSAL_SCOPES.some((scope) =>
          auth.principal.scopeSet.has(scope),
        );
        const tools = [
          ...MCP_READ_TOOL_DEFINITIONS.map((tool) => ({
            name: tool.name,
            requiredScope: tool.requiredScope,
            readOnly: true,
          })),
          ...(hasWriteProposalScope
            ? MCP_WRITE_PROPOSAL_TOOL_DEFINITIONS.map((tool) => ({
                name: tool.name,
                requiredScope: tool.requiredScope,
                readOnly: tool.readOnly,
              }))
            : []),
        ];

        return parseMcpCapabilitiesResponseV1({
          contractVersion: CONTRACT_VERSION,
          serviceVersion: options.appVersion,
          reportingTimeZone: options.reportingTimeZone,
          mode: hasWriteProposalScope ? "propose-writes" : "read-only",
          writesEnabled: hasWriteProposalScope,
          ...(hasWriteProposalScope ? { approvalRequiredInUi: true as const } : {}),
          tokenId: auth.principal.id,
          tokenLabel: auth.principal.label,
          grantedScopes: [...auth.principal.scopes],
          bounds: {
            maxRangeDays: MCP_MAX_RANGE_DAYS,
            maxRollupDays: 366,
            maxRangeMs: effectiveMaxRangeMs,
            defaultSpanLimit: MCP_DEFAULT_SPAN_LIMIT,
            maxSpanLimit: MCP_MAX_SPAN_LIMIT,
            defaultSourcesPerSpan: MCP_DEFAULT_SOURCES_PER_SPAN,
            maxSourcesPerSpan: MCP_MAX_SOURCES_PER_SPAN,
            defaultReportRowLimit: MCP_DEFAULT_REPORT_ROW_LIMIT,
            maxReportRowLimit: MCP_MAX_REPORT_ROW_LIMIT,
            defaultReportIntervalLimit: MCP_DEFAULT_REPORT_INTERVAL_LIMIT,
            maxReportIntervalLimit: MCP_MAX_REPORT_INTERVAL_LIMIT,
            defaultCatalogLimit: MCP_DEFAULT_CATALOG_LIMIT,
            maxCatalogLimit: MCP_MAX_CATALOG_LIMIT,
            maxResponseBytes: MCP_MAX_RESPONSE_BYTES,
          },
          tools,
          privacyNotice: buildPrivacyNotice(auth.principal, []),
        });
      },
    );

    mcpApp.get(
      MCP_DEVICES_ENDPOINT_PATH,
      async (request, reply): Promise<McpDevicesResponseV1 | FastifyReply> => {
        const auth = authorizeMcpRoute(options, request, reply, "read:devices");
        if (!auth.ok) {
          return auth.reply;
        }

        const parsedQuery = catalogPaginationQuerySchema.safeParse(getRawQueryRecord(request));
        if (!parsedQuery.success) {
          return sendInvalidRequest(reply, "Invalid MCP device list query parameters.");
        }

        const limit = parsedQuery.data.limit ?? MCP_DEFAULT_CATALOG_LIMIT;
        const offset = parsedQuery.data.offset ?? MCP_DEFAULT_OFFSET;

        const { signal, cleanup } = createResponseAbortSignal(reply);
        try {
          const discovered = await options.activityWatchAdapter.discoverDevices(signal);
          const sliced = sliceWithMcpBounds(discovered.devices, offset, limit);
          return parseMcpDevicesResponseV1({
            contractVersion: CONTRACT_VERSION,
            reportingTimeZone: discovered.reportingTimeZone,
            status: discovered.status,
            devices: [...sliced.items],
            resultBounds: sliced.bounds,
            privacyNotice: buildPrivacyNotice(auth.principal, [
              "devices[].deviceId",
              "devices[].hostname",
            ]),
          });
        } catch (error: unknown) {
          if (error instanceof ActivityWatchAdapterError) {
            return sendAdapterError(reply, error);
          }
          throw error;
        } finally {
          cleanup();
        }
      },
    );

    mcpApp.get(
      MCP_ACTIVITY_ENDPOINT_PATH,
      async (request, reply): Promise<McpObservedActivityResponseV1 | FastifyReply> => {
        const auth = authorizeMcpRoute(options, request, reply, "read:activity");
        if (!auth.ok) {
          return auth.reply;
        }

        const parsed = parseTimelineAndBoundsQuery(request, reply, "observed activity");
        if (!parsed.ok) {
          return parsed.reply;
        }

        const read = await readObservedTimelineForQuery(parsed.timeline, reply, {
          reportingTimeZone: options.reportingTimeZone,
          activityWatchAdapter: options.activityWatchAdapter,
          getRepositoryForRead: options.getRepositoryForRead,
          maxRangeMs: effectiveMaxRangeMs,
          maxRangeErrorMessage: `MCP activity range cannot exceed ${String(MCP_MAX_RANGE_DAYS)} days (336 hours).`,
        });
        if (!read.ok) {
          return read.reply;
        }

        const projected = projectMcpObservedSpans(read.observed.spans, {
          policy: auth.principal.redactionPolicy,
          offset: parsed.offset,
          limit: parsed.limit,
          maxSourcesPerSpan: parsed.maxSourcesPerSpan,
        });

        return parseMcpObservedActivityResponseV1({
          contractVersion: CONTRACT_VERSION,
          basis: "observed",
          reportingTimeZone: options.reportingTimeZone,
          device: read.evidence.device,
          query: read.responseQuery,
          range: {
            start: read.observed.rangeStart,
            end: read.observed.rangeEnd,
            durationMs: read.observed.rangeDurationMs,
          },
          state: read.evidence.state,
          truncated: read.evidence.truncated,
          incompleteRanges: read.evidence.incompleteRanges,
          ...getOptionalWebIncompleteRangesField(read.evidence),
          eventCounts: {
            windowEvents: read.evidence.windowEvents.length,
            idleEvents: read.evidence.idleEvents.length,
            webEvents: read.evidence.webEvents?.length ?? 0,
          },
          totals: read.observed.totals,
          spans: [...projected.items],
          resultBounds: projected.bounds,
          privacyNotice: buildPrivacyNotice(auth.principal, [
            "device.deviceId",
            "device.hostname",
            "spans[].app",
            "spans[].site",
            "spans[].url",
            "spans[].sources[].app",
            "spans[].sources[].title",
            "spans[].sources[].site",
            "spans[].sources[].url",
            "spans[].assignmentExplanation",
          ]),
        });
      },
    );

    mcpApp.get(
      MCP_TIMELINE_ENDPOINT_PATH,
      async (request, reply): Promise<McpEditedTimelineResponseV1 | FastifyReply> => {
        const auth = authorizeMcpRoute(options, request, reply, "read:timeline");
        if (!auth.ok) {
          return auth.reply;
        }

        const parsed = parseTimelineAndBoundsQuery(request, reply, "edited timeline");
        if (!parsed.ok) {
          return parsed.reply;
        }

        const read = await readEditedTimelineForQuery(parsed.timeline, reply, {
          reportingTimeZone: options.reportingTimeZone,
          activityWatchAdapter: options.activityWatchAdapter,
          getRepositoryForRead: options.getRepositoryForRead,
          maxRangeMs: effectiveMaxRangeMs,
          maxRangeErrorMessage: `MCP timeline range cannot exceed ${String(MCP_MAX_RANGE_DAYS)} days (336 hours).`,
        });
        if (!read.ok) {
          return read.reply;
        }

        const projected = projectMcpEditedTimeline(
          {
            spans: read.edited.spans,
            entries: read.deviceState.entries,
            hiddenSpans: read.deviceState.hiddenSpans,
            fieldOverrides: read.deviceState.fieldOverrides,
            workBlocks: read.deviceState.workBlocks,
          },
          {
            policy: auth.principal.redactionPolicy,
            offset: parsed.offset,
            limit: parsed.limit,
            maxSourcesPerSpan: parsed.maxSourcesPerSpan,
          },
        );

        return parseMcpEditedTimelineResponseV1({
          contractVersion: CONTRACT_VERSION,
          reportingTimeZone: options.reportingTimeZone,
          device: read.evidence.device,
          query: read.responseQuery,
          range: {
            start: read.observed.rangeStart,
            end: read.observed.rangeEnd,
            durationMs: read.observed.rangeDurationMs,
          },
          state: read.evidence.state,
          truncated: read.evidence.truncated,
          incompleteRanges: read.evidence.incompleteRanges,
          ...getOptionalWebIncompleteRangesField(read.evidence),
          revision: read.deviceState.revision,
          canUndo: read.deviceState.canUndo,
          observed: {
            basis: "observed",
            totals: read.observed.totals,
          },
          edited: {
            basis: "edited",
            totals: read.edited.totals,
            spans: [...projected.spans],
            entries: [...projected.entries],
            hiddenSpans: [...projected.hiddenSpans],
            fieldOverrides: [...projected.fieldOverrides],
            blocks: [...projected.blocks],
          },
          resultBounds: projected.resultBounds,
          privacyNotice: buildPrivacyNotice(auth.principal, [
            "device.deviceId",
            "device.hostname",
            "edited.spans[].label",
            "edited.spans[].note",
            "edited.spans[].app",
            "edited.spans[].site",
            "edited.spans[].url",
            "edited.spans[].sources[].app",
            "edited.spans[].sources[].title",
            "edited.spans[].sources[].site",
            "edited.spans[].sources[].url",
            "edited.spans[].assignmentExplanation",
            "edited.entries[].label",
            "edited.entries[].note",
            "edited.blocks[].label",
            "edited.blocks[].note",
            "edited.blocks[].label",
            "edited.blocks[].note",
          ]),
        });
      },
    );

    mcpApp.get(
      MCP_PROJECTS_ENDPOINT_PATH,
      async (request, reply): Promise<McpProjectsResponseV1 | FastifyReply> => {
        const auth = authorizeMcpRoute(options, request, reply, "read:organization");
        if (!auth.ok) {
          return auth.reply;
        }

        const parsedQuery = organizationCatalogQuerySchema.safeParse(getRawQueryRecord(request));
        if (!parsedQuery.success) {
          return sendInvalidRequest(reply, "Invalid MCP projects query parameters.");
        }

        const includeArchived = parsedQuery.data.includeArchived ?? false;
        const limit = parsedQuery.data.limit ?? MCP_DEFAULT_CATALOG_LIMIT;
        const offset = parsedQuery.data.offset ?? MCP_DEFAULT_OFFSET;
        const orgState = readOrganizationStateForMcp(options.getRepositoryForRead);

        const filtered = includeArchived
          ? orgState.projects
          : orgState.projects.filter((project) => project.archivedAt === null);
        const sliced = sliceWithMcpBounds(filtered, offset, limit);

        return parseMcpProjectsResponseV1({
          contractVersion: CONTRACT_VERSION,
          revision: orgState.revision,
          canUndo: orgState.canUndo,
          includeArchived,
          projects: [...sliced.items],
          resultBounds: sliced.bounds,
          privacyNotice: buildPrivacyNotice(auth.principal, ["projects[].name"]),
        });
      },
    );

    mcpApp.get(
      MCP_CATEGORIES_ENDPOINT_PATH,
      async (request, reply): Promise<McpCategoriesResponseV1 | FastifyReply> => {
        const auth = authorizeMcpRoute(options, request, reply, "read:organization");
        if (!auth.ok) {
          return auth.reply;
        }

        const parsedQuery = organizationCatalogQuerySchema.safeParse(getRawQueryRecord(request));
        if (!parsedQuery.success) {
          return sendInvalidRequest(reply, "Invalid MCP categories query parameters.");
        }

        const includeArchived = parsedQuery.data.includeArchived ?? false;
        const limit = parsedQuery.data.limit ?? MCP_DEFAULT_CATALOG_LIMIT;
        const offset = parsedQuery.data.offset ?? MCP_DEFAULT_OFFSET;
        const orgState = readOrganizationStateForMcp(options.getRepositoryForRead);

        const filtered = includeArchived
          ? orgState.categories
          : orgState.categories.filter((category) => category.archivedAt === null);
        const sliced = sliceWithMcpBounds(filtered, offset, limit);

        return parseMcpCategoriesResponseV1({
          contractVersion: CONTRACT_VERSION,
          revision: orgState.revision,
          canUndo: orgState.canUndo,
          includeArchived,
          categories: [...sliced.items],
          resultBounds: sliced.bounds,
          privacyNotice: buildPrivacyNotice(auth.principal, ["categories[].name"]),
        });
      },
    );

    mcpApp.get(
      MCP_RULES_ENDPOINT_PATH,
      async (request, reply): Promise<McpRulesResponseV1 | FastifyReply> => {
        const auth = authorizeMcpRoute(options, request, reply, "read:rules");
        if (!auth.ok) {
          return auth.reply;
        }

        const parsedQuery = rulesCatalogQuerySchema.safeParse(getRawQueryRecord(request));
        if (!parsedQuery.success) {
          return sendInvalidRequest(reply, "Invalid MCP rules query parameters.");
        }

        const includeDisabled = parsedQuery.data.includeDisabled ?? true;
        const limit = parsedQuery.data.limit ?? MCP_DEFAULT_CATALOG_LIMIT;
        const offset = parsedQuery.data.offset ?? MCP_DEFAULT_OFFSET;

        const repo = options.getRepositoryForRead();
        const rulesState =
          repo !== null
            ? repo.listRules()
            : {
                revision: 0,
                canUndo: false,
                rules: [],
              };

        const projected = projectMcpRules(rulesState.rules, {
          includeDisabled,
          allowRulePatterns: auth.principal.redactionPolicy.allowRulePatterns,
          offset,
          limit,
        });

        return parseMcpRulesResponseV1({
          contractVersion: CONTRACT_VERSION,
          revision: rulesState.revision,
          canUndo: rulesState.canUndo,
          includeDisabled,
          rules: [...projected.items],
          resultBounds: projected.bounds,
          privacyNotice: buildPrivacyNotice(auth.principal, [
            "rules[].name",
            "rules[].conditions[].value",
          ]),
        });
      },
    );

    mcpApp.get(
      MCP_REPORT_SUMMARY_ENDPOINT_PATH,
      async (request, reply): Promise<McpReportSummaryResponseV1 | FastifyReply> => {
        const auth = authorizeMcpRoute(options, request, reply, "read:reports");
        if (!auth.ok) {
          return auth.reply;
        }

        const { timelinePart, extraPart } = splitTimelineAndExtraQuery(getRawQueryRecord(request), [
          "basis",
          "projectId",
          "categoryId",
          "rowLimit",
          "intervalLimit",
          "intervalOffset",
        ]);
        const parsedTimeline = timelineHttpQueryV1Schema.safeParse(timelinePart);
        if (!parsedTimeline.success) {
          return sendInvalidRequest(reply, "Invalid MCP report date or range parameters.");
        }
        const parsedExtra = reportSummaryExtraQuerySchema.safeParse(extraPart);
        if (!parsedExtra.success) {
          return sendInvalidRequest(
            reply,
            "Invalid MCP report basis, filter, or pagination parameters.",
          );
        }

        const basis = parsedExtra.data.basis ?? "edited";
        const filter = {
          projectId: parsedExtra.data.projectId ?? null,
          categoryId: parsedExtra.data.categoryId ?? null,
        };

        const read = await readReportSummaryForQuery(parsedTimeline.data, { basis, filter }, reply, {
          reportingTimeZone: options.reportingTimeZone,
          activityWatchAdapter: options.activityWatchAdapter,
          getRepositoryForRead: options.getRepositoryForRead,
          maxRangeMs: effectiveMaxRangeMs,
        });
        if (!read.ok) {
          return read.reply;
        }

        const projected = projectMcpReportBreakdowns(read.report, {
          rowLimit: parsedExtra.data.rowLimit ?? MCP_DEFAULT_REPORT_ROW_LIMIT,
          intervalLimit: parsedExtra.data.intervalLimit ?? MCP_DEFAULT_REPORT_INTERVAL_LIMIT,
          intervalOffset: parsedExtra.data.intervalOffset ?? MCP_DEFAULT_OFFSET,
        });

        return parseMcpReportSummaryResponseV1({
          contractVersion: CONTRACT_VERSION,
          basis: read.report.basis,
          reportingTimeZone: read.report.reportingTimeZone,
          device: read.evidence.device,
          query: read.responseQuery,
          range: read.report.range,
          state: read.evidence.state,
          truncated: read.evidence.truncated,
          incompleteRanges: read.evidence.incompleteRanges,
          ...getOptionalWebIncompleteRangesField(read.evidence),
          revision: read.deviceState.revision,
          filter: read.report.filter,
          totals: read.report.totals,
          byCategory: [...projected.byCategory],
          byProject: [...projected.byProject],
          byAttribution: [...projected.byAttribution],
          byDay: [...projected.byDay],
          intervals: [...projected.intervals],
          resultBounds: projected.resultBounds,
          privacyNotice: buildPrivacyNotice(auth.principal, [
            "device.deviceId",
            "device.hostname",
            "byCategory[].name",
            "byProject[].name",
            "byAttribution[].label",
            "byAttribution[].viaApps[]",
            "intervals[].label",
            "intervals[].viaApp",
            "intervals[].workBlockLabel",
          ]),
        });
      },
    );

    async function rejectWithoutAnyWriteScopePreParsing(
      request: FastifyRequest,
      reply: FastifyReply,
      payload: unknown,
    ): Promise<unknown> {
      const auth = authorizeMcpRoute(options, request, reply);
      if (!auth.ok) {
        return auth.reply;
      }
      const hasAnyWriteScope = MCP_WRITE_PROPOSAL_SCOPES.some((scope) =>
        auth.principal.scopeSet.has(scope),
      );
      if (!hasAnyWriteScope) {
        return reply.code(403).send(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: "forbidden",
            message:
              'Local MCP token lacks a write-proposal scope ("write:entries", "write:organization", or "write:rules").',
          }),
        );
      }
      return payload;
    }

    mcpApp.post(
      MCP_PROPOSALS_ENDPOINT_PATH,
      { preParsing: rejectWithoutAnyWriteScopePreParsing },
      async (request, reply): Promise<McpProposalResponseV1 | FastifyReply> => {
        const baseAuth = authorizeMcpRoute(options, request, reply);
        if (!baseAuth.ok) {
          return baseAuth.reply;
        }

        const parsedBody = createAgentProposalRequestV1Schema.safeParse(request.body);
        if (!parsedBody.success) {
          return sendInvalidRequest(reply, "Invalid MCP edit proposal payload.");
        }

        const requiredWriteScope = getRequiredWriteScopeForOperation(parsedBody.data.operation);
        const writeAuth = authorizeMcpRoute(options, request, reply, requiredWriteScope);
        if (!writeAuth.ok) {
          return writeAuth.reply;
        }

        const requiredReadScopes = getRequiredReadScopesForOperation(parsedBody.data.operation);
        for (const requiredReadScope of requiredReadScopes) {
          const readAuth = authorizeMcpRoute(options, request, reply, requiredReadScope);
          if (!readAuth.ok) {
            return readAuth.reply;
          }
        }
        const auth = writeAuth;

        let rulesDryRun: PrecomputedRulesDryRun | undefined;
        if (parsedBody.data.operation === "replace-rules") {
          // Prevent blind boolean oracle exfiltration of private window titles or URLs:
          // candidate rules matching title or url require the corresponding sensitive read scope.
          for (const rule of parsedBody.data.payload.rules) {
            for (const cond of rule.conditions) {
              if (cond.field === "title" && !auth.principal.redactionPolicy.allowTitles) {
                return reply.code(403).send(
                  parseApiErrorResponseV1({
                    contractVersion: CONTRACT_VERSION,
                    code: "forbidden",
                    message:
                      'Proposing rules with "title" conditions requires the "read:titles" scope.',
                  }),
                );
              }
              if (cond.field === "url" && !auth.principal.redactionPolicy.allowUrls) {
                return reply.code(403).send(
                  parseApiErrorResponseV1({
                    contractVersion: CONTRACT_VERSION,
                    code: "forbidden",
                    message:
                      'Proposing rules with "url" conditions requires the "read:urls" scope.',
                  }),
                );
              }
            }
          }

          // Fail fast on invalid candidate rulesets before contacting ActivityWatch.
          const orgState = readOrganizationStateForMcp(options.getRepositoryForRead);
          const preValidation = validateAssignmentRuleset(parsedBody.data.payload.rules, {
            projects: orgState.projects,
            categories: orgState.categories,
          });
          if (!preValidation.valid) {
            const firstIssue = preValidation.issues[0];
            return sendInvalidRequest(
              reply,
              firstIssue !== undefined
                ? `Invalid candidate assignment rules (${firstIssue.code}): ${firstIssue.message}`
                : "Invalid candidate assignment rules.",
            );
          }

          const computed = await computeRulesDryRunPreview(
            {
              query: parsedBody.data.payload.query,
              rules: parsedBody.data.payload.rules,
              ...(parsedBody.data.payload.maxExamples !== undefined
                ? { maxExamples: parsedBody.data.payload.maxExamples }
                : {}),
            },
            reply,
            {
              reportingTimeZone: options.reportingTimeZone,
              activityWatchAdapter: options.activityWatchAdapter,
              getRepositoryForRead: options.getRepositoryForRead,
              maxRangeMs: effectiveMaxRangeMs,
              maxRangeErrorMessage: `MCP rule preview range cannot exceed ${String(MCP_MAX_RANGE_DAYS)} days (336 hours).`,
            },
          );
          if (!computed.ok) {
            return computed.reply;
          }
          if (!computed.preview.validation.valid) {
            const firstIssue = computed.preview.validation.issues[0];
            return sendInvalidRequest(
              reply,
              firstIssue !== undefined
                ? `Invalid candidate assignment rules (${firstIssue.code}): ${firstIssue.message}`
                : "Invalid candidate assignment rules.",
            );
          }
          rulesDryRun = computed.dryRun;
        }

        try {
          const repo = await options.getRepositoryForWrite();
          const created = repo.createAgentProposal({
            tokenId: auth.principal.id,
            tokenLabel: auth.principal.label,
            request: parsedBody.data,
            ttlMs: options.mcpProposalTtlMs,
            ...(rulesDryRun !== undefined ? { rulesDryRun } : {}),
          });
          const redacted = redactAgentProposalForMcp(created, auth.principal.redactionPolicy);
          return reply.code(201).send(
            parseMcpProposalResponseV1({
              contractVersion: CONTRACT_VERSION,
              proposal: redacted,
              approvalNotice: MCP_PROPOSAL_UI_APPROVAL_NOTICE,
              privacyNotice: buildPrivacyNotice(auth.principal, PROPOSAL_UNTRUSTED_FIELDS),
            }),
          );
        } catch (error: unknown) {
          return sendStorageError(reply, error);
        }
      },
    );

    mcpApp.get(
      MCP_PROPOSALS_ENDPOINT_PATH,
      async (request, reply): Promise<McpProposalsListResponseV1 | FastifyReply> => {
        const auth = authorizeMcpRoute(options, request, reply);
        if (!auth.ok) {
          return auth.reply;
        }

        const parsedQuery = proposalsListQuerySchema.safeParse(getRawQueryRecord(request));
        if (!parsedQuery.success) {
          return sendInvalidRequest(reply, "Invalid MCP proposals query parameters.");
        }

        const limit = parsedQuery.data.limit ?? MCP_DEFAULT_CATALOG_LIMIT;
        const offset = parsedQuery.data.offset ?? MCP_DEFAULT_OFFSET;
        const repo = options.getRepositoryForRead();
        if (repo === null) {
          const emptySlice = sliceWithMcpBounds([], offset, limit);
          return parseMcpProposalsListResponseV1({
            contractVersion: CONTRACT_VERSION,
            currentRevision: 0,
            proposals: [],
            resultBounds: emptySlice.bounds,
            privacyNotice: buildPrivacyNotice(auth.principal, PROPOSALS_LIST_UNTRUSTED_FIELDS),
          });
        }

        const state = repo.listAgentProposals({
          tokenId: auth.principal.id,
          ...(parsedQuery.data.status !== undefined ? { status: parsedQuery.data.status } : {}),
          limit,
          offset,
        });
        const returnedCount = state.proposals.length;
        const truncated = offset + returnedCount < state.totalCount;
        const redactedItems = state.proposals.map((item) =>
          redactAgentProposalForMcp(item, auth.principal.redactionPolicy),
        );

        return parseMcpProposalsListResponseV1({
          contractVersion: CONTRACT_VERSION,
          currentRevision: state.currentRevision,
          proposals: redactedItems,
          resultBounds: {
            limit,
            offset,
            returnedCount,
            totalCount: state.totalCount,
            truncated,
          },
          privacyNotice: buildPrivacyNotice(auth.principal, PROPOSALS_LIST_UNTRUSTED_FIELDS),
        });
      },
    );

    mcpApp.get<{ Params: { readonly proposalId: string } }>(
      `${MCP_PROPOSALS_ENDPOINT_PATH}/:proposalId`,
      async (request, reply): Promise<McpProposalResponseV1 | FastifyReply> => {
        const auth = authorizeMcpRoute(options, request, reply);
        if (!auth.ok) {
          return auth.reply;
        }
        const proposalId = request.params.proposalId.trim();
        if (!SAFE_PROPOSAL_ID_RE.test(proposalId)) {
          return sendInvalidRequest(reply, "Invalid proposal identifier.");
        }

        const repo = options.getRepositoryForRead();
        const found = repo?.getAgentProposal(proposalId) ?? null;
        if (found === null || found.tokenId !== auth.principal.id) {
          return reply.code(404).send(
            parseApiErrorResponseV1({
              contractVersion: CONTRACT_VERSION,
              code: "not-found",
              message: `Agent proposal "${proposalId}" was not found.`,
            }),
          );
        }

        return parseMcpProposalResponseV1({
          contractVersion: CONTRACT_VERSION,
          proposal: redactAgentProposalForMcp(found, auth.principal.redactionPolicy),
          approvalNotice: MCP_PROPOSAL_UI_APPROVAL_NOTICE,
          privacyNotice: buildPrivacyNotice(auth.principal, PROPOSAL_UNTRUSTED_FIELDS),
        });
      },
    );

    mcpApp.post<{ Params: { readonly proposalId: string } }>(
      `${MCP_PROPOSALS_ENDPOINT_PATH}/:proposalId/cancel`,
      { preParsing: rejectWithoutAnyWriteScopePreParsing },
      async (request, reply): Promise<McpProposalResponseV1 | FastifyReply> => {
        const auth = authorizeMcpRoute(options, request, reply);
        if (!auth.ok) {
          return auth.reply;
        }
        const proposalId = request.params.proposalId.trim();
        if (!SAFE_PROPOSAL_ID_RE.test(proposalId)) {
          return sendInvalidRequest(reply, "Invalid proposal identifier.");
        }

        const readRepo = options.getRepositoryForRead();
        const existing = readRepo?.getAgentProposal(proposalId) ?? null;
        if (existing === null || existing.tokenId !== auth.principal.id) {
          return reply.code(404).send(
            parseApiErrorResponseV1({
              contractVersion: CONTRACT_VERSION,
              code: "not-found",
              message: `Agent proposal "${proposalId}" was not found.`,
            }),
          );
        }

        const requiredScope = getRequiredWriteScopeForOperation(existing.operation);
        const scopeAuth = authorizeMcpRoute(options, request, reply, requiredScope);
        if (!scopeAuth.ok) {
          return scopeAuth.reply;
        }

        try {
          const repo = await options.getRepositoryForWrite();
          const cancelled = repo.cancelAgentProposal(proposalId, {
            tokenId: auth.principal.id,
          });
          return parseMcpProposalResponseV1({
            contractVersion: CONTRACT_VERSION,
            proposal: redactAgentProposalForMcp(cancelled, auth.principal.redactionPolicy),
            approvalNotice: "Proposal cancelled before human approval; no saved data was modified.",
            privacyNotice: buildPrivacyNotice(auth.principal, PROPOSAL_UNTRUSTED_FIELDS),
          });
        } catch (error: unknown) {
          return sendStorageError(reply, error);
        }
      },
    );
  });
}
