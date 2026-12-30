import type { ClientTransport, TransportRequest, TransportResponse } from "./transport.ts";

export interface HttpTransportOptions {
  readonly baseUrl?: string;
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
}

export function createHttpTransport(options: HttpTransportOptions = {}): ClientTransport {
  const baseUrl = normalizeBaseUrl(options.baseUrl ?? "");

  return {
    async request(request: TransportRequest): Promise<TransportResponse> {
      const url = `${baseUrl}${request.path}`;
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
