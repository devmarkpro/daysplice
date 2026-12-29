import { describe, expect, it } from "vitest";
import {
  createDayspliceClient,
  DayspliceApiError,
  type ClientTransport,
  type TransportRequest,
} from "../../src/client/api/index.ts";
import { HEALTH_ENDPOINT_PATH } from "../../src/contracts/index.ts";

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
