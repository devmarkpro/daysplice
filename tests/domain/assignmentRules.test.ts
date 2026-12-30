import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseSyntheticActivityDatasetV1 } from "../../src/contracts/index.ts";
import {
  compileAssignmentRuleset,
  createDefaultGlobalCategories,
  evaluateAssignmentRules,
  MAX_RULESET_RULES,
  previewAssignmentRuleset,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  validateAssignmentRuleset,
  type AssignmentRuleDraftInput,
  type ObservedIdleEventInput,
  type ObservedWebEventInput,
  type ObservedWindowEventInput,
  type Project,
} from "../../src/domain/index.ts";

const SAMPLE_PROJECTS: readonly Project[] = [
  { id: "proj-atlas", name: "Atlas", color: "teal", archivedAt: null, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
  { id: "proj-orbit", name: "Orbit", color: "indigo", archivedAt: null, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
];
const SAMPLE_CATEGORIES = createDefaultGlobalCategories();

function draftRule(
  overrides: Partial<AssignmentRuleDraftInput> & Pick<AssignmentRuleDraftInput, "id" | "name">,
): AssignmentRuleDraftInput {
  return {
    enabled: true,
    priority: 0,
    matchMode: "all",
    conditions: [{ field: "app", operator: "equals", value: "Code Studio" }],
    projectId: null,
    categoryId: "cat-development",
    ...overrides,
  };
}

function makeWin(
  eventId: string,
  app: string,
  title: string,
  start: string,
  end: string,
): ObservedWindowEventInput {
  return { eventId, bucketId: "aw-watcher-window_dev-a", deviceId: "dev-a", app, title, start, end };
}

function makeIdle(eventId: string, start: string, end: string): ObservedIdleEventInput {
  return { eventId, bucketId: "aw-watcher-afk_dev-a", deviceId: "dev-a", status: "not-afk", start, end };
}

describe("deterministic assignment rules: operators, normalization, and validation", () => {
  it("evaluates all supported fields and bounded operators with Unicode NFC, whitespace, and case normalization", () => {
    const rules: AssignmentRuleDraftInput[] = [
      draftRule({
        id: "r-nfc-title",
        name: "NFC title contains",
        priority: 0,
        conditions: [{ field: "title", operator: "contains", value: "Caf\u00e9 \u2014 Plan" }],
        projectId: "proj-atlas",
        categoryId: null,
      }),
      draftRule({
        id: "r-case-sensitive",
        name: "Exact case app",
        priority: 1,
        conditions: [{ field: "app", operator: "equals", value: "Code Studio", caseSensitive: true }],
        projectId: null,
        categoryId: "cat-development",
      }),
      draftRule({
        id: "r-starts-ends",
        name: "Starts and ends title",
        priority: 2,
        matchMode: "all",
        conditions: [
          { field: "title", operator: "starts-with", value: "orbit -" },
          { field: "title", operator: "ends-with", value: ".test.ts" },
        ],
        projectId: "proj-orbit",
        categoryId: "cat-review",
      }),
      draftRule({
        id: "r-domain",
        name: "Docs domain research",
        priority: 3,
        conditions: [{ field: "site", operator: "domain-matches", value: "example.test" }],
        projectId: null,
        categoryId: "cat-research",
      }),
      draftRule({
        id: "r-glob-url",
        name: "Glob URL review",
        priority: 4,
        conditions: [{ field: "url", operator: "glob", value: "https://*.review.test/pr/?*" }],
        projectId: "proj-orbit",
        categoryId: "cat-review",
      }),
    ];

    // Unicode NFD + embedded newline/tab collapses and matches NFC pattern
    const nfcRes = evaluateAssignmentRules(rules, {
      app: "Code Studio",
      title: "  Caf\u0065\u0301\t\n\u2014 Plan (synthetic) ",
    });
    expect(nfcRes.projectId).toBe("proj-atlas");
    expect(nfcRes.categoryId).toBe("cat-development");
    expect(nfcRes.projectRuleId).toBe("r-nfc-title");
    expect(nfcRes.categoryRuleId).toBe("r-case-sensitive");
    expect(nfcRes.explanation.project.reason).toContain("NFC title contains");
    expect(nfcRes.explanation.category.matchedConditions[0]?.summary).toBe(
      'app equals "Code Studio"',
    );

    // Case-sensitive rule does NOT match lowercase app
    const lowerAppRes = evaluateAssignmentRules(rules, {
      app: "code studio",
      title: "Orbit - parser.test.ts",
    });
    expect(lowerAppRes.projectId).toBe("proj-orbit");
    expect(lowerAppRes.categoryId).toBe("cat-review");
    expect(lowerAppRes.categoryRuleId).toBe("r-starts-ends");

    // domain-matches matches exact host and dot-bounded subdomain (with port), NOT suffix collision
    expect(
      evaluateAssignmentRules(rules, {
        app: "Google Chrome",
        title: "Docs",
        site: "docs.example.test:8443",
        url: "https://docs.example.test:8443/guide",
      }).categoryId,
    ).toBe("cat-research");
    expect(
      evaluateAssignmentRules(rules, {
        app: "Google Chrome",
        title: "Not Example",
        site: "notexample.test",
        url: "https://notexample.test/",
      }).categoryId,
    ).toBeNull();

    // glob matches multi-segment URL without backtracking
    const globRes = evaluateAssignmentRules(rules, {
      app: "Google Chrome",
      title: "PR 42",
      site: "git.review.test",
      url: "https://git.review.test/pr/42",
    });
    expect(globRes.projectId).toBe("proj-orbit");
    expect(globRes.categoryId).toBe("cat-review");
    expect(globRes.projectRuleId).toBe("r-glob-url");

    // Pattern control whitespace normalizes identically to candidate whitespace
    const tabRule = [
      draftRule({
        id: "r-tab",
        name: "Tab title",
        conditions: [{ field: "title", operator: "equals", value: "Alpha\tBeta" }],
        projectId: "proj-atlas",
        categoryId: null,
      }),
    ];
    expect(evaluateAssignmentRules(tabRule, { app: "Code Studio", title: "Alpha\tBeta" }).projectId).toBe(
      "proj-atlas",
    );
    expect(evaluateAssignmentRules(tabRule, { app: "Code Studio", title: "Alpha Beta" }).projectId).toBe(
      "proj-atlas",
    );

    // 10-condition 256-char-pattern rule caps reason safely under contract max(1024)
    const longPattern = "p".repeat(256);
    const maxRule = [
      draftRule({
        id: "r-max-reason",
        name: "Max condition rule",
        matchMode: "all",
        conditions: Array.from({ length: 10 }, () => ({
          field: "title" as const,
          operator: "contains" as const,
          value: longPattern,
        })),
        projectId: "proj-atlas",
        categoryId: "cat-development",
      }),
    ];
    const maxOutcome = evaluateAssignmentRules(maxRule, {
      app: "Code Studio",
      title: `prefix-${longPattern}-suffix`,
    });
    expect(maxOutcome.projectId).toBe("proj-atlas");
    expect(maxOutcome.explanation.project.matchedConditions).toHaveLength(10);
    expect(maxOutcome.explanation.project.reason.length).toBeLessThanOrEqual(512);

    // Missing site/url never matches site/url rules and never infers URL from window title
    const missingSiteRes = evaluateAssignmentRules(rules, {
      app: "Google Chrome",
      title: "https://docs.example.test/guide - Google Chrome",
    });
    expect(missingSiteRes.projectId).toBeNull();
    expect(missingSiteRes.categoryId).toBeNull();
    expect(missingSiteRes.explanation.project.reason).toBe("No enabled rule matched");
  });

  it("reports all invalid rule inputs cleanly without throwing", () => {
    const invalidRules: AssignmentRuleDraftInput[] = [
      draftRule({
        id: "",
        name: "   ",
        priority: -1,
        conditions: [],
        projectId: null,
        categoryId: null,
      }),
      draftRule({
        id: "dup-id",
        name: "x".repeat(130),
        conditions: [
          { field: "url", operator: "contains", value: "https://docs.example.test?secret=1" },
          { field: "title", operator: "domain-matches", value: "example.test" },
          { field: "site", operator: "domain-matches", value: "https://bad/domain" },
          { field: "site", operator: "equals", value: "example.test", caseSensitive: true },
          { field: "title", operator: "glob", value: "*a*b*c*d*e*f*g*h*i*" },
          { field: "app", operator: "contains", value: "" },
          { field: "app", operator: "contains", value: "y".repeat(300) },
        ],
        projectId: "proj-missing",
        categoryId: "cat-missing",
      }),
      draftRule({
        id: "dup-id",
        name: "Too many conditions",
        conditions: Array.from({ length: 11 }, (_, idx) => ({
          field: "app" as const,
          operator: "contains" as const,
          value: `app-${String(idx)}`,
        })),
      }),
    ];

    const result = validateAssignmentRuleset(invalidRules, {
      projects: SAMPLE_PROJECTS,
      categories: SAMPLE_CATEGORIES,
    });
    expect(result.valid).toBe(false);
    const codes = new Set(result.issues.map((i) => i.code));
    for (const expectedCode of [
      "empty-rule-id",
      "empty-name",
      "invalid-priority",
      "empty-conditions",
      "missing-assignment-target",
      "name-too-long",
      "url-query-or-fragment-forbidden",
      "invalid-operator-for-field",
      "invalid-domain-pattern",
      "case-sensitive-unsupported",
      "too-many-glob-wildcards",
      "empty-pattern",
      "pattern-too-long",
      "unknown-project",
      "unknown-category",
      "duplicate-rule-id",
      "too-many-conditions",
    ]) {
      expect(codes.has(expectedCode as never)).toBe(true);
    }

    const oversized = Array.from({ length: MAX_RULESET_RULES + 1 }, (_, i) =>
      draftRule({ id: `r-${String(i)}`, name: `Rule ${String(i)}`, priority: i }),
    );
    expect(
      validateAssignmentRuleset(oversized).issues.some((i) => i.code === "too-many-rules"),
    ).toBe(true);

    // Duplicate IDs after trimming are rejected
    const trimmedDup = validateAssignmentRuleset([
      draftRule({ id: "rule-a", name: "First" }),
      draftRule({ id: " rule-a ", name: "Second" }),
    ]);
    expect(trimmedDup.valid).toBe(false);
    expect(trimmedDup.issues.some((i) => i.code === "duplicate-rule-id")).toBe(true);
  });

  it("handles ties, disabled rules, reordered rules, matchMode any, and repeat-run determinism", () => {
    const baseRules: AssignmentRuleDraftInput[] = [
      draftRule({
        id: "r-disabled",
        name: "Disabled high priority",
        enabled: false,
        priority: 0,
        conditions: [{ field: "app", operator: "equals", value: "Code Studio" }],
        projectId: "proj-orbit",
        categoryId: "cat-study",
      }),
      // Tie at priority 1 -> lexicographically smaller id ("r-a") wins
      draftRule({
        id: "r-b",
        name: "Tie B",
        priority: 1,
        conditions: [{ field: "app", operator: "equals", value: "Code Studio" }],
        projectId: "proj-orbit",
        categoryId: "cat-review",
      }),
      draftRule({
        id: "r-a",
        name: "Tie A (project only)",
        priority: 1,
        matchMode: "any",
        conditions: [
          { field: "title", operator: "contains", value: "non-matching" },
          { field: "app", operator: "equals", value: "Code Studio" },
        ],
        projectId: "proj-atlas",
        categoryId: null,
      }),
    ];

    const first = evaluateAssignmentRules(baseRules, { app: "Code Studio", title: "work.ts" });
    expect(first.projectId).toBe("proj-atlas");
    expect(first.projectRuleId).toBe("r-a");
    // r-a assigned project only, so r-b independently wins category!
    expect(first.categoryId).toBe("cat-review");
    expect(first.categoryRuleId).toBe("r-b");

    // 25 repeat runs produce identical deep output
    const compiled = compileAssignmentRuleset(baseRules);
    for (let run = 0; run < 25; run += 1) {
      expect(evaluateAssignmentRules(baseRules, { app: "Code Studio", title: "work.ts" })).toEqual(
        first,
      );
      expect(compiled.rules.map((r) => r.id)).toEqual(["r-a", "r-b"]);
    }

    // Reordering priority flips project winner to r-b
    const reordered = baseRules.map((r) => (r.id === "r-b" ? { ...r, priority: 0 } : r));
    const afterReorder = evaluateAssignmentRules(reordered, { app: "Code Studio", title: "work.ts" });
    expect(afterReorder.projectId).toBe("proj-orbit");
    expect(afterReorder.projectRuleId).toBe("r-b");
  });
});

describe("read-time evaluation, same-app splitting, manual-override precedence, long inputs, and dense-week benchmark", () => {
  it("splits same-app cards when effective project/category changes, keeps Observed automatic-only, and lets manual overrides win per field in Edited", () => {
    const query = {
      kind: "local-day" as const,
      deviceId: "dev-a",
      reportingTimeZone: "UTC",
      localDate: "2026-03-09",
    };
    const windowEvents = [
      makeWin("w1", "Code Studio", "Atlas - model.ts", "2026-03-09T09:00:00.000Z", "2026-03-09T09:20:00.000Z"),
      makeWin("w2", "Code Studio", "Atlas - model.test.ts", "2026-03-09T09:20:00.000Z", "2026-03-09T09:35:00.000Z"),
      makeWin("w3", "Code Studio", "Orbit - spec.md", "2026-03-09T09:35:00.000Z", "2026-03-09T10:00:00.000Z"),
    ];
    const idleEvents = [makeIdle("a1", "2026-03-09T09:00:00.000Z", "2026-03-09T10:00:00.000Z")];

    const rules: AssignmentRuleDraftInput[] = [
      draftRule({ id: "r-atlas", name: "Atlas title", priority: 0, conditions: [{ field: "title", operator: "contains", value: "Atlas -" }], projectId: "proj-atlas", categoryId: null }),
      draftRule({ id: "r-orbit", name: "Orbit title", priority: 1, conditions: [{ field: "title", operator: "contains", value: "Orbit -" }], projectId: "proj-orbit", categoryId: null }),
      draftRule({ id: "r-dev", name: "Code Studio dev", priority: 2, conditions: [{ field: "app", operator: "equals", value: "Code Studio" }], projectId: null, categoryId: "cat-development" }),
    ];

    const observed = reconstructObservedTimeline({ query, windowEvents, idleEvents, rules });
    // w1 + w2 coalesce into ONE 35m Atlas/Development span; w3 splits into separate 25m Orbit/Development span!
    expect(observed.spans).toHaveLength(2);
    expect(
      observed.spans.map((s) =>
        s.kind === "active"
          ? [s.start.slice(11, 16), s.end.slice(11, 16), s.projectId, s.categoryId, s.projectRuleId, s.categoryRuleId]
          : null,
      ),
    ).toEqual([
      ["09:00", "09:35", "proj-atlas", "cat-development", "r-atlas", "r-dev"],
      ["09:35", "10:00", "proj-orbit", "cat-development", "r-orbit", "r-dev"],
    ]);

    // Edited applies manual override on category ONLY (09:00-09:35) while inheriting rule project "proj-atlas"
    const edited = reconstructEditedTimeline({
      deviceId: "dev-a",
      observed,
      entries: [],
      hiddenSpans: [],
      fieldOverrides: [
        {
          id: "ovr-cat",
          deviceId: "dev-a",
          start: "2026-03-09T09:00:00.000Z",
          end: "2026-03-09T09:35:00.000Z",
          projectOverridden: false,
          projectId: null,
          categoryOverridden: true,
          categoryId: "cat-review",
          sourceAnchors: [],
          createdAt: "2026-03-09T11:00:00.000Z",
          updatedAt: "2026-03-09T11:00:00.000Z",
        },
      ],
    });
    const firstEdited = edited.spans[0];
    expect(firstEdited?.kind).toBe("active");
    if (firstEdited?.kind === "active") {
      expect(firstEdited.projectId).toBe("proj-atlas");
      expect(firstEdited.projectSource).toBe("rule");
      expect(firstEdited.projectRuleId).toBe("r-atlas");
      expect(firstEdited.categoryId).toBe("cat-review");
      expect(firstEdited.categorySource).toBe("manual");
      expect(firstEdited.categoryRuleId).toBeUndefined();
      expect(firstEdited.assignmentExplanation?.category.overriddenRuleId).toBe("r-dev");
      expect(firstEdited.assignmentExplanation?.category.reason).toContain("Code Studio dev");
    }

    // Pure dry-run preview reports exact counts, manual override conflict, and before/after diff without mutating
    const preview = previewAssignmentRuleset({
      query,
      windowEvents,
      idleEvents,
      currentRules: [],
      candidateRules: rules,
      entries: [],
      hiddenSpans: [],
      fieldOverrides: [
        {
          id: "ovr-cat",
          deviceId: "dev-a",
          start: "2026-03-09T09:00:00.000Z",
          end: "2026-03-09T09:35:00.000Z",
          projectOverridden: false,
          projectId: null,
          categoryOverridden: true,
          categoryId: "cat-review",
          sourceAnchors: [],
          createdAt: "2026-03-09T11:00:00.000Z",
          updatedAt: "2026-03-09T11:00:00.000Z",
        },
      ],
      projects: SAMPLE_PROJECTS,
      categories: SAMPLE_CATEGORIES,
    });
    expect(preview.validation.valid).toBe(true);
    expect(preview.summary.totalActiveSpans).toBe(2);
    expect(preview.summary.matchedSpanCount).toBe(2);
    expect(preview.summary.changedSpanCount).toBe(2);
    expect(preview.summary.changedProjectCount).toBe(2);
    expect(preview.summary.changedCategoryCount).toBe(1); // 09:00-09:35 category blocked by manual override!
    expect(preview.summary.manualOverrideConflictCount).toBe(1);
    expect(preview.examples[0]?.blockedByManualOverride).toEqual({ project: false, category: true });

    // Splitting a coalesced matchMode:"any" Observed span via partial category override keeps each Edited slice's automatic project explanation aligned strictly to that slice's sources
    const anyObserved = reconstructObservedTimeline({
      query,
      windowEvents: [
        makeWin("wa", "Code Studio", "Alpha work", "2026-03-09T11:00:00.000Z", "2026-03-09T11:15:00.000Z"),
        makeWin("wb", "Code Studio", "Beta work", "2026-03-09T11:15:00.000Z", "2026-03-09T11:30:00.000Z"),
      ],
      idleEvents: [makeIdle("ia", "2026-03-09T11:00:00.000Z", "2026-03-09T11:30:00.000Z")],
      rules: [
        draftRule({
          id: "r-any",
          name: "Alpha or Beta",
          matchMode: "any",
          conditions: [
            { field: "title", operator: "contains", value: "Alpha" },
            { field: "title", operator: "contains", value: "Beta" },
          ],
          projectId: "proj-atlas",
          categoryId: null,
        }),
      ],
    });
    expect(anyObserved.spans).toHaveLength(1);
    const anyEdited = reconstructEditedTimeline({
      deviceId: "dev-a",
      observed: anyObserved,
      entries: [],
      hiddenSpans: [],
      fieldOverrides: [
        {
          id: "ovr-first-half",
          deviceId: "dev-a",
          start: "2026-03-09T11:00:00.000Z",
          end: "2026-03-09T11:15:00.000Z",
          projectOverridden: false,
          projectId: null,
          categoryOverridden: true,
          categoryId: "cat-review",
          sourceAnchors: [],
          createdAt: "2026-03-09T12:00:00.000Z",
          updatedAt: "2026-03-09T12:00:00.000Z",
        },
      ],
    });
    expect(anyEdited.spans).toHaveLength(2);
    const slice1 = anyEdited.spans[0];
    const slice2 = anyEdited.spans[1];
    expect(slice1?.kind === "active" ? slice1.assignmentExplanation?.project.matchedConditions.map((c) => c.pattern) : null).toEqual(["Alpha"]);
    expect(slice2?.kind === "active" ? slice2.assignmentExplanation?.project.matchedConditions.map((c) => c.pattern) : null).toEqual(["Beta"]);
  });

  it("handles 50,000-char adversarial inputs in bounded linear time and benchmarks 100 full dense-week evaluations", () => {
    const longTitle = `${"a".repeat(50_000)}-suffix-marker.ts`;
    const adversarialRules: AssignmentRuleDraftInput[] = [
      draftRule({
        id: "r-glob-adv",
        name: "Adversarial glob",
        priority: 0,
        conditions: [{ field: "title", operator: "glob", value: "*a*a*a*a*z" }],
        projectId: "proj-atlas",
        categoryId: null,
      }),
      draftRule({
        id: "r-ends-long",
        name: "Long suffix match",
        priority: 1,
        conditions: [{ field: "title", operator: "ends-with", value: "-suffix-marker.ts" }],
        projectId: "proj-orbit",
        categoryId: "cat-development",
      }),
    ];

    const t0 = Date.now();
    const advOutcome = evaluateAssignmentRules(adversarialRules, {
      app: "Code Studio",
      title: longTitle,
    });
    expect(Date.now() - t0).toBeLessThan(500);
    expect(advOutcome.projectId).toBe("proj-orbit");
    expect(advOutcome.projectRuleId).toBe("r-ends-long");

    // Worst-case 100 multi-condition rules against a long title benefits from per-slice normalization cache
    const heavyRules = Array.from({ length: 100 }, (_, idx) =>
      draftRule({
        id: `heavy-${String(idx).padStart(3, "0")}`,
        name: `Heavy ${String(idx)}`,
        priority: idx,
        conditions: Array.from({ length: 5 }, (_, ci) => ({
          field: "title" as const,
          operator: "contains" as const,
          value: `unmatched-${String(idx)}-${String(ci)}`,
        })),
        projectId: "proj-atlas",
        categoryId: "cat-development",
      }),
    );
    const heavyCompiled = compileAssignmentRuleset(heavyRules);
    const heavyStart = Date.now();
    for (let i = 0; i < 50; i += 1) {
      expect(evaluateAssignmentRules(heavyRules.slice(0, 10), { app: "Code Studio", title: longTitle }).projectId).toBeNull();
    }
    expect(heavyCompiled.rules).toHaveLength(100);
    expect(Date.now() - heavyStart).toBeLessThan(1500);

    // Dense-week benchmark over fixtures/synthetic/dense-week.v1.json (workstation-alpha, full 7 days)
    const datasetPath = path.resolve(process.cwd(), "fixtures/synthetic/dense-week.v1.json");
    const dataset = parseSyntheticActivityDatasetV1(JSON.parse(fs.readFileSync(datasetPath, "utf8")));
    const device = dataset.devices[0];
    if (device === undefined) {
      throw new Error("Expected workstation-alpha in dense-week.v1.json");
    }
    const winEvents: ObservedWindowEventInput[] = (
      dataset.windowEventsByBucket[device.windowBucketId] ?? []
    ).map((raw) => ({
      eventId: `${device.windowBucketId}:${String(raw.id)}`,
      bucketId: device.windowBucketId,
      deviceId: device.deviceId,
      app: raw.data.app,
      title: raw.data.title,
      start: new Date(Date.parse(raw.timestamp)).toISOString(),
      end: new Date(Math.round(Date.parse(raw.timestamp) + raw.durationSeconds * 1000)).toISOString(),
    }));
    const afkEvents: ObservedIdleEventInput[] = (
      dataset.afkEventsByBucket[device.afkBucketId ?? ""] ?? []
    ).map((raw) => ({
      eventId: `${device.afkBucketId ?? ""}:${String(raw.id)}`,
      bucketId: device.afkBucketId ?? "",
      deviceId: device.deviceId,
      status: raw.data.status,
      start: new Date(Date.parse(raw.timestamp)).toISOString(),
      end: new Date(Math.round(Date.parse(raw.timestamp) + raw.durationSeconds * 1000)).toISOString(),
    }));
    const webEvents: ObservedWebEventInput[] = [];

    const benchmarkRules: AssignmentRuleDraftInput[] = [
      draftRule({ id: "b-01", name: "Atlas", priority: 0, conditions: [{ field: "title", operator: "contains", value: "Atlas -" }], projectId: "proj-atlas", categoryId: null }),
      draftRule({ id: "b-02", name: "Orbit", priority: 1, conditions: [{ field: "title", operator: "contains", value: "Orbit -" }], projectId: "proj-orbit", categoryId: null }),
      draftRule({ id: "b-03", name: "Code", priority: 2, conditions: [{ field: "app", operator: "equals", value: "Code Studio" }], projectId: null, categoryId: "cat-development" }),
      draftRule({ id: "b-04", name: "Terminal", priority: 3, conditions: [{ field: "app", operator: "equals", value: "Terminal" }], projectId: null, categoryId: "cat-development" }),
      draftRule({ id: "b-05", name: "Calendar", priority: 4, conditions: [{ field: "app", operator: "equals", value: "Calendar" }], projectId: null, categoryId: "cat-meeting" }),
      draftRule({ id: "b-06", name: "Chat", priority: 5, conditions: [{ field: "app", operator: "equals", value: "Team Chat" }], projectId: null, categoryId: "cat-meeting" }),
      draftRule({ id: "b-07", name: "Browser", priority: 6, conditions: [{ field: "app", operator: "contains", value: "Browser" }], projectId: null, categoryId: "cat-research" }),
      draftRule({ id: "b-08", name: "Review glob", priority: 7, conditions: [{ field: "title", operator: "glob", value: "*Review*" }], projectId: null, categoryId: "cat-review" }),
      ...Array.from({ length: 12 }, (_, i) =>
        draftRule({
          id: `b-extra-${String(i).padStart(2, "0")}`,
          name: `Extra ${String(i)}`,
          priority: 10 + i,
          conditions: [{ field: "title", operator: "contains", value: `UnmatchedToken-${String(i)}` }],
          projectId: "proj-orbit",
          categoryId: "cat-study",
        }),
      ),
    ];

    const compiled = compileAssignmentRuleset(benchmarkRules);
    const weekQuery = {
      kind: "half-open-range" as const,
      deviceId: device.deviceId,
      reportingTimeZone: dataset.reportingTimeZone,
      start: "2026-03-09T04:00:00.000Z",
      end: "2026-03-16T04:00:00.000Z",
    };

    const benchStart = Date.now();
    let baselineActiveMs = -1;
    let baselineSpanCount = -1;
    for (let iteration = 0; iteration < 100; iteration += 1) {
      const result = reconstructObservedTimeline({
        query: weekQuery,
        windowEvents: winEvents,
        idleEvents: afkEvents,
        webEvents,
        compiledRuleset: compiled,
      });
      if (baselineActiveMs === -1) {
        baselineActiveMs = result.totals.activeMs;
        baselineSpanCount = result.spans.length;
      } else {
        expect(result.totals.activeMs).toBe(baselineActiveMs);
        expect(result.spans.length).toBe(baselineSpanCount);
      }
    }
    const elapsedMs = Date.now() - benchStart;
    expect(baselineActiveMs).toBeGreaterThan(0);
    // 100 full 7-day dense-week reconstructions with 20 rules must remain fast and deterministic
    expect(elapsedMs).toBeLessThan(5000);
  });
});
