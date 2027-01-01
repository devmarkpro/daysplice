import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  batchAssignRequestV1Schema,
  CONTRACT_VERSION,
  correctCapturedSpanRequestV1Schema,
  createManualEntryRequestV1Schema,
  hideCapturedSpanRequestV1Schema,
  mergeEntriesRequestV1Schema,
  parseEditedTimelineResponseV1,
  parseEditMutationResponseV1,
  parseEntryConflictResponseV1,
  parseRevisionsResponseV1,
  parseUiSessionResponseV1,
  restoreCorrectionRequestV1Schema,
  splitEntryRequestV1Schema,
  updateManualEntryRequestV1Schema,
} from "../../src/contracts/index.ts";

function readFixture(fileName: string): { readonly raw: string; readonly json: unknown } {
  const fullPath = path.resolve(process.cwd(), "fixtures/contracts", fileName);
  const raw = fs.readFileSync(fullPath, "utf8");
  return { raw, json: JSON.parse(raw) as unknown };
}

describe("editing and UI session v1 JSON contract fixtures", () => {
  it("parses all editing and session v1 JSON fixtures cleanly with lossless JSON round-trip", () => {
    const session = parseUiSessionResponseV1(readFixture("ui-session.v1.json").json);
    expect(session.contractVersion).toBe(CONTRACT_VERSION);
    expect(session.authenticated).toBe(true);
    expect(parseUiSessionResponseV1(JSON.parse(JSON.stringify(session)))).toEqual(session);

    const mutation = parseEditMutationResponseV1(readFixture("edit-mutation.v1.json").json);
    expect(mutation.revision).toBe(1);
    expect(mutation.operation).toBe("create-entry");
    expect(mutation.canUndo).toBe(true);
    expect(parseEditMutationResponseV1(JSON.parse(JSON.stringify(mutation)))).toEqual(mutation);

    const editedTimeline = parseEditedTimelineResponseV1(
      readFixture("edited-timeline.v1.json").json,
    );
    expect(editedTimeline.observed.basis).toBe("observed");
    expect(editedTimeline.edited.basis).toBe("edited");
    expect(editedTimeline.observed.totals.activeMs).toBe(3_600_000);
    expect(editedTimeline.edited.totals.observedActiveMs).toBe(2_700_000);
    expect(editedTimeline.edited.totals.manualEntryMs).toBe(900_000);
    expect(parseEditedTimelineResponseV1(JSON.parse(JSON.stringify(editedTimeline)))).toEqual(
      editedTimeline,
    );

    const revisions = parseRevisionsResponseV1(readFixture("edit-revisions.v1.json").json);
    expect(revisions.currentRevision).toBe(2);
    expect(revisions.revisions).toHaveLength(2);
    expect(parseRevisionsResponseV1(JSON.parse(JSON.stringify(revisions)))).toEqual(revisions);

    const conflict = parseEntryConflictResponseV1(readFixture("entry-conflict.v1.json").json);
    expect(conflict.code).toBe("entry-conflict");
    expect(conflict.conflicts).toHaveLength(1);
    expect(parseEntryConflictResponseV1(JSON.parse(JSON.stringify(conflict)))).toEqual(conflict);
  });

  it("rejects tampered edited totals, invalid mutation payloads, and empty restore requests", () => {
    const editedTimeline = parseEditedTimelineResponseV1(
      readFixture("edited-timeline.v1.json").json,
    );

    expect(() =>
      parseEditedTimelineResponseV1({
        ...editedTimeline,
        edited: {
          ...editedTimeline.edited,
          totals: {
            ...editedTimeline.edited.totals,
            activeMs: 999,
          },
        },
      }),
    ).toThrow(/observedActiveMs/i);

    expect(() =>
      createManualEntryRequestV1Schema.parse({
        deviceId: "workstation-alpha",
        label: "Bad range",
        start: "2026-03-09T14:00:00.000Z",
        end: "2026-03-09T13:00:00.000Z",
      }),
    ).toThrow();

    expect(() =>
      updateManualEntryRequestV1Schema.parse({
        start: "2026-03-09T13:00:00.000Z",
      }),
    ).toThrow();

    expect(() => updateManualEntryRequestV1Schema.parse({})).toThrow();

    expect(() =>
      hideCapturedSpanRequestV1Schema.parse({
        deviceId: "workstation-alpha",
        start: "2026-03-09T13:00:00.000Z",
        end: "2026-03-09T13:00:00.000Z",
      }),
    ).toThrow();

    expect(() =>
      correctCapturedSpanRequestV1Schema.parse({
        deviceId: "workstation-alpha",
        label: "Bad anchor",
        anchorStart: "2026-03-09T13:30:00.000Z",
        anchorEnd: "2026-03-09T13:00:00.000Z",
        start: "2026-03-09T14:00:00.000Z",
        end: "2026-03-09T14:30:00.000Z",
        reason: "moved",
      }),
    ).toThrow();

    expect(() =>
      restoreCorrectionRequestV1Schema.parse({
        deviceId: "workstation-alpha",
      }),
    ).toThrow();

    // Offset-formatted sourceAnchors are accepted on write requests
    expect(
      hideCapturedSpanRequestV1Schema.parse({
        deviceId: "workstation-alpha",
        start: "2026-03-09T09:00:00-04:00",
        end: "2026-03-09T09:30:00-04:00",
        sourceAnchors: [
          {
            bucketId: "aw-watcher-window_workstation-alpha",
            eventId: "win:1",
            originalStart: "2026-03-09T09:00:00-04:00",
            originalEnd: "2026-03-09T09:30:00-04:00",
          },
        ],
      }).sourceAnchors,
    ).toHaveLength(1);

    // Reject edited.totals mismatching edited.spans sums
    expect(() =>
      parseEditedTimelineResponseV1({
        ...editedTimeline,
        edited: {
          ...editedTimeline.edited,
          spans: [],
        },
      }),
    ).toThrow(/edited\.totals/i);

    // Reject cross-device entry inside edited.entries
    expect(() =>
      parseEditedTimelineResponseV1({
        ...editedTimeline,
        edited: {
          ...editedTimeline.edited,
          entries: editedTimeline.edited.entries.map((entry) => ({
            ...entry,
            deviceId: "laptop-bravo",
          })),
        },
      }),
    ).toThrow(/response device/i);

    // Reject overlapping entries inside edited.entries
    const firstEntry = editedTimeline.edited.entries[0];
    if (firstEntry !== undefined) {
      expect(() =>
        parseEditedTimelineResponseV1({
          ...editedTimeline,
          edited: {
            ...editedTimeline.edited,
            entries: [firstEntry, { ...firstEntry, id: "entry-overlap-dup" }],
          },
        }),
      ).toThrow(/overlap/i);
    }

    // Split and merge request contracts
    expect(
      splitEntryRequestV1Schema.parse({
        splitAt: "2026-03-09T09:20:00-04:00",
        secondLabel: "Follow-up",
      }).secondLabel,
    ).toBe("Follow-up");

    expect(() =>
      mergeEntriesRequestV1Schema.parse({
        deviceId: "workstation-alpha",
        firstEntryId: "entry-1",
        secondEntryId: "entry-1",
      }),
    ).toThrow(/two different entries/i);

    const splitFixture = parseEditMutationResponseV1(
      readFixture("edit-split-mutation.v1.json").json,
    );
    expect(splitFixture.operation).toBe("split-entry");
    expect(parseEditMutationResponseV1(JSON.parse(JSON.stringify(splitFixture)))).toEqual(
      splitFixture,
    );

    const mergeFixture = parseEditMutationResponseV1(
      readFixture("edit-merge-mutation.v1.json").json,
    );
    expect(mergeFixture.operation).toBe("merge-entries");
    expect(parseEditMutationResponseV1(JSON.parse(JSON.stringify(mergeFixture)))).toEqual(
      mergeFixture,
    );

    // Batch assignment contract fixture & strict request validation (#88)
    const batchFixture = parseEditMutationResponseV1(
      readFixture("edit-batch-assign-mutation.v1.json").json,
    );
    expect(batchFixture.operation).toBe("batch-assign");
    expect(batchFixture.affectedEntryIds).toEqual(["entry-sprint-001"]);
    expect(batchFixture.fieldOverride?.id).toBe("ovr-batch-001");
    expect(parseEditMutationResponseV1(JSON.parse(JSON.stringify(batchFixture)))).toEqual(
      batchFixture,
    );

    const validBatchReq = batchAssignRequestV1Schema.parse({
      deviceId: "workstation-alpha",
      ranges: [
        {
          start: "2026-03-09T13:00:00.000Z",
          end: "2026-03-09T13:45:00.000Z",
          project: { mode: "manual", value: "proj-atlas" },
          category: { mode: "automatic" },
        },
      ],
      entryUpdates: [{ entryId: "entry-1", projectId: "proj-atlas" }],
      expectedRevision: 3,
    });
    expect(validBatchReq.ranges).toHaveLength(1);
    expect(validBatchReq.entryUpdates).toHaveLength(1);

    // Reject empty batch
    expect(() =>
      batchAssignRequestV1Schema.parse({
        deviceId: "workstation-alpha",
        ranges: [],
        entryUpdates: [],
      }),
    ).toThrow(/at least one range or entry update/i);

    // Reject duplicate entryId
    expect(() =>
      batchAssignRequestV1Schema.parse({
        deviceId: "workstation-alpha",
        ranges: [],
        entryUpdates: [
          { entryId: "entry-dup", projectId: "proj-atlas" },
          { entryId: "entry-dup", categoryId: "cat-development" },
        ],
      }),
    ).toThrow(/Duplicate entryId/i);

    // Reject range missing both project and category actions
    expect(() =>
      batchAssignRequestV1Schema.parse({
        deviceId: "workstation-alpha",
        ranges: [{ start: "2026-03-09T13:00:00.000Z", end: "2026-03-09T13:15:00.000Z" }],
      }),
    ).toThrow(/At least one field action/i);

    // Reject entry update missing both projectId and categoryId
    expect(() =>
      batchAssignRequestV1Schema.parse({
        deviceId: "workstation-alpha",
        entryUpdates: [{ entryId: "entry-1" }],
      }),
    ).toThrow(/At least one field/i);

    // Reject range with end <= start
    expect(() =>
      batchAssignRequestV1Schema.parse({
        deviceId: "workstation-alpha",
        ranges: [
          {
            start: "2026-03-09T13:15:00.000Z",
            end: "2026-03-09T13:15:00.000Z",
            category: { mode: "manual", value: "cat-development" },
          },
        ],
      }),
    ).toThrow();

    // Reject >200 ranges and >200 entryUpdates
    expect(() =>
      batchAssignRequestV1Schema.parse({
        deviceId: "workstation-alpha",
        ranges: Array.from({ length: 201 }, (_, i) => ({
          start: new Date(Date.parse("2026-03-09T09:00:00.000Z") + i * 1000).toISOString(),
          end: new Date(Date.parse("2026-03-09T09:00:00.000Z") + (i + 1) * 1000).toISOString(),
          category: { mode: "automatic" },
        })),
      }),
    ).toThrow();

    expect(() =>
      batchAssignRequestV1Schema.parse({
        deviceId: "workstation-alpha",
        entryUpdates: Array.from({ length: 201 }, (_, i) => ({
          entryId: `entry-${String(i)}`,
          projectId: null,
        })),
      }),
    ).toThrow();

    // Reject >64 sourceAnchors on one range and >1024 total sourceAnchors across ranges
    const makeAnchors = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        bucketId: "b-win",
        eventId: `ev-${String(i)}`,
        originalStart: "2026-03-09T09:00:00.000Z",
        originalEnd: "2026-03-09T09:01:00.000Z",
      }));
    expect(() =>
      batchAssignRequestV1Schema.parse({
        deviceId: "workstation-alpha",
        ranges: [
          {
            start: "2026-03-09T09:00:00.000Z",
            end: "2026-03-09T10:00:00.000Z",
            category: { mode: "automatic" },
            sourceAnchors: makeAnchors(65),
          },
        ],
      }),
    ).toThrow();

    expect(() =>
      batchAssignRequestV1Schema.parse({
        deviceId: "workstation-alpha",
        ranges: Array.from({ length: 17 }, (_, i) => ({
          start: new Date(Date.parse("2026-03-09T09:00:00.000Z") + i * 60_000).toISOString(),
          end: new Date(Date.parse("2026-03-09T09:00:00.000Z") + (i + 1) * 60_000).toISOString(),
          category: { mode: "automatic" },
          sourceAnchors: makeAnchors(64),
        })),
      }),
    ).toThrow(/1024 total source anchors/i);

    // Additive optional audit actor provenance on RevisionSummaryV1 (#24)
    const withActor = parseRevisionsResponseV1({
      contractVersion: CONTRACT_VERSION,
      currentRevision: 4,
      canUndo: true,
      revisions: [
        {
          revision: 4,
          operation: "create-entry",
          deviceId: "workstation-alpha",
          createdAt: "2026-03-09T14:05:00.000Z",
          undoneByRevision: null,
          actorKind: "mcp-approved",
          actorTokenId: "claude-desktop",
          actorTokenLabel: "Claude Desktop",
          proposalId: "prop-001",
          approvedAt: "2026-03-09T14:05:00.000Z",
        },
      ],
    });
    expect(withActor.revisions[0]?.actorKind).toBe("mcp-approved");
    expect(withActor.revisions[0]?.proposalId).toBe("prop-001");
  });
});
