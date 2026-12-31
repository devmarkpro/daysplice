import {
  apiErrorResponseV1Schema,
  MCP_ACTIVITY_ENDPOINT_PATH,
  MCP_CAPABILITIES_ENDPOINT_PATH,
  MCP_CATEGORIES_ENDPOINT_PATH,
  MCP_DEVICES_ENDPOINT_PATH,
  MCP_MAX_RESPONSE_BYTES,
  MCP_PROJECTS_ENDPOINT_PATH,
  MCP_REPORT_SUMMARY_ENDPOINT_PATH,
  MCP_RULES_ENDPOINT_PATH,
  MCP_TIMELINE_ENDPOINT_PATH,
  parseMcpCapabilitiesResponseV1,
  parseMcpCategoriesResponseV1,
  parseMcpDevicesResponseV1,
  parseMcpEditedTimelineResponseV1,
  parseMcpObservedActivityResponseV1,
  parseMcpProjectsResponseV1,
  parseMcpReportSummaryResponseV1,
  parseMcpRulesResponseV1,
  type ApiErrorCodeV1,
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
  type McpListRulesToolInputV1,
  type McpObservedActivityResponseV1,
  type McpProjectsResponseV1,
  type McpReportSummaryResponseV1,
  type McpRulesResponseV1,
} from "../contracts/index.ts";
import { assertLoopbackServiceUrl } from "./config.ts";

export interface McpApiClientOptions {
  readonly serviceUrl: string;
  readonly token: string;
  readonly requestTimeoutMs?: number;
  readonly maxResponseBytes?: number;
}

export class McpApiClientError extends Error {
  readonly code: McpErrorCodeV1;
  readonly httpStatus: number | undefined;

  constructor(code: McpErrorCodeV1, message: string, httpStatus?: number) {
    super(message);
    this.name = "McpApiClientError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface DayspliceMcpApiClient {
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
}

const ALLOWED_MCP_PATHS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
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
]);

function mapApiErrorCodeToMcpCode(code: ApiErrorCodeV1): McpErrorCodeV1 {
  switch (code) {
    case "invalid-request":
    case "unauthorized":
    case "forbidden":
    case "not-found":
    case "device-not-found":
    case "response-too-large":
    case "activitywatch-unavailable":
    case "activitywatch-auth-required":
    case "activitywatch-invalid-response":
    case "internal-error":
      return code;
    case "method-not-allowed":
      return "read-only-mode";
    case "entry-conflict":
    case "revision-conflict":
      return "invalid-request";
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

function buildValidatedMcpUrl(
  baseOrigin: string,
  endpointPath: string,
  queryEntries: Readonly<Record<string, string | number | boolean | undefined>>,
): string {
  const allowedKeys = ALLOWED_MCP_PATHS.get(endpointPath);
  if (allowedKeys === undefined) {
    throw new McpApiClientError("invalid-request", "Blocked unlisted MCP API endpoint path.");
  }

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(queryEntries)) {
    if (value === undefined) {
      continue;
    }
    if (!allowedKeys.has(key)) {
      throw new McpApiClientError(
        "invalid-request",
        `Blocked unexpected MCP API query parameter "${key}".`,
      );
    }
    params.set(key, String(value));
  }

  const querySuffix = params.size > 0 ? `?${params.toString()}` : "";
  const parsedBase = new URL(`${baseOrigin}/`);
  const resolved = new URL(`${endpointPath}${querySuffix}`, parsedBase.origin);
  if (resolved.origin !== parsedBase.origin || resolved.pathname !== endpointPath) {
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

  async function getJson<T>(
    endpointPath: string,
    query: Readonly<Record<string, string | number | boolean | undefined>>,
    parse: (raw: unknown) => T,
    callerSignal?: AbortSignal,
  ): Promise<T> {
    const url = buildValidatedMcpUrl(baseOrigin, endpointPath, query);
    const timeoutSignal = AbortSignal.timeout(requestTimeoutMs);
    const signal =
      callerSignal !== undefined
        ? AbortSignal.any([callerSignal, timeoutSignal])
        : timeoutSignal;

    let response: Response;
    let rawText: string;
    try {
      response = await fetch(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: authorizationHeader,
        },
        redirect: "error",
        cache: "no-store",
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
  };
}
