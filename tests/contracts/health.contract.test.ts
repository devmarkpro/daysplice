import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseHealthResponseV1 } from "../../src/contracts/index.ts";

describe("health v1 JSON contract fixture", () => {
  it("parses the plain JSON fixture cleanly", () => {
    const fixturePath = path.resolve(process.cwd(), "fixtures/contracts/health.v1.json");
    const raw: unknown = JSON.parse(fs.readFileSync(fixturePath, "utf8"));

    const parsed = parseHealthResponseV1(raw);
    expect(parsed.contractVersion).toBe("1.0");
    expect(parsed.service).toBe("daysplice");
    expect(parsed.status).toBe("ok");
    expect(parsed.activityWatchMode).toBe("not-contacted");
  });

  it("rejects mismatched contract versions or missing fields", () => {
    expect(() =>
      parseHealthResponseV1({
        contractVersion: "2.0",
        service: "daysplice",
        status: "ok",
        appVersion: "0.1.0",
        reportingTimeZone: "UTC",
        activityWatchMode: "not-contacted",
        checkedAt: "2026-03-10T09:00:00.000Z",
      }),
    ).toThrow();
  });
});
