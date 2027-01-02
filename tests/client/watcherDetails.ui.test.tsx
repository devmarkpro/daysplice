// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CONTRACT_VERSION, type WatcherEvidenceQuery, type WatcherEvidenceV1 } from "../../src/contracts/index.ts";
import { WatcherAccess, WatcherDetails } from "../../src/client/day-review/WatcherDetails.tsx";
import { createDayspliceClient, type DayspliceClient } from "../../src/client/api/index.ts";

afterEach(cleanup);
const query: WatcherEvidenceQuery = {
  deviceId: "studio", start: "2026-03-09T09:00:00.000Z", end: "2026-03-09T09:01:00.000Z",
};
const empty: WatcherEvidenceV1 = { contractVersion: CONTRACT_VERSION, query, incomplete: false, buckets: [] };
function view(load: DayspliceClient["getWatcherEvidence"], start = query.start) {
  return <WatcherAccess.Provider value={{ mode: "live", deviceId: query.deviceId, load }}>
    <WatcherDetails start={start} end={query.end} zone="UTC" />
  </WatcherAccess.Provider>;
}
function open() { fireEvent.click(screen.getByRole("button", { name: "Watcher details" })); }

it("distinguishes failed, incomplete and empty watcher reads without showing provider errors", async () => {
  const load = vi.fn<DayspliceClient["getWatcherEvidence"]>()
    .mockRejectedValueOnce(new Error("private upstream payload"))
    .mockResolvedValueOnce({ ...empty, incomplete: true, buckets: [
      { bucketId: "drafts", client: "Drafts", type: "new.type", events: [], status: "unavailable", withheld: false },
    ] })
    .mockResolvedValueOnce(empty);
  render(view(load));
  expect(load).not.toHaveBeenCalled();
  open();
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load");
  expect(screen.queryByText(/private upstream/)).toBeNull();
  fireEvent.click(screen.getByText("Retry"));
  expect(await screen.findByText("Watcher unavailable.")).toBeVisible();
  fireEvent.click(screen.getByText("Retry"));
  expect(await screen.findByText(/No watcher events/)).toBeVisible();
  expect(screen.queryByText("Retry")).toBeNull();
});

it("aborts on a new interval and ignores late results after another inspection opens", async () => {
  const pending = Promise.withResolvers<WatcherEvidenceV1>();
  const load = vi.fn<DayspliceClient["getWatcherEvidence"]>().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(empty);
  const { rerender } = render(view(load));
  open();
  expect(screen.getByRole("status")).toHaveTextContent("Reading");
  rerender(view(load, "2026-03-09T09:00:11.000Z"));
  expect(load.mock.calls[0]?.[1]?.aborted).toBe(true);
  expect(screen.queryByRole("dialog")).toBeNull();
  open();
  expect(await screen.findByText(/No watcher events/)).toBeVisible();
  await act(async () => { pending.resolve({ ...empty, incomplete: true }); await pending.promise; });
  expect(screen.queryByText("Retry")).toBeNull();
  fireEvent.click(screen.getByText("Close"));
  expect(load.mock.calls[1]?.[1]?.aborted).toBe(true);
});

it("discards open evidence when the UI session is lost", async () => {
  const load = vi.fn<DayspliceClient["getWatcherEvidence"]>().mockResolvedValue(empty);
  const { rerender } = render(view(load));
  open();
  await screen.findByText(/No watcher events/);
  rerender(<WatcherAccess.Provider value={null}>
    <WatcherDetails start={query.start} end={query.end} zone="UTC" />
  </WatcherAccess.Provider>);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: "Watcher details" })).toBeNull();
  expect(load.mock.calls[0]?.[1]?.aborted).toBe(true);
});

it("rejects an otherwise valid response for a different device or interval", async () => {
  for (const scope of [{ ...query, deviceId: "other" }, { ...query, start: "2026-03-09T09:00:10.000Z" }]) {
    const client = createDayspliceClient({
      async request() { return { status: 200, body: { ...empty, query: scope } }; },
    });
    await expect(client.getWatcherEvidence(query)).rejects.toThrow(/unexpected watcher details/);
  }
});

it("keeps late results out of a reopened inspection of the same interval", async () => {
  const pending = Promise.withResolvers<WatcherEvidenceV1>();
  const load = vi.fn<DayspliceClient["getWatcherEvidence"]>().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(empty);
  render(view(load));
  open();
  fireEvent.click(screen.getByText("Close"));
  expect(load.mock.calls[0]?.[1]?.aborted).toBe(true);
  open();
  await screen.findByText(/No watcher events/);
  await act(async () => { pending.resolve({ ...empty, incomplete: true }); await pending.promise; });
  expect(screen.queryByText("Retry")).toBeNull();
});
