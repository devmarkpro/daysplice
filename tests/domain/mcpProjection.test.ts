import { describe, expect, it } from "vitest";
import {
  buildMcpRedactionSummary,
  projectMcpEditedTimeline,
  projectMcpObservedSpans,
  projectMcpReportBreakdowns,
  projectMcpRules,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  type AssignmentRule,
  type SavedTimelineEntry,
} from "../../src/domain/index.ts";

const DEFAULT_REDACT_ALL = {
  allowTitles: false,
  allowUrls: false,
  allowNotes: false,
  allowRulePatterns: false,
} as const;

describe("pure MCP redaction and result bounding (src/domain/mcpProjection.ts)", () => {
  const secretTitle = "Private Roadmap Draft — Confidential";
  const unknownSecretTitle = "Private Unknown Span Window";
  const secretUrl = "https://docs.example.test/private/roadmap-99";
  const secretNote = "Private 1:1 coaching notes";
  const secretPattern = "Confidential";

  const rules: AssignmentRule[] = [
    {
      id: "rule-confidential",
      name: "Atlas Roadmap Rule",
      enabled: true,
      priority: 1,
      matchMode: "all",
      conditions: [{ field: "title", operator: "contains", value: secretPattern }],
      projectId: "proj-atlas",
      categoryId: "cat-research",
      createdAt: "2026-03-09T08:00:00.000Z",
      updatedAt: "2026-03-09T08:00:00.000Z",
    },
    {
      id: "rule-disabled",
      name: "Disabled Rule",
      enabled: false,
      priority: 2,
      matchMode: "all",
      conditions: [{ field: "url", operator: "contains", value: "/private/roadmap-99" }],
      projectId: "proj-orbit",
      categoryId: null,
      createdAt: "2026-03-09T08:00:00.000Z",
      updatedAt: "2026-03-09T08:00:00.000Z",
    },
  ];

  const observed = reconstructObservedTimeline({
    query: {
      kind: "local-day",
      deviceId: "work-laptop",
      reportingTimeZone: "UTC",
      localDate: "2026-03-09",
    },
    windowEvents: [
      {
        eventId: "win-1",
        bucketId: "aw-watcher-window_work-laptop",
        deviceId: "work-laptop",
        app: "Google Chrome",
        title: secretTitle,
        start: "2026-03-09T09:00:00.000Z",
        end: "2026-03-09T10:00:00.000Z",
      },
      {
        eventId: "win-empty-title",
        bucketId: "aw-watcher-window_work-laptop",
        deviceId: "work-laptop",
        app: "Terminal",
        title: "",
        start: "2026-03-09T10:00:00.000Z",
        end: "2026-03-09T10:30:00.000Z",
      },
      {
        eventId: "win-unknown",
        bucketId: "aw-watcher-window_work-laptop",
        deviceId: "work-laptop",
        app: "Notes App",
        title: unknownSecretTitle,
        start: "2026-03-09T11:00:00.000Z",
        end: "2026-03-09T11:30:00.000Z",
      },
    ],
    idleEvents: [
      {
        eventId: "afk-1",
        bucketId: "aw-watcher-afk_work-laptop",
        deviceId: "work-laptop",
        status: "not-afk",
        start: "2026-03-09T09:00:00.000Z",
        end: "2026-03-09T10:30:00.000Z",
      },
      {
        eventId: "afk-2",
        bucketId: "aw-watcher-afk_work-laptop",
        deviceId: "work-laptop",
        status: "afk",
        start: "2026-03-09T10:30:00.000Z",
        end: "2026-03-09T11:00:00.000Z",
      },
    ],
    webEvents: [
      {
        eventId: "web-1",
        bucketId: "aw-watcher-web-chrome_work-laptop",
        deviceId: "work-laptop",
        browserFamily: "chrome",
        url: secretUrl,
        incognito: false,
        start: "2026-03-09T09:00:00.000Z",
        end: "2026-03-09T10:00:00.000Z",
      },
    ],
    rules,
  });

  const savedEntries: SavedTimelineEntry[] = [
    {
      id: "entry-private-note",
      deviceId: "work-laptop",
      kind: "manual",
      label: "Coaching sync",
      note: secretNote,
      start: "2026-03-09T12:00:00.000Z",
      end: "2026-03-09T12:30:00.000Z",
      projectId: "proj-atlas",
      categoryId: "cat-meeting",
      hiddenSpanId: null,
      sourceAnchors: [],
      createdAt: "2026-03-09T12:35:00.000Z",
      updatedAt: "2026-03-09T12:35:00.000Z",
    },
    {
      id: "entry-empty-note",
      deviceId: "work-laptop",
      kind: "manual",
      label: "Quick check-in",
      note: "",
      start: "2026-03-09T12:30:00.000Z",
      end: "2026-03-09T12:45:00.000Z",
      projectId: null,
      categoryId: null,
      hiddenSpanId: null,
      sourceAnchors: [],
      createdAt: "2026-03-09T12:50:00.000Z",
      updatedAt: "2026-03-09T12:50:00.000Z",
    },
  ];

  const edited = reconstructEditedTimeline({
    deviceId: "work-laptop",
    observed,
    entries: savedEntries,
    hiddenSpans: [],
    fieldOverrides: [],
  });

  it("redacts titles (including unknown spans and empty titles), URLs, notes (including empty notes), and rule patterns (including explanation reasons) by default with zero leaks", () => {
    const projectedObserved = projectMcpObservedSpans(observed.spans, {
      policy: DEFAULT_REDACT_ALL,
      offset: 0,
      limit: 50,
      maxSourcesPerSpan: 10,
    });
    const projectedEdited = projectMcpEditedTimeline(
      {
        spans: edited.spans,
        entries: savedEntries,
        hiddenSpans: [],
        fieldOverrides: [],
      },
      {
        policy: DEFAULT_REDACT_ALL,
        offset: 0,
        limit: 50,
        maxSourcesPerSpan: 10,
      },
    );
    const projectedRules = projectMcpRules(rules, {
      includeDisabled: true,
      allowRulePatterns: false,
      offset: 0,
      limit: 50,
    });

    const serialized = JSON.stringify({
      projectedObserved,
      projectedEdited,
      projectedRules,
    });
    expect(serialized).not.toContain(secretTitle);
    expect(serialized).not.toContain(unknownSecretTitle);
    expect(serialized).not.toContain(secretUrl);
    expect(serialized).not.toContain(secretNote);
    expect(serialized).not.toContain(secretPattern);
    expect(serialized).not.toContain("/private/roadmap-99");

    // Zero existence side-channel: even empty titles and empty notes stay null + *Redacted: true
    const emptyTitleSpan = projectedObserved.items.find(
      (s) => s.kind === "active" && s.app === "Terminal",
    );
    expect(emptyTitleSpan?.kind).toBe("active");
    if (emptyTitleSpan?.kind === "active") {
      expect(emptyTitleSpan.sources[0]?.title).toBeNull();
      expect(emptyTitleSpan.sources[0]?.titleRedacted).toBe(true);
    }

    const emptyNoteEntry = projectedEdited.entries.find((e) => e.id === "entry-empty-note");
    expect(emptyNoteEntry?.note).toBeNull();
    expect(emptyNoteEntry?.noteRedacted).toBe(true);

    // Unknown missing-idle-status span also redacts its retained window title
    const unknownSpan = projectedObserved.items.find((s) => s.kind === "unknown");
    expect(unknownSpan?.kind).toBe("unknown");
    if (unknownSpan?.kind === "unknown") {
      expect(unknownSpan.sources[0]?.title).toBeNull();
      expect(unknownSpan.sources[0]?.titleRedacted).toBe(true);
    }

    // Rule explanation patterns are scrubbed from pattern, summary, and reason
    const chromeSpan = projectedObserved.items[0];
    expect(chromeSpan?.kind).toBe("active");
    if (chromeSpan?.kind === "active") {
      expect(chromeSpan.site).toBe("docs.example.test");
      expect(chromeSpan.url).toBeNull();
      expect(chromeSpan.urlRedacted).toBe(true);
      expect(chromeSpan.assignmentExplanation?.project.matchedConditions[0]).toEqual({
        field: "title",
        operator: "contains",
        pattern: null,
        patternRedacted: true,
        summary: "title contains [redacted]",
      });
      expect(chromeSpan.assignmentExplanation?.project.reason).toBe(
        'Matched rule "Atlas Roadmap Rule" (1 condition; patterns redacted)',
      );
    }
  });

  it("releases each sensitive field independently when its policy flag is granted", () => {
    expect(
      buildMcpRedactionSummary({
        allowTitles: true,
        allowUrls: false,
        allowNotes: true,
        allowRulePatterns: false,
      }),
    ).toEqual({
      titles: "granted",
      urls: "redacted",
      notes: "granted",
      rulePatterns: "redacted",
    });

    const titlesOnly = projectMcpObservedSpans(observed.spans, {
      policy: { ...DEFAULT_REDACT_ALL, allowTitles: true },
      offset: 0,
      limit: 50,
      maxSourcesPerSpan: 10,
    });
    const titlesJson = JSON.stringify(titlesOnly);
    expect(titlesJson).toContain(secretTitle);
    expect(titlesJson).toContain(unknownSecretTitle);
    expect(titlesJson).not.toContain(secretUrl);
    const firstActive = titlesOnly.items[0];
    expect(firstActive?.kind).toBe("active");
    if (firstActive?.kind === "active") {
      expect(firstActive.assignmentExplanation?.project.matchedConditions[0]?.pattern).toBeNull();
      expect(firstActive.assignmentExplanation?.project.matchedConditions[0]?.patternRedacted).toBe(
        true,
      );
    }

    const patternsOnly = projectMcpRules(rules, {
      includeDisabled: false,
      allowRulePatterns: true,
      offset: 0,
      limit: 50,
    });
    expect(patternsOnly.items).toHaveLength(1);
    expect(patternsOnly.items[0]?.conditions[0]?.value).toBe(secretPattern);
    expect(patternsOnly.items[0]?.conditions[0]?.valueRedacted).toBe(false);
  });

  it("slices spans, rules, and report breakdowns with accurate resultBounds metadata", () => {
    const page1 = projectMcpObservedSpans(observed.spans, {
      policy: DEFAULT_REDACT_ALL,
      offset: 0,
      limit: 2,
      maxSourcesPerSpan: 1,
    });
    expect(page1.items).toHaveLength(2);
    expect(page1.bounds).toEqual({
      totalCount: observed.spans.length,
      returnedCount: 2,
      offset: 0,
      limit: 2,
      truncated: observed.spans.length > 2,
    });

    const reportSlice = projectMcpReportBreakdowns(
      {
        byCategory: [],
        byProject: [],
        byAttribution: [],
        byDay: [],
        intervals: [
          {
            id: "i1",
            selectionKey: "k1",
            kind: "active",
            entryId: null,
            localDate: "2026-03-09",
            start: "2026-03-09T09:00:00.000Z",
            end: "2026-03-09T10:00:00.000Z",
            durationMs: 3_600_000,
            label: "Code Studio",
            attributionKind: "app",
            attributionKey: "app:Code Studio",
            viaApp: null,
            projectId: null,
            categoryId: null,
          },
          {
            id: "i2",
            selectionKey: "k2",
            kind: "active",
            entryId: null,
            localDate: "2026-03-09",
            start: "2026-03-09T10:00:00.000Z",
            end: "2026-03-09T10:30:00.000Z",
            durationMs: 1_800_000,
            label: "Terminal",
            attributionKind: "app",
            attributionKey: "app:Terminal",
            viaApp: null,
            projectId: null,
            categoryId: null,
          },
        ],
      },
      { rowLimit: 50, intervalLimit: 0, intervalOffset: 0 },
    );
    expect(reportSlice.intervals).toHaveLength(0);
    expect(reportSlice.resultBounds.intervals).toEqual({
      totalCount: 2,
      returnedCount: 0,
      offset: 0,
      limit: 0,
      truncated: true,
    });
  });
});
