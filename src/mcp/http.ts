import { Buffer } from "node:buffer";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CONTRACT_VERSION, MCP_MAX_RESPONSE_BYTES } from "../contracts/index.ts";
import { createDayspliceMcpApiClient } from "./apiClient.ts";
import { assertLoopbackServiceUrl } from "./config.ts";
import { createDayspliceMcpServer } from "./server.ts";

const DEFAULT_HTTP_REQUEST_TIMEOUT_MS = 10_000;
const MAX_JSONRPC_ID_BYTES = 128;

export interface DayspliceMcpHttpRequestContext {
  readonly request: Request;
  readonly token: string;
  readonly serviceUrl: string;
  readonly parsedBody?: unknown;
  readonly signal?: AbortSignal;
}

export type DayspliceMcpHttpHandler = (
  context: DayspliceMcpHttpRequestContext,
) => Promise<Response>;

export interface CreateDayspliceMcpHttpHandlerOptions {
  readonly serverVersion: string;
  readonly allowWriteProposals?: boolean;
  readonly requestTimeoutMs?: number;
  readonly maxRequestBodyBytes?: number;
  readonly maxResponseBytes?: number;
}

function buildJsonRpcErrorResponse(status: number, code: number, message: string): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code, message },
      id: null,
    }),
    {
      status,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
      },
    },
  );
}

function buildAbortedJsonRpcResponse(): Response {
  return buildJsonRpcErrorResponse(499, -32000, "MCP HTTP request was cancelled.");
}

function buildResponseTooLargeResponse(maxBytes: number): Response {
  return new Response(
    JSON.stringify({
      contractVersion: CONTRACT_VERSION,
      code: "response-too-large",
      message: `Daysplice MCP HTTP response exceeded the ${String(maxBytes)}-byte safety limit. Narrow the time range or lower limit.`,
    }),
    {
      status: 413,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
      },
    },
  );
}

function validateParsedMcpHttpBody(parsedBody: unknown): Response | null {
  if (Array.isArray(parsedBody)) {
    return buildJsonRpcErrorResponse(
      400,
      -32600,
      "Invalid Request: JSON-RPC batch requests are not supported on /mcp.",
    );
  }
  if (typeof parsedBody === "object" && parsedBody !== null && "id" in parsedBody) {
    const rawId = (parsedBody as { readonly id?: unknown }).id;
    if (typeof rawId === "string" && Buffer.byteLength(rawId, "utf8") > MAX_JSONRPC_ID_BYTES) {
      return buildJsonRpcErrorResponse(
        400,
        -32600,
        `Invalid Request: JSON-RPC request id must not exceed ${String(MAX_JSONRPC_ID_BYTES)} bytes.`,
      );
    }
  }
  return null;
}

function isSignalAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

async function readBoundedBodyText(
  request: Request,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: "too-large" | "aborted" }
> {
  if (isSignalAborted(signal)) {
    await request.body?.cancel().catch(() => undefined);
    return { ok: false, reason: "aborted" };
  }
  const declaredHeader = request.headers.get("content-length");
  if (declaredHeader !== null) {
    const declared = Number(declaredHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await request.body?.cancel().catch(() => undefined);
      return { ok: false, reason: "too-large" };
    }
  }
  if (request.body === null) {
    return { ok: true, text: "" };
  }
  const reader = request.body.getReader();
  const onAbort = (): void => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      if (isSignalAborted(signal)) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: "aborted" };
      }
      const step = await reader.read();
      if (isSignalAborted(signal)) {
        return { ok: false, reason: "aborted" };
      }
      if (step.done) {
        break;
      }
      total += step.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: "too-large" };
      }
      chunks.push(step.value);
    }
  } catch {
    if (isSignalAborted(signal)) {
      return { ok: false, reason: "aborted" };
    }
    throw new Error("Failed while reading MCP HTTP request body.");
  } finally {
    signal?.removeEventListener("abort", onAbort);
    reader.releaseLock();
  }
  return { ok: true, text: Buffer.concat(chunks, total).toString("utf8") };
}

async function resolveAndValidateParsedBody(
  context: DayspliceMcpHttpRequestContext,
  maxRequestBodyBytes: number,
): Promise<
  | { readonly ok: true; readonly parsedBody: unknown }
  | { readonly ok: false; readonly response: Response }
> {
  let candidate = context.parsedBody;
  if (candidate === undefined && context.request.body !== null) {
    const read = await readBoundedBodyText(context.request, maxRequestBodyBytes, context.signal);
    if (!read.ok) {
      return {
        ok: false,
        response:
          read.reason === "aborted"
            ? buildAbortedJsonRpcResponse()
            : buildJsonRpcErrorResponse(
                413,
                -32000,
                `Request body exceeds ${String(maxRequestBodyBytes)}-byte limit.`,
              ),
      };
    }
    try {
      candidate = JSON.parse(read.text) as unknown;
    } catch {
      return {
        ok: false,
        response: buildJsonRpcErrorResponse(400, -32700, "Parse error: Invalid JSON"),
      };
    }
  }
  if (isSignalAborted(context.signal)) {
    return { ok: false, response: buildAbortedJsonRpcResponse() };
  }
  const validationError = validateParsedMcpHttpBody(candidate);
  if (validationError !== null) {
    return { ok: false, response: validationError };
  }
  return { ok: true, parsedBody: candidate };
}

async function enforceSerializedResponseBound(
  response: Response,
  maxBytes: number,
): Promise<Response> {
  if (response.body === null) {
    return response;
  }
  const bodyBytes = Buffer.from(await response.arrayBuffer());
  if (bodyBytes.byteLength > maxBytes) {
    return buildResponseTooLargeResponse(maxBytes);
  }
  const headers = new Headers(response.headers);
  headers.set("Content-Length", String(bodyBytes.byteLength));
  return new Response(bodyBytes, {
    status: response.status,
    headers,
  });
}

/**
 * Creates a stateless Web Standard Streamable HTTP MCP handler (`POST /mcp`)
 * reusing the exact same Daysplice MCP tool registry and loopback `/api/v1/mcp/*`
 * client as the stdio server. Never opens SQLite or imports Fastify.
 */
export function createDayspliceMcpHttpHandler(
  options: CreateDayspliceMcpHttpHandlerOptions,
): DayspliceMcpHttpHandler {
  const allowWriteProposals = options.allowWriteProposals === true;
  const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_HTTP_REQUEST_TIMEOUT_MS;
  const maxRequestBodyBytes = options.maxRequestBodyBytes ?? MCP_MAX_RESPONSE_BYTES;
  const maxResponseBytes = options.maxResponseBytes ?? MCP_MAX_RESPONSE_BYTES;

  return async (context: DayspliceMcpHttpRequestContext): Promise<Response> => {
    if (isSignalAborted(context.signal)) {
      return buildAbortedJsonRpcResponse();
    }

    const bodyCheck = await resolveAndValidateParsedBody(context, maxRequestBodyBytes);
    if (!bodyCheck.ok) {
      return bodyCheck.response;
    }
    if (isSignalAborted(context.signal)) {
      return buildAbortedJsonRpcResponse();
    }

    const safeServiceUrl = assertLoopbackServiceUrl(context.serviceUrl);
    const apiClient = createDayspliceMcpApiClient({
      serviceUrl: safeServiceUrl,
      token: context.token,
      requestTimeoutMs,
    });
    const server = createDayspliceMcpServer({
      apiClient,
      serverVersion: options.serverVersion,
      allowWriteProposals,
    });
    // Omit sessionIdGenerator to run in stateless mode (exactOptionalPropertyTypes forbids explicit undefined).
    const transport = new WebStandardStreamableHTTPServerTransport({
      enableJsonResponse: true,
      maxRequestBodySize: maxRequestBodyBytes,
    });

    let resolveAbort: ((response: Response) => void) | null = null;
    const abortPromise =
      context.signal !== undefined
        ? new Promise<Response>((resolve) => {
            resolveAbort = resolve;
          })
        : null;

    const onAbort = (): void => {
      void server.close().catch(() => undefined);
      resolveAbort?.(buildAbortedJsonRpcResponse());
    };
    if (context.signal !== undefined) {
      context.signal.addEventListener("abort", onAbort, { once: true });
    }

    try {
      await server.connect(transport);
      // WebStandardStreamableHTTPServerTransport's enableJsonResponse Promise does not settle
      // when transport.close() removes the stream mapping on client disconnect, so race against abortPromise.
      const handlePromise = transport
        .handleRequest(
          context.request,
          bodyCheck.parsedBody !== undefined ? { parsedBody: bodyCheck.parsedBody } : undefined,
        )
        .catch(() => buildAbortedJsonRpcResponse());
      const rawResponse =
        abortPromise !== null
          ? await Promise.race([handlePromise, abortPromise])
          : await handlePromise;
      return await enforceSerializedResponseBound(rawResponse, maxResponseBytes);
    } finally {
      context.signal?.removeEventListener("abort", onAbort);
      await server.close().catch(() => undefined);
    }
  };
}
