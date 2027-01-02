import { describe, expect, it } from "vitest";
import { createWorkloadClient, workloadEvidence } from "../../src/client/design/workloads.ts";
import { createDemoClient } from "../../src/client/day-review/demoClient.ts";

const deviceId = "workstation-alpha";
const monday = { kind: "local-day", deviceId, localDate: "2026-03-09" } as const;

describe("development workload examples", () => {
  it.each([ ["quiet", 3], ["fragmented", 3000], ["dense", 10_000], ["session", 480], ["empty", 0] ] as const)(
    "builds the expected number of %s captures from fixed boundaries", async (id, count) => {
      const devices = await createDemoClient().getDevices();
      const device = devices.devices.find((item) => item.deviceId === deviceId);
      if (!device) throw new Error("Sample workstation is missing");
      const events = workloadEvidence(id, device).windowEvents;
      expect(events).toHaveLength(count);
      if (count) expect(events[0]?.start).toBe("2026-03-09T13:00:00.000Z");
      if (id === "fragmented") expect(events[0]?.end).toBe("2026-03-09T13:00:07.999Z");
    },
  );

  it("keeps a large catalog and unclassified sample isolated from ordinary demo state", async () => {
    const catalog = await createWorkloadClient("catalog").getEditedTimeline(monday);
    expect(catalog.projects).toHaveLength(202);
    const unassigned = await createWorkloadClient("unassigned").getEditedTimeline(monday);
    expect(unassigned.projects).toHaveLength(2);
    expect(unassigned.observed.spans.filter((item) => item.kind === "active")).toHaveLength(48);
    for (const span of unassigned.observed.spans) {
      if (span.kind === "active") {
        expect(span.categoryId ?? null).toBeNull();
        expect(span.projectId ?? null).toBeNull();
      }
    }
    expect((await createDemoClient().getEditedTimeline(monday)).edited.totals.activeMs).toBe(380 * 60_000);
  });

  it("keeps missing coverage distinct from idle on irregular days", async () => {
    const sample = createWorkloadClient("week");
    const day = await sample.getEditedTimeline(monday);
    expect(day.observed.totals.idleMs).toBe(15 * 60_000);
    expect(day.observed.totals.unknownMs).toBe(15 * 60_000);
    expect((await sample.getEditedTimeline({ ...monday, localDate: "2026-03-11" })).observed.spans).toHaveLength(0);
  });

  it("keeps all quarter-second switches and their two minutes of active time", async () => {
    const day = await createWorkloadClient("switches").getEditedTimeline(monday);
    expect(day.observed.spans).toHaveLength(480);
    expect(day.edited.spans.at(-1)?.durationMs).toBe(250);
    expect(day.edited.totals.activeMs).toBe(120_000);
  });

  it("reports a partial window read only on the affected day across views", async () => {
    const client = createWorkloadClient("partial");
    const day = await client.getEditedTimeline(monday);
    expect(day.truncated).toBe(true);
    expect(day.observed.totals.unknownMs).toBe(15 * 60_000);
    expect(day.edited.totals.activeMs).toBe(45 * 60_000);
    expect((await client.getTimeline(monday)).incompleteRanges).toEqual(day.incompleteRanges);
    expect((await client.getReportSummary({ timelineQuery: monday })).incompleteRanges).toEqual(day.incompleteRanges);
    expect((await client.getRollupSummary({
      horizon: "month", month: "2026-03", deviceId, basis: "edited",
    })).incompleteRanges).toEqual(day.incompleteRanges);
    expect((await client.getEditedTimeline({ ...monday, localDate: "2026-03-10" })).truncated).toBe(false);
  });

  it("exercises failure and multilingual labels without changing evidence", async () => {
    const offline = createWorkloadClient("offline");
    await expect(offline.getHealth()).rejects.toThrow("Synthetic service outage");
    await expect(offline.getHealth()).resolves.toMatchObject({ status: "ok" });
    const day = await createWorkloadClient("labels").getEditedTimeline(monday);
    expect(day.observed.spans[0]).toMatchObject({ app: expect.stringContaining("設計レビュー") });
  });
});

it("distinguishes missing source coverage from the watcher event cap", async () => {
  const query = { deviceId, start: "2026-03-09T13:00:00.000Z", end: "2026-03-09T14:00:00.000Z" };
  const client = createWorkloadClient("partial");
  const partial = await client.getWatcherEvidence(query);
  expect(partial.incomplete).toBe(true);
  expect(partial.buckets[0]?.status).toBe("ok");
  expect((await client.getWatcherEvidence({ ...query, end: "2026-03-09T13:30:00.000Z" })).incomplete).toBe(false);
  const offset = await client.getWatcherEvidence({ ...query, start: "2026-03-09T14:00:00.000+01:00" });
  expect(offset.buckets.find((b) => b.client === "Notebook")?.events[0]?.start).toBe(query.start);
  const dense = await createWorkloadClient("dense").getWatcherEvidence(query);
  expect(dense.incomplete).toBe(true);
  expect(dense.buckets[0]?.events).toHaveLength(100);
  expect(dense.buckets[0]?.status).toBe("partial");
});
