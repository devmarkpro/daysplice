import { Buffer } from "node:buffer";
import http from "node:http";
import https from "node:https";

/** Valid spec-compliant 1x1 teal PNG (#2b7a78, 70 bytes, valid zlib + CRC-32) */
export const SYNTHETIC_PNG_V1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGPQrqr4DwAEDgIdOBKBqQAAAABJRU5ErkJggg==",
  "base64",
);

/** Valid spec-compliant 1x1 coral PNG (#ea580c, 70 bytes, valid zlib + CRC-32, distinct from V1) */
export const SYNTHETIC_PNG_V2 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGN4FcHzHwAFzAJOHAlaRQAAAABJRU5ErkJggg==",
  "base64",
);

/** Minimal valid ICO header + 1 entry */
export const SYNTHETIC_ICO_BYTES = Buffer.from([
  0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x10, 0x10, 0x00, 0x00, 0x01, 0x00, 0x20, 0x00, 0x04, 0x00,
  0x00, 0x00, 0x16, 0x00, 0x00, 0x00, 0xde, 0xad, 0xbe, 0xef,
]);

/** Minimal valid WebP header (RIFF....WEBP) */
export const SYNTHETIC_WEBP_BYTES = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);

export interface FakeIconResponse {
  readonly status?: number;
  readonly contentType?: string;
  readonly location?: string;
  readonly body?: Buffer | string;
  readonly abortBodyMidStream?: boolean;
  readonly waitUntil?: Promise<void>;
}

export interface FakeIconUpstream {
  readonly url: string;
  readonly requests: readonly { readonly provider: string; readonly domain: string; readonly path: string }[];
  setHandler(handler: (provider: string, domain: string, urlPath: string) => FakeIconResponse): void;
  resetRequests(): void;
  close(): Promise<void>;
}

export interface FakeIconUpstreamOptions {
  /** Serves HTTPS with this certificate instead of plain HTTP. */
  readonly tls?: { readonly certificatePem: string; readonly privateKeyPem: string };
}

export async function startFakeIconUpstream(
  initialHandler?: (provider: string, domain: string, urlPath: string) => FakeIconResponse,
  upstreamOptions: FakeIconUpstreamOptions = {},
): Promise<FakeIconUpstream> {
  const requests: { readonly provider: string; readonly domain: string; readonly path: string }[] = [];
  let handler: (provider: string, domain: string, urlPath: string) => FakeIconResponse =
    initialHandler ??
    (() => ({
      status: 200,
      contentType: "image/png",
      body: SYNTHETIC_PNG_V1,
    }));

  const onRequest: http.RequestListener = (req, res) => {
    const rawUrl = req.url ?? "/";
    const parts = rawUrl.split("?")[0]?.split("/").filter(Boolean) ?? [];
    const provider = parts[0] ?? "";
    const domain = decodeURIComponent(parts[1] ?? "");
    requests.push({ provider, domain, path: rawUrl });

    const reply = handler(provider, domain, rawUrl);
    const sendReply = () => {
      const status = reply.status ?? 200;
      const headers: Record<string, string> = {};
      if (reply.contentType !== undefined) {
        headers["Content-Type"] = reply.contentType;
      }
      if (reply.location !== undefined) {
        headers["Location"] = reply.location;
      }
      if (reply.abortBodyMidStream === true) {
        headers["Content-Length"] = "1024";
        res.writeHead(status, headers);
        res.write(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
        res.destroy();
        return;
      }
      res.writeHead(status, headers);
      res.end(reply.body ?? Buffer.alloc(0));
    };
    if (reply.waitUntil !== undefined) {
      void reply.waitUntil.then(sendReply, sendReply);
    } else {
      sendReply();
    }
  };

  const server =
    upstreamOptions.tls === undefined
      ? http.createServer(onRequest)
      : https.createServer(
          { cert: upstreamOptions.tls.certificatePem, key: upstreamOptions.tls.privateKeyPem },
          onRequest,
        );

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (addr === null || typeof addr !== "object") {
    throw new Error("Fake icon upstream failed to bind.");
  }

  return {
    url: `${upstreamOptions.tls === undefined ? "http" : "https"}://127.0.0.1:${String(addr.port)}`,
    requests,
    setHandler(next) {
      handler = next;
    },
    resetRequests() {
      requests.length = 0;
    },
    close() {
      return new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) {
            reject(err);
          } else {
            resolve();
          }
        });
      });
    },
  };
}
