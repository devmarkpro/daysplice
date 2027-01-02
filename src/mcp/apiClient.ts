import {
  apiErrorResponseV1Schema,
  entryConflictResponseV1Schema,
  MCP_ACTIVITY_ENDPOINT_PATH,
  MCP_CAPABILITIES_ENDPOINT_PATH,
  MCP_CATEGORIES_ENDPOINT_PATH,
  MCP_DEVICES_ENDPOINT_PATH,
  MCP_MAX_RESPONSE_BYTES,
  MCP_PROJECTS_ENDPOINT_PATH,
  MCP_PROPOSALS_ENDPOINT_PATH,
  MCP_REPORT_SUMMARY_ENDPOINT_PATH,
  MCP_RULES_ENDPOINT_PATH,
  MCP_TIMELINE_ENDPOINT_PATH,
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
  type ApiErrorCodeV1,
  type CreateAgentProposalRequestV1,
  type EntryConflictSummaryV1,
  type McpCapabilitiesResponseV1,
  type McpCategoriesResponseV1,
  type McpDevicesResponseV1,
  type McpEditedTimelineResponseV1,
  type McpErrorCodeV1,
  type McpGetEditedTimelineToolInputV1,
  type McpGetObservedActivityToolInputV1,
  type McpGetReportSummaryToolInputV1,
  type McpListDevicesToolInputV1,
  type McpListOrganizationCatalogToolInputV1,
  type McpListProposalsToolInputV1,
  type McpListRulesToolInputV1,
  type McpObservedActivityResponseV1,
  type McpProjectsResponseV1,
  type McpProposalResponseV1,
  type McpProposalsListResponseV1,
  type McpReportSummaryResponseV1,
  type McpRulesResponseV1,
} from "../contracts/index.ts";
import { assertLoopbackServiceUrl } from "./config.ts";
import { insightPaths, insightResponses, type Insight, type InsightInput, type InsightResult } from "../contracts/mcpInsights.ts";

export interface McpApiClientOptions {
  readonly serviceUrl: string;
  readonly token: string;
  readonly requestTimeoutMs?: number;
  readonly maxResponseBytes?: number;
}

export class McpApiClientError extends Error {
  readonly code: McpErrorCodeV1;
  readonly httpStatus: number | undefined;
  readonly conflicts: readonly EntryConflictSummaryV1[] | undefined;

  constructor(
    code: McpErrorCodeV1,
    message: string,
    httpStatus?: number,
    conflicts?: readonly EntryConflictSummaryV1[],
  ) {
    super(message);
    this.name = "McpApiClientError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.conflicts = conflicts;
  }
}

export interface DayspliceMcpApiClient {
  getInsight<K extends Insight>(kind: K, input: InsightInput<K>, signal?: AbortSignal): Promise<InsightResult<K>>;
  getCapabilities(signal?: AbortSignal): Promise<McpCapabilitiesResponseV1>;
  listDevices(
    input: McpListDevicesToolInputV1,
    signal?: AbortSignal,
  ): Promise<McpDevicesResponseV1>;
  getObservedActivity(
    input: McpGetObservedActivityToolInputV1,
    signal?: AbortSignal,
  ): Promise<McpObservedActivityResponseV1>;
  getEditedTimeline(
    input: McpGetEditedTimelineToolInputV1,
    signal?: AbortSignal,
  ): Promise<McpEditedTimelineResponseV1>;
  listProjects(
    input: McpListOrganizationCatalogToolInputV1,
    signal?: AbortSignal,
  ): Promise<McpProjectsResponseV1>;
  listCategories(
    input: McpListOrganizationCatalogToolInputV1,
    signal?: AbortSignal,
  ): Promise<McpCategoriesResponseV1>;
  listRules(input: McpListRulesToolInputV1, signal?: AbortSignal): Promise<McpRulesResponseV1>;
  getReportSummary(
    input: McpGetReportSummaryToolInputV1,
    signal?: AbortSignal,
  ): Promise<McpReportSummaryResponseV1>;
  createProposal(
    request: CreateAgentProposalRequestV1,
    signal?: AbortSignal,
  ): Promise<McpProposalResponseV1>;
  listProposals(
    input: McpListProposalsToolInputV1,
    signal?: AbortSignal,
  ): Promise<McpProposalsListResponseV1>;
  getProposal(proposalId: string, signal?: AbortSignal): Promise<McpProposalResponseV1>;
  cancelProposal(proposalId: string, signal?: AbortSignal): Promise<McpProposalResponseV1>;
}

const SAFE_PROPOSAL_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

const ALLOWED_MCP_PATHS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  [insightPaths.sessions, new Set(["deviceId", "basis", "date", "projectId", "categoryId", "limit", "offset"])],
  [insightPaths.rollup, new Set(["deviceId", "basis", "horizon", "month", "quarter", "year", "startDate", "endDate", "projectId", "categoryId"])],
  [insightPaths.focus, new Set(["deviceId", "basis", "date", "start", "end", "projectId", "categoryId", "compare"])],
  [insightPaths.artifacts, new Set(["deviceId", "basis", "date", "startDate", "endDate", "projectId", "categoryId"])],
  [insightPaths.watchers, new Set(["deviceId", "date", "limit", "offset"])],
  [insightPaths.runs, new Set(["deviceId", "limit", "offset"])],
  [MCP_CAPABILITIES_ENDPOINT_PATH, new Set()],
  [MCP_DEVICES_ENDPOINT_PATH, new Set(["limit", "offset"])],
  [
    MCP_ACTIVITY_ENDPOINT_PATH,
    new Set(["deviceId", "date", "start", "end", "limit", "offset", "maxSourcesPerSpan"]),
  ],
  [
    MCP_TIMELINE_ENDPOINT_PATH,
    new Set(["deviceId", "date", "start", "end", "limit", "offset", "maxSourcesPerSpan"]),
  ],
  [MCP_PROJECTS_ENDPOINT_PATH, new Set(["includeArchived", "limit", "offset"])],
  [MCP_CATEGORIES_ENDPOINT_PATH, new Set(["includeArchived", "limit", "offset"])],
  [MCP_RULES_ENDPOINT_PATH, new Set(["includeDisabled", "limit", "offset"])],
  [
    MCP_REPORT_SUMMARY_ENDPOINT_PATH,
    new Set([
      "deviceId",
      "date",
      "start",
      "end",
      "basis",
      "projectId",
      "categoryId",
      "rowLimit",
      "intervalLimit",
      "intervalOffset",
    ]),
  ],
  [MCP_PROPOSALS_ENDPOINT_PATH, new Set(["status", "limit", "offset"])],
]);

function mapApiErrorCodeToMcpCode(code: ApiErrorCodeV1): McpErrorCodeV1 {
  switch (code) {
    case "invalid-request":
    case "unauthorized":
    case "forbidden":
    case "insufficient-scope":
    case "not-found":
    case "entry-conflict":
    case "revision-conflict":
    case "duplicate-proposal":
    case "proposal-expired":
    case "proposal-already-resolved":
    case "proposal-queue-full":
    case "device-not-found":
    case "response-too-large":
    case "activitywatch-unavailable":
    case "activitywatch-auth-required":
    case "activitywatch-invalid-response":
    case "internal-error":
      return code;
    case "method-not-allowed":
      return "read-only-mode";
    case "packet-changed":
    case "suggestion-stale":
    case "packet-expired":
      return "internal-error"; // UI-only errors are outside the MCP contract.
  }
}

function mapHttpStatusFallbackCode(status: number): McpErrorCodeV1 {
  if (status === 401) {
    return "unauthorized";
  }
  if (status === 403) {
    return "forbidden";
  }
  if (status === 413) {
    return "response-too-large";
  }
  return "internal-error";
}

function resolveAllowedMcpPath(endpointPath: string): {
  readonly safePath: string;
  readonly allowedQueryKeys: ReadonlySet<string>;
} {
  const staticAllowed = ALLOWED_MCP_PATHS.get(endpointPath);
  if (staticAllowed !== undefined) {
    return { safePath: endpointPath, allowedQueryKeys: staticAllowed };
  }
  if (endpointPath.startsWith(`${MCP_PROPOSALS_ENDPOINT_PATH}/`)) {
    const remainder = endpointPath.slice(MCP_PROPOSALS_ENDPOINT_PATH.length + 1);
    if (SAFE_PROPOSAL_ID_RE.test(remainder)) {
      return {
        safePath: `${MCP_PROPOSALS_ENDPOINT_PATH}/${remainder}`,
        allowedQueryKeys: new Set(),
      };
    }
    if (remainder.endsWith("/cancel")) {
      const idPart = remainder.slice(0, -"/cancel".length);
      if (SAFE_PROPOSAL_ID_RE.test(idPart)) {
        return {
          safePath: `${MCP_PROPOSALS_ENDPOINT_PATH}/${idPart}/cancel`,
          allowedQueryKeys: new Set(),
        };
      }
    }
  }
  throw new McpApiClientError("invalid-request", "Blocked unlisted MCP API endpoint path.");
}

function buildValidatedMcpUrl(
  baseOrigin: string,
  endpointPath: string,
  queryEntries: Readonly<Record<string, string | number | boolean | undefined>>,
): string {
  const { safePath, allowedQueryKeys } = resolveAllowedMcpPath(endpointPath);

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(queryEntries)) {
    if (value === undefined) {
      continue;
    }
    if (!allowedQueryKeys.has(key)) {
      throw new McpApiClientError(
        "invalid-request",
        `Blocked unexpected MCP API query parameter "${key}".`,
      );
    }
    params.set(key, String(value));
  }

  const querySuffix = params.size > 0 ? `?${params.toString()}` : "";
  const parsedBase = new URL(`${baseOrigin}/`);
  const resolved = new URL(`${safePath}${querySuffix}`, parsedBase.origin);
  if (resolved.origin !== parsedBase.origin || resolved.pathname !== safePath) {
    throw new McpApiClientError("invalid-request", "Blocked cross-origin MCP API request.");
  }
  return resolved.toString();
}

async function readBoundedTextResponse(
  response: Response,
  maxBytes: number,
): Promise<string> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      await response.body?.cancel();
      throw new McpApiClientError(
        "response-too-large",
        `Daysplice service response exceeded the ${String(maxBytes)}-byte MCP safety limit. Narrow the time range or lower limit.`,
      );
    }
  }

  if (response.body === null) {
    return "";
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const step = await reader.read();
      if (step.done) {
        break;
      }
      totalBytes += step.value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new McpApiClientError(
          "response-too-large",
          `Daysplice service response exceeded the ${String(maxBytes)}-byte MCP safety limit. Narrow the time range or lower limit.`,
        );
      }
      chunks.push(step.value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(combined);
}

function buildOfflineMessage(serviceOrigin: string): string {
  return `Daysplice local service is offline or unreachable at ${serviceOrigin}. Start Daysplice locally (for example, "npm start" or "npm run dev") and retry. The MCP server never opens SQLite directly.`;
}

export function createDayspliceMcpApiClient(options: McpApiClientOptions): DayspliceMcpApiClient {
  const baseOrigin = assertLoopbackServiceUrl(options.serviceUrl);
  const requestTimeoutMs = options.requestTimeoutMs ?? 10_000;
  const maxResponseBytes = options.maxResponseBytes ?? MCP_MAX_RESPONSE_BYTES;
  const authorizationHeader = `Bearer ${options.token}`;

  async function requestJson<T>(
    method: "GET" | "POST",
    endpointPath: string,
    query: Readonly<Record<string, string | number | boolean | undefined>>,
    parse: (raw: unknown) => T,
    body?: unknown,
    callerSignal?: AbortSignal,
  ): Promise<T> {
    const url = buildValidatedMcpUrl(baseOrigin, endpointPath, query);
    const timeoutSignal = AbortSignal.timeout(requestTimeoutMs);
    const signal =
      callerSignal !== undefined
        ? AbortSignal.any([callerSignal, timeoutSignal])
        : timeoutSignal;

    const headers: Record<string, string> = {
      Accept: "application/json",
      Authorization: authorizationHeader,
    };
    const hasBody = body !== undefined;
    if (hasBody) {
      headers["Content-Type"] = "application/json";
    }

    let response: Response;
    let rawText: string;
    try {
      response = await fetch(url, {
        method,
        headers,
        redirect: "error",
        cache: "no-store",
        ...(hasBody ? { body: JSON.stringify(body) } : {}),
        signal,
      });
      rawText = await readBoundedTextResponse(response, maxResponseBytes);
    } catch (error: unknown) {
      if (error instanceof McpApiClientError) {
        throw error;
      }
      if (callerSignal?.aborted === true) {
        throw new McpApiClientError("internal-error", "MCP request was cancelled.");
      }
      throw new McpApiClientError("service-offline", buildOfflineMessage(baseOrigin));
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      if (response.status >= 400) {
        throw new McpApiClientError(
          mapHttpStatusFallbackCode(response.status),
          `Daysplice local service returned HTTP ${String(response.status)}.`,
          response.status,
        );
      }
      throw new McpApiClientError(
        "internal-error",
        "Daysplice local service returned a malformed JSON response.",
        response.status,
      );
    }

    if (response.status < 200 || response.status >= 300) {
      const conflictErr = entryConflictResponseV1Schema.safeParse(parsedJson);
      if (conflictErr.success) {
        throw new McpApiClientError(
          "entry-conflict",
          conflictErr.data.message,
          response.status,
          conflictErr.data.conflicts,
        );
      }
      const apiErr = apiErrorResponseV1Schema.safeParse(parsedJson);
      if (apiErr.success) {
        throw new McpApiClientError(
          mapApiErrorCodeToMcpCode(apiErr.data.code),
          apiErr.data.message,
          response.status,
        );
      }
      throw new McpApiClientError(
        mapHttpStatusFallbackCode(response.status),
        `Daysplice local service returned HTTP ${String(response.status)}.`,
        response.status,
      );
    }

    try {
      return parse(parsedJson);
    } catch {
      throw new McpApiClientError(
        "internal-error",
        "Daysplice local service response failed MCP v1 contract validation.",
        response.status,
      );
    }
  }

  function getJson<T>(
    endpointPath: string,
    query: Readonly<Record<string, string | number | boolean | undefined>>,
    parse: (raw: unknown) => T,
    callerSignal?: AbortSignal,
  ): Promise<T> {
    return requestJson("GET", endpointPath, query, parse, undefined, callerSignal);
  }

  return {
    getCapabilities(signal) {
      return getJson(MCP_CAPABILITIES_ENDPOINT_PATH, {}, parseMcpCapabilitiesResponseV1, signal);
    },

    listDevices(input, signal) {
      return getJson(
        MCP_DEVICES_ENDPOINT_PATH,
        {
          limit: input.limit,
          offset: input.offset,
        },
        parseMcpDevicesResponseV1,
        signal,
      );
    },

    getObservedActivity(input, signal) {
      return getJson(
        MCP_ACTIVITY_ENDPOINT_PATH,
        {
          deviceId: input.deviceId,
          date: input.date,
          start: input.start,
          end: input.end,
          limit: input.limit,
          offset: input.offset,
          maxSourcesPerSpan: input.maxSourcesPerSpan,
        },
        parseMcpObservedActivityResponseV1,
        signal,
      );
    },

    getEditedTimeline(input, signal) {
      return getJson(
        MCP_TIMELINE_ENDPOINT_PATH,
        {
          deviceId: input.deviceId,
          date: input.date,
          start: input.start,
          end: input.end,
          limit: input.limit,
          offset: input.offset,
          maxSourcesPerSpan: input.maxSourcesPerSpan,
        },
        parseMcpEditedTimelineResponseV1,
        signal,
      );
    },

    listProjects(input, signal) {
      return getJson(
        MCP_PROJECTS_ENDPOINT_PATH,
        {
          includeArchived: input.includeArchived,
          limit: input.limit,
          offset: input.offset,
        },
        parseMcpProjectsResponseV1,
        signal,
      );
    },

    listCategories(input, signal) {
      return getJson(
        MCP_CATEGORIES_ENDPOINT_PATH,
        {
          includeArchived: input.includeArchived,
          limit: input.limit,
          offset: input.offset,
        },
        parseMcpCategoriesResponseV1,
        signal,
      );
    },

    listRules(input, signal) {
      return getJson(
        MCP_RULES_ENDPOINT_PATH,
        {
          includeDisabled: input.includeDisabled,
          limit: input.limit,
          offset: input.offset,
        },
        parseMcpRulesResponseV1,
        signal,
      );
    },

    getInsight<K extends Insight>(kind: K, input: InsightInput<K>, signal?: AbortSignal) {
      return getJson(insightPaths[kind], input, (value) => insightResponses[kind].parse(value) as InsightResult<K>, signal);
    },
    getReportSummary(input, signal) {
      return getJson(
        MCP_REPORT_SUMMARY_ENDPOINT_PATH,
        {
          deviceId: input.deviceId,
          date: input.date,
          start: input.start,
          end: input.end,
          basis: input.basis,
          projectId: input.projectId,
          categoryId: input.categoryId,
          rowLimit: input.rowLimit,
          intervalLimit: input.intervalLimit,
          intervalOffset: input.intervalOffset,
        },
        parseMcpReportSummaryResponseV1,
        signal,
      );
    },

    createProposal(request, signal) {
      return requestJson(
        "POST",
        MCP_PROPOSALS_ENDPOINT_PATH,
        {},
        parseMcpProposalResponseV1,
        request,
        signal,
      );
    },

    listProposals(input, signal) {
      return getJson(
        MCP_PROPOSALS_ENDPOINT_PATH,
        {
          status: input.status,
          limit: input.limit,
          offset: input.offset,
        },
        parseMcpProposalsListResponseV1,
        signal,
      );
    },

    getProposal(proposalId, signal) {
      if (!SAFE_PROPOSAL_ID_RE.test(proposalId)) {
        return Promise.reject(
          new McpApiClientError("invalid-request", "Invalid proposal identifier."),
        );
      }
      return getJson(
        `${MCP_PROPOSALS_ENDPOINT_PATH}/${proposalId}`,
        {},
        parseMcpProposalResponseV1,
        signal,
      );
    },

    cancelProposal(proposalId, signal) {
      if (!SAFE_PROPOSAL_ID_RE.test(proposalId)) {
        return Promise.reject(
          new McpApiClientError("invalid-request", "Invalid proposal identifier."),
        );
      }
      return requestJson(
        "POST",
        `${MCP_PROPOSALS_ENDPOINT_PATH}/${proposalId}/cancel`,
        {},
        parseMcpProposalResponseV1,
        {},
        signal,
      );
    },
  };
}
