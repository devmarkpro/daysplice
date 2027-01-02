import { CORRECTIONS_PATH } from "../../contracts/corrections.ts";
import { autopilotPaths } from "../../contracts/autopilot.ts";
import { pushPath } from "../../contracts/webPush.ts";
import { AI_BRIEF_PATH, AI_GENERATE_BRIEF_PATH } from "../../contracts/aiBrief.ts";
import { NARRATIVE_PATH, NARRATIVE_GENERATE_PATH } from "../../contracts/aiNarrative.ts";
import { AI_ASSIGNMENTS_PATH, AI_ASSIGNMENTS_GENERATE_PATH, AI_ASSIGNMENTS_APPLY_PATH } from "../../contracts/aiAssignments.ts";
import { AI_CATALOG_GENERATE_PATH, AI_CATALOG_PATH, AI_CATALOG_REVIEW_PATH, AI_STARTER_PATH } from "../../contracts/aiCatalog.ts";
import { AI_TITLES_PATH, AI_TITLES_GENERATE_PATH, AI_TITLES_REVIEW_PATH } from "../../contracts/aiTitles.ts";
import {
  AI_PROVIDER_IDS,
  AI_POLICY_ENDPOINT_PATH, AI_PACKETS_PREVIEW_ENDPOINT_PATH, AI_PACKETS_VERIFY_ENDPOINT_PATH, AI_RUNS_ENDPOINT_PATH,
  AI_PROVIDERS_ENDPOINT_PATH,
  buildAiProviderTestEndpointPath,
  DEVICE_ACTIVITY_ENDPOINT_PATH,
  WATCHER_EVIDENCE_PATH,
  DEVICES_ENDPOINT_PATH,
  EDIT_BATCH_ASSIGN_ENDPOINT_PATH,
  EDIT_CATEGORIES_ENDPOINT_PATH,
  EDIT_CORRECT_ENDPOINT_PATH,
  EDIT_ENTRIES_ENDPOINT_PATH,
  EDIT_ENTRIES_MERGE_ENDPOINT_PATH,
  EDIT_HIDE_ENDPOINT_PATH,
  EDIT_ORGANIZATION_ENDPOINT_PATH,
  EDIT_OVERRIDES_ENDPOINT_PATH,
  EDIT_PROJECTS_ENDPOINT_PATH,
  EDIT_PROPOSALS_ENDPOINT_PATH,
  EDIT_RESTORE_ENDPOINT_PATH,
  EDIT_REVISIONS_ENDPOINT_PATH,
  EDIT_RULES_ENDPOINT_PATH,
  EDIT_RULES_PREVIEW_ENDPOINT_PATH,
  EDIT_UNDO_ENDPOINT_PATH,
  EDIT_WORK_BLOCKS_ENDPOINT_PATH,
  EDIT_WORK_BLOCKS_MERGE_ENDPOINT_PATH,
  EDIT_WORK_BLOCKS_REPAIR_ENDPOINT_PATH,
  EDITED_TIMELINE_ENDPOINT_PATH,
  HEALTH_ENDPOINT_PATH,
  ICON_CACHE_ENDPOINT_PATH,
  ICON_CACHE_REFRESH_ENDPOINT_PATH,
  REPORTS_ROLLUP_ENDPOINT_PATH,
  REPORTS_SUMMARY_ENDPOINT_PATH,
  SESSION_ENDPOINT_PATH,
  SETTINGS_ENDPOINT_PATH,
  TIMELINE_ENDPOINT_PATH,
} from "../../contracts/index.ts";
import type { ClientTransport, TransportRequest, TransportResponse } from "./transport.ts";

export interface HttpTransportOptions {
  readonly baseUrl?: string;
}

const STATIC_API_PATHS: ReadonlyMap<string, string> = new Map([
  [HEALTH_ENDPOINT_PATH, HEALTH_ENDPOINT_PATH],
  [DEVICES_ENDPOINT_PATH, DEVICES_ENDPOINT_PATH],
  [WATCHER_EVIDENCE_PATH, WATCHER_EVIDENCE_PATH],
  [DEVICE_ACTIVITY_ENDPOINT_PATH, DEVICE_ACTIVITY_ENDPOINT_PATH],
  [TIMELINE_ENDPOINT_PATH, TIMELINE_ENDPOINT_PATH],
  [SESSION_ENDPOINT_PATH, SESSION_ENDPOINT_PATH],
  [SETTINGS_ENDPOINT_PATH, SETTINGS_ENDPOINT_PATH],
  [AI_PROVIDERS_ENDPOINT_PATH, AI_PROVIDERS_ENDPOINT_PATH],
  [AI_BRIEF_PATH, AI_BRIEF_PATH],
  [NARRATIVE_PATH, NARRATIVE_PATH],
  [NARRATIVE_GENERATE_PATH, NARRATIVE_GENERATE_PATH],
  [AI_ASSIGNMENTS_PATH, AI_ASSIGNMENTS_PATH],
  [AI_ASSIGNMENTS_GENERATE_PATH, AI_ASSIGNMENTS_GENERATE_PATH],
  [AI_ASSIGNMENTS_APPLY_PATH, AI_ASSIGNMENTS_APPLY_PATH],
  [CORRECTIONS_PATH, CORRECTIONS_PATH],
  [AI_STARTER_PATH, AI_STARTER_PATH],
  [AI_CATALOG_PATH, AI_CATALOG_PATH],
  [AI_CATALOG_GENERATE_PATH, AI_CATALOG_GENERATE_PATH],
  [AI_CATALOG_REVIEW_PATH, AI_CATALOG_REVIEW_PATH],
  [AI_TITLES_PATH, AI_TITLES_PATH],
  [AI_TITLES_GENERATE_PATH, AI_TITLES_GENERATE_PATH],
  [AI_TITLES_REVIEW_PATH, AI_TITLES_REVIEW_PATH],
  [AI_GENERATE_BRIEF_PATH, AI_GENERATE_BRIEF_PATH],
  [AI_POLICY_ENDPOINT_PATH, AI_POLICY_ENDPOINT_PATH],
  [pushPath, pushPath],
  ...Object.values(autopilotPaths).map((path) => [path, path] as const),
  [AI_PACKETS_PREVIEW_ENDPOINT_PATH, AI_PACKETS_PREVIEW_ENDPOINT_PATH],
  [AI_PACKETS_VERIFY_ENDPOINT_PATH, AI_PACKETS_VERIFY_ENDPOINT_PATH],
  [AI_RUNS_ENDPOINT_PATH, AI_RUNS_ENDPOINT_PATH],
  ...AI_PROVIDER_IDS.map((id): readonly [string, string] => {
    const testPath = buildAiProviderTestEndpointPath(id);
    return [testPath, testPath];
  }),
  [ICON_CACHE_ENDPOINT_PATH, ICON_CACHE_ENDPOINT_PATH],
  [ICON_CACHE_REFRESH_ENDPOINT_PATH, ICON_CACHE_REFRESH_ENDPOINT_PATH],
  [EDITED_TIMELINE_ENDPOINT_PATH, EDITED_TIMELINE_ENDPOINT_PATH],
  [REPORTS_SUMMARY_ENDPOINT_PATH, REPORTS_SUMMARY_ENDPOINT_PATH],
  [REPORTS_ROLLUP_ENDPOINT_PATH, REPORTS_ROLLUP_ENDPOINT_PATH],
  [EDIT_REVISIONS_ENDPOINT_PATH, EDIT_REVISIONS_ENDPOINT_PATH],
  [EDIT_ORGANIZATION_ENDPOINT_PATH, EDIT_ORGANIZATION_ENDPOINT_PATH],
  [EDIT_ENTRIES_ENDPOINT_PATH, EDIT_ENTRIES_ENDPOINT_PATH],
  [EDIT_ENTRIES_MERGE_ENDPOINT_PATH, EDIT_ENTRIES_MERGE_ENDPOINT_PATH],
  [EDIT_HIDE_ENDPOINT_PATH, EDIT_HIDE_ENDPOINT_PATH],
  [EDIT_CORRECT_ENDPOINT_PATH, EDIT_CORRECT_ENDPOINT_PATH],
  [EDIT_RESTORE_ENDPOINT_PATH, EDIT_RESTORE_ENDPOINT_PATH],
  [EDIT_PROJECTS_ENDPOINT_PATH, EDIT_PROJECTS_ENDPOINT_PATH],
  [EDIT_CATEGORIES_ENDPOINT_PATH, EDIT_CATEGORIES_ENDPOINT_PATH],
  [EDIT_OVERRIDES_ENDPOINT_PATH, EDIT_OVERRIDES_ENDPOINT_PATH],
  [EDIT_BATCH_ASSIGN_ENDPOINT_PATH, EDIT_BATCH_ASSIGN_ENDPOINT_PATH],
  [EDIT_WORK_BLOCKS_ENDPOINT_PATH, EDIT_WORK_BLOCKS_ENDPOINT_PATH],
  [EDIT_WORK_BLOCKS_MERGE_ENDPOINT_PATH, EDIT_WORK_BLOCKS_MERGE_ENDPOINT_PATH],
  [EDIT_WORK_BLOCKS_REPAIR_ENDPOINT_PATH, EDIT_WORK_BLOCKS_REPAIR_ENDPOINT_PATH],
  [EDIT_PROPOSALS_ENDPOINT_PATH, EDIT_PROPOSALS_ENDPOINT_PATH],
  [EDIT_RULES_ENDPOINT_PATH, EDIT_RULES_ENDPOINT_PATH],
  [EDIT_RULES_PREVIEW_ENDPOINT_PATH, EDIT_RULES_PREVIEW_ENDPOINT_PATH],
  [EDIT_UNDO_ENDPOINT_PATH, EDIT_UNDO_ENDPOINT_PATH],
]);

const DYNAMIC_ID_PREFIXES: readonly string[] = [
  EDIT_ENTRIES_ENDPOINT_PATH,
  EDIT_PROJECTS_ENDPOINT_PATH,
  EDIT_CATEGORIES_ENDPOINT_PATH,
  EDIT_OVERRIDES_ENDPOINT_PATH,
  EDIT_WORK_BLOCKS_ENDPOINT_PATH,
];

const SAFE_RESOURCE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

const ALLOWED_QUERY_KEYS: ReadonlySet<string> = new Set([
  "deviceId",
  "date",
  "start",
  "end",
  "basis",
  "projectId",
  "categoryId",
  "horizon",
  "month",
  "quarter",
  "year",
  "startDate",
  "endDate",
]);

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
}

function resolveAllowedPathname(rawPath: string): string {
  if (/^\/api\/v1\/ai\/autopilot\/runs\/[a-f0-9-]{36}\/rollback$/.test(rawPath)) return rawPath;
  const staticMatch = STATIC_API_PATHS.get(rawPath);
  if (staticMatch !== undefined) {
    return staticMatch;
  }

  for (const prefix of DYNAMIC_ID_PREFIXES) {
    if (!rawPath.startsWith(`${prefix}/`)) {
      continue;
    }
    const remainder = rawPath.slice(prefix.length + 1);
    if (SAFE_RESOURCE_ID_RE.test(remainder)) {
      return `${prefix}/${remainder}`;
    }
    if (prefix === EDIT_ENTRIES_ENDPOINT_PATH && remainder.endsWith("/split")) {
      const idPart = remainder.slice(0, -"/split".length);
      if (SAFE_RESOURCE_ID_RE.test(idPart)) {
        return `${EDIT_ENTRIES_ENDPOINT_PATH}/${idPart}/split`;
      }
    }
    if (prefix === EDIT_WORK_BLOCKS_ENDPOINT_PATH) {
      for (const action of ["split", "convert-to-entry"] as const) {
        const suffix = `/${action}`;
        if (remainder.endsWith(suffix)) {
          const idPart = remainder.slice(0, -suffix.length);
          if (SAFE_RESOURCE_ID_RE.test(idPart)) {
            return `${EDIT_WORK_BLOCKS_ENDPOINT_PATH}/${idPart}/${action}`;
          }
        }
      }
    }
  }

  if (rawPath.startsWith(`${EDIT_PROPOSALS_ENDPOINT_PATH}/`)) {
    const remainder = rawPath.slice(EDIT_PROPOSALS_ENDPOINT_PATH.length + 1);
    for (const action of ["approve", "reject"] as const) {
      const suffix = `/${action}`;
      if (remainder.endsWith(suffix)) {
        const idPart = remainder.slice(0, -suffix.length);
        if (SAFE_RESOURCE_ID_RE.test(idPart)) {
          return `${EDIT_PROPOSALS_ENDPOINT_PATH}/${idPart}/${action}`;
        }
      }
    }
  }

  throw new Error("Blocked unsafe Daysplice API request path.");
}

function buildValidatedRequestUrl(baseUrl: string, requestPath: string): string {
  if (!requestPath.startsWith("/api/v1/") || requestPath.includes("#")) {
    throw new Error("Blocked unsafe Daysplice API request path.");
  }

  const queryIdx = requestPath.indexOf("?");
  const rawPathname = queryIdx >= 0 ? requestPath.slice(0, queryIdx) : requestPath;
  const rawQuery = queryIdx >= 0 ? requestPath.slice(queryIdx + 1) : "";

  const safePathname = resolveAllowedPathname(rawPathname);
  const safeParams = new URLSearchParams();
  if (rawQuery.length > 0) {
    const incoming = new URLSearchParams(rawQuery);
    for (const [key, value] of incoming.entries()) {
      if (!ALLOWED_QUERY_KEYS.has(key)) {
        throw new Error(`Blocked unexpected Daysplice API query parameter "${key}".`);
      }
      safeParams.append(key, value);
    }
  }

  const querySuffix = safeParams.size > 0 ? `?${safeParams.toString()}` : "";
  if (baseUrl.length === 0) {
    return `${safePathname}${querySuffix}`;
  }

  const parsedBase = new URL(`${baseUrl}/`);
  const resolved = new URL(`${safePathname}${querySuffix}`, parsedBase.origin);
  if (resolved.origin !== parsedBase.origin || resolved.pathname !== safePathname) {
    throw new Error("Blocked cross-origin Daysplice API request.");
  }
  return resolved.toString();
}

export function createHttpTransport(options: HttpTransportOptions = {}): ClientTransport {
  const baseUrl = normalizeBaseUrl(options.baseUrl ?? "");

  return {
    async request(request: TransportRequest): Promise<TransportResponse> {
      const url = buildValidatedRequestUrl(baseUrl, request.path);
      const headers: Record<string, string> = {
        Accept: "application/json",
        ...request.headers,
      };
      const hasBody = request.body !== undefined;
      if (hasBody) {
        headers["Content-Type"] = "application/json";
      }

      const init: RequestInit = {
        method: request.method,
        headers,
        credentials: "same-origin",
        cache: "no-store",
        ...(hasBody ? { body: JSON.stringify(request.body) } : {}),
        ...(request.signal !== undefined ? { signal: request.signal } : {}),
      };

      const response = await fetch(url, init);
      const contentType = response.headers.get("content-type") ?? "";
      const rawText = await response.text();

      let body: unknown = rawText;
      if (contentType.toLowerCase().includes("application/json")) {
        try {
          body = JSON.parse(rawText);
        } catch {
          body = rawText;
        }
      }

      return {
        status: response.status,
        body,
      };
    },
  };
}
