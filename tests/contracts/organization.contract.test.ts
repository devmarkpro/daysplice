import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  categoryV1Schema,
  CONTRACT_VERSION,
  createCategoryRequestV1Schema,
  createManualEntryRequestV1Schema,
  createProjectRequestV1Schema,
  parseEditedTimelineResponseV1,
  parseOrganizationResponseV1,
  parseTimelineResponseV1,
  setSpanFieldOverrideRequestV1Schema,
  spanFieldOverrideV1Schema,
  updateCategoryRequestV1Schema,
  updateProjectRequestV1Schema,
} from "../../src/contracts/index.ts";

function readFixture(fileName: string): unknown {
  const fullPath = path.resolve(process.cwd(), "fixtures/contracts", fileName);
  return JSON.parse(fs.readFileSync(fullPath, "utf8")) as unknown;
}

describe("projects, global categories, and field override v1 contracts (#13)", () => {
  it("parses fixtures/contracts/organization.v1.json cleanly with lossless JSON round-trip", () => {
    const parsed = parseOrganizationResponseV1(readFixture("organization.v1.json"));
    expect(parsed.contractVersion).toBe(CONTRACT_VERSION);
    expect(parsed.projects).toHaveLength(3);
    expect(parsed.categories).toHaveLength(5);
    expect(parsed.categories.every((cat) => cat.scope === "global" && cat.projectId === null)).toBe(
      true,
    );
    expect(parseOrganizationResponseV1(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
  });

  it("strictly rejects client or billing fields on projects, categories, entries, and overrides", () => {
    expect(() =>
      createProjectRequestV1Schema.parse({
        name: "Atlas",
        color: "teal",
        client: "Acme Corp",
      }),
    ).toThrow();
    expect(() =>
      createProjectRequestV1Schema.parse({
        name: "Atlas",
        color: "teal",
        billable: true,
        billingRate: 120,
      }),
    ).toThrow();
    expect(() =>
      updateProjectRequestV1Schema.parse({
        name: "Atlas Core",
        clientId: "client-1",
      }),
    ).toThrow();
    expect(() =>
      createCategoryRequestV1Schema.parse({
        name: "Design",
        color: "sky",
        invoiceCode: "INV-1",
      }),
    ).toThrow();
    expect(() =>
      createManualEntryRequestV1Schema.parse({
        deviceId: "workstation-alpha",
        label: "Sync",
        start: "2026-03-09T13:00:00.000Z",
        end: "2026-03-09T13:30:00.000Z",
        billable: true,
      }),
    ).toThrow();
    expect(() => updateProjectRequestV1Schema.parse({})).toThrow();
    expect(() => updateCategoryRequestV1Schema.parse({})).toThrow();
    expect(() =>
      setSpanFieldOverrideRequestV1Schema.parse({
        deviceId: "workstation-alpha",
        start: "2026-03-09T13:00:00.000Z",
        end: "2026-03-09T13:30:00.000Z",
      }),
    ).toThrow();
  });

  it("enforces global category scope invariants, override validity, and Observed automatic-only isolation", () => {
    expect(() =>
      categoryV1Schema.parse({
        id: "cat-1",
        name: "Meeting",
        color: "rose",
        scope: "global",
        projectId: "proj-atlas",
        archivedAt: null,
        createdAt: "2026-03-09T12:00:00.000Z",
        updatedAt: "2026-03-09T12:00:00.000Z",
      }),
    ).toThrow(/projectId.*null/i);

    expect(() =>
      spanFieldOverrideV1Schema.parse({
        id: "ovr-1",
        deviceId: "workstation-alpha",
        start: "2026-03-09T13:00:00.000Z",
        end: "2026-03-09T13:30:00.000Z",
        projectOverridden: false,
        projectId: null,
        categoryOverridden: false,
        categoryId: null,
        sourceAnchors: [],
        createdAt: "2026-03-09T13:00:00.000Z",
        updatedAt: "2026-03-09T13:00:00.000Z",
      }),
    ).toThrow(/must override/i);

    expect(() =>
      spanFieldOverrideV1Schema.parse({
        id: "ovr-2",
        deviceId: "workstation-alpha",
        start: "2026-03-09T13:00:00.000Z",
        end: "2026-03-09T13:30:00.000Z",
        projectOverridden: false,
        projectId: "proj-atlas",
        categoryOverridden: true,
        categoryId: "cat-meeting",
        sourceAnchors: [],
        createdAt: "2026-03-09T13:00:00.000Z",
        updatedAt: "2026-03-09T13:00:00.000Z",
      }),
    ).toThrow(/projectId must be null/i);

    // Observed spans MUST reject manual overrides at BOTH combined AND standalone /api/v1/timeline contract boundaries!
    const baseEdited = parseEditedTimelineResponseV1(readFixture("edited-timeline.v1.json"));
    expect(() =>
      parseEditedTimelineResponseV1({
        ...baseEdited,
        observed: {
          ...baseEdited.observed,
          spans: baseEdited.observed.spans.map((span) =>
            span.kind === "active"
              ? { ...span, categoryId: "cat-meeting", categorySource: "manual" as const }
              : span,
          ),
        },
      }),
    ).toThrow(/automatic classification only/i);

    const standaloneTimeline = parseTimelineResponseV1(readFixture("timeline.v1.json"));
    expect(() =>
      parseTimelineResponseV1({
        ...standaloneTimeline,
        spans: standaloneTimeline.spans.map((span) =>
          span.kind === "active"
            ? { ...span, projectId: "proj-atlas", projectSource: "manual" as const }
            : span,
        ),
      }),
    ).toThrow(/automatic classification only/i);
    expect(() =>
      parseTimelineResponseV1({
        ...standaloneTimeline,
        spans: standaloneTimeline.spans.map((span) =>
          span.kind === "active" ? { ...span, fieldOverrideIds: ["ovr-1"] } : span,
        ),
      }),
    ).toThrow(/automatic classification only/i);

    // Extended edited-timeline wire payload with projects, categories, and edited.fieldOverrides round-trips cleanly
    const orgFixture = parseOrganizationResponseV1(readFixture("organization.v1.json"));
    const extendedEdited = parseEditedTimelineResponseV1({
      ...baseEdited,
      projects: orgFixture.projects,
      categories: orgFixture.categories,
      edited: {
        ...baseEdited.edited,
        fieldOverrides: [
          {
            id: "ovr-1",
            deviceId: baseEdited.device.deviceId,
            start: "2026-03-09T13:00:00.000Z",
            end: "2026-03-09T13:15:00.000Z",
            projectOverridden: true,
            projectId: "proj-atlas",
            categoryOverridden: true,
            categoryId: "cat-development",
            sourceAnchors: [],
            createdAt: "2026-03-09T15:00:00.000Z",
            updatedAt: "2026-03-09T15:00:00.000Z",
          },
        ],
        spans: baseEdited.edited.spans.map((span) =>
          span.kind === "active" && span.start === "2026-03-09T13:00:00.000Z"
            ? {
                ...span,
                projectId: "proj-atlas",
                projectSource: "manual" as const,
                categoryId: "cat-development",
                categorySource: "manual" as const,
                fieldOverrideIds: ["ovr-1"],
              }
            : span,
        ),
      },
    });
    expect(extendedEdited.edited.fieldOverrides).toHaveLength(1);
    expect(parseEditedTimelineResponseV1(JSON.parse(JSON.stringify(extendedEdited)))).toEqual(
      extendedEdited,
    );
  });
});
