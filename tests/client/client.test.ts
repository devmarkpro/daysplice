import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createDayspliceClient,
  createHttpTransport,
  DayspliceApiError,
  type ClientTransport,
  type TransportRequest,
} from "../../src/client/api/index.ts";
import { HEALTH_ENDPOINT_PATH } from "../../src/contracts/index.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("DayspliceClient with configurable Transport", () => {
  it("requests health via the injected transport and parses the v1 contract", async () => {
    const seenRequests: TransportRequest[] = [];
    const transport: ClientTransport = {
      async request(req) {
        seenRequests.push(req);
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            service: "daysplice",
            status: "ok",
            appVersion: "0.1.0",
            reportingTimeZone: "Europe/Berlin",
            activityWatchMode: "not-contacted",
            checkedAt: "2026-03-10T09:00:00.000Z",
          },
        };
      },
    };

    const client = createDayspliceClient(transport);
    const health = await client.getHealth();

    expect(seenRequests).toEqual([{ method: "GET", path: HEALTH_ENDPOINT_PATH }]);
    expect(health.reportingTimeZone).toBe("Europe/Berlin");
    expect(health.activityWatchMode).toBe("not-contacted");
  });

  it("throws DayspliceApiError on non-2xx transport responses", async () => {
    const transport: ClientTransport = {
      async request() {
        return { status: 503, body: { error: "offline" } };
      },
    };

    const client = createDayspliceClient(transport);
    await expect(client.getHealth()).rejects.toBeInstanceOf(DayspliceApiError);
  });

  it("rejects contract mismatches with a user-friendly DayspliceApiError", async () => {
    const transport: ClientTransport = {
      async request() {
        return { status: 200, body: { status: "ok" } };
      },
    };

    const client = createDayspliceClient(transport);
    await expect(client.getHealth()).rejects.toThrowError(
      new DayspliceApiError(
        "The local Daysplice service returned an unexpected health response.",
        200,
      ),
    );
  });
});

describe("createHttpTransport", () => {
  it("falls back to raw text when an application/json body is malformed so client error handling still runs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        async () =>
          new Response("{not-valid-json", {
            status: 502,
            headers: { "content-type": "application/json; charset=utf-8" },
          }),
      ),
    );

    const transport = createHttpTransport({ baseUrl: "http://127.0.0.1:43110/" });
    const rawResponse = await transport.request({ method: "GET", path: HEALTH_ENDPOINT_PATH });
    expect(rawResponse).toEqual({ status: 502, body: "{not-valid-json" });

    const client = createDayspliceClient(transport);
    await expect(client.getHealth()).rejects.toThrowError(
      new DayspliceApiError("Health check failed with status 502.", 502),
    );
  });
});
