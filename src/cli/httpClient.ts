import { Buffer } from "node:buffer";
import { autopilotPaths, autoTriggerResponse, type RunAutopilot } from "../contracts/autopilot.ts";
import {
  DEVICES_ENDPOINT_PATH,
  HEALTH_ENDPOINT_PATH,
  parseDevicesResponseV1,
  parseHealthResponseV1,
  type DevicesResponseV1,
  type HealthResponseV1,
} from "../contracts/index.ts";
import { isLoopbackHost, stripTrailingSlashes } from "../server/config.ts";

const MAX_CLI_HTTP_RESPONSE_BYTES = 262_144;

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function assertCliLoopbackUrl(rawUrl: string, label = "Daysplice service URL"): string {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || hasControlChars(trimmed)) {
    throw new Error(`Invalid ${label}: expected a loopback http:// or https:// URL.`);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid ${label}: expected a valid loopback http:// or https:// URL.`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Invalid ${label} protocol "${parsed.protocol}": only http: and https: are allowed.`);
  }
  if (!isLoopbackHost(parsed.hostname)) {
    throw new Error(
      `${label} must target a loopback host (127.0.0.1, localhost, ::1). Received "${parsed.hostname}".`,
    );
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error(`${label} must not contain embedded credentials.`);
  }
  if (parsed.search !== "" || parsed.hash !== "") {
    throw new Error(`${label} must not contain a query string or fragment.`);
  }
  return `${parsed.origin}${stripTrailingSlashes(parsed.pathname)}`;
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  if (response.body === null) {
    return "";
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value !== undefined) {
        total += value.byteLength;
        if (total > maxBytes) {
          throw new Error(`Response exceeded ${String(maxBytes)}-byte limit.`);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function triggerAutopilot(url: string, token: string, action: "runs" | "status" | "pause" | "resume", timeout: number, input?: RunAutopilot) {
  const base = assertCliLoopbackUrl(url);
  if (new URL(base).pathname !== "/") throw new Error("Use the loopback service origin without a path.");
  const response = await fetch(`${new URL(base).origin}${autopilotPaths[action]}`, {
    method: action === "status" ? "GET" : "POST", redirect: "error", signal: AbortSignal.timeout(timeout),
    headers: { origin: new URL(base).origin, authorization: `Bearer ${token}`, accept: "application/json", ...(input ? { "content-type": "application/json" } : {}) },
    ...(input ? { body: JSON.stringify(input) } : {}),
  }).catch(() => null);
  if (!response) return null;
  const text = await readBoundedText(response, MAX_CLI_HTTP_RESPONSE_BYTES);
  if (!response.ok) throw new Error(`Autopilot request rejected (HTTP ${response.status}). Check your trigger file and date.`);
  return autoTriggerResponse.parse(JSON.parse(text));
}

async function fetchLoopbackJson(url: string, timeoutMs: number): Promise<unknown> {
  const response = await fetch(url, {
    method: "GET",
    redirect: "error",
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await readBoundedText(response, MAX_CLI_HTTP_RESPONSE_BYTES);
  if (!response.ok) {
    throw new Error(`HTTP ${String(response.status)} from ${url}`);
  }
  return JSON.parse(text) as unknown;
}

export interface DayspliceServiceProbeResult {
  readonly url: string;
  readonly reachable: boolean;
  readonly health: HealthResponseV1 | null;
  readonly devices: DevicesResponseV1 | null;
  readonly error: string | null;
}

export async function probeDayspliceService(options: {
  readonly serviceUrl: string;
  readonly timeoutMs: number;
}): Promise<DayspliceServiceProbeResult> {
  const normalizedUrl = assertCliLoopbackUrl(options.serviceUrl, "Daysplice service URL");
  try {
    const healthRaw = await fetchLoopbackJson(
      `${normalizedUrl}${HEALTH_ENDPOINT_PATH}`,
      options.timeoutMs,
    );
    const health = parseHealthResponseV1(healthRaw);

    let devices: DevicesResponseV1 | null = null;
    try {
      const devicesRaw = await fetchLoopbackJson(
        `${normalizedUrl}${DEVICES_ENDPOINT_PATH}`,
        options.timeoutMs,
      );
      devices = parseDevicesResponseV1(devicesRaw);
    } catch {
      // Service is reachable even if ActivityWatch upstream is offline
      devices = null;
    }

    return {
      url: normalizedUrl,
      reachable: true,
      health,
      devices,
      error: null,
    };
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : `Could not reach Daysplice service at ${normalizedUrl}.`;
    return {
      url: normalizedUrl,
      reachable: false,
      health: null,
      devices: null,
      error: message,
    };
  }
}
