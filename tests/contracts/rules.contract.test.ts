import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONTRACT_VERSION,
  parseRulesPreviewResponseV1,
  parseRulesResponseV1,
  parseTimelineResponseV1,
  replaceRulesRequestV1Schema,
} from "../../src/contracts/index.ts";

function readContractFixture(fileName: string): unknown {
  return JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), "fixtures/contracts", fileName), "utf8"),
  ) as unknown;
}

describe("Assignment rules and preview v1 JSON contract fixtures", () => {
  it("parses rules.v1.json and rules-preview.v1.json cleanly", () => {
    const rules = parseRulesResponseV1(readContractFixture("rules.v1.json"));
    expect(rules.contractVersion).toBe(CONTRACT_VERSION);
    expect(rules.rules).toHaveLength(3);
    expect(rules.rules[2]?.conditions[0]?.operator).toBe("domain-matches");

    const preview = parseRulesPreviewResponseV1(readContractFixture("rules-preview.v1.json"));
    expect(preview.contractVersion).toBe(CONTRACT_VERSION);
    expect(preview.validation.valid).toBe(true);
    expect(preview.summary.manualOverrideConflictCount).toBe(1);
    expect(preview.examples[0]?.after.explanation.project.ruleId).toBe("rule-atlas-title");
  });

  it("rejects manual explanation sources inside Observed timeline responses", () => {
    const timeline = parseTimelineResponseV1(readContractFixture("timeline.v1.json"));
    const firstActive = timeline.spans.find((s) => s.kind === "active");
    expect(firstActive?.kind).toBe("active");
    if (firstActive?.kind !== "active") {
      return;
    }

    expect(() =>
      parseTimelineResponseV1({
        ...timeline,
        spans: timeline.spans.map((span) =>
          span === firstActive
            ? {
                ...span,
                assignmentExplanation: {
                  project: {
                    field: "project",
                    source: "manual",
                    valueId: "proj-atlas",
                    ruleId: null,
                    ruleName: null,
                    matchedConditions: [],
                    reason: "Manual override",
                  },
                  category: {
                    field: "category",
                    source: "unassigned",
                    valueId: null,
                    ruleId: null,
                    ruleName: null,
                    matchedConditions: [],
                    reason: "No enabled rule matched",
                  },
                },
              }
            : span,
        ),
      }),
    ).toThrow(/automatic classification only/i);

    // Enforce strictObject + required expectedRevision on replaceRulesRequestV1Schema
    expect(replaceRulesRequestV1Schema.safeParse({ rules: [] }).success).toBe(false);
    expect(
      replaceRulesRequestV1Schema.safeParse({
        rules: [
          {
            id: "r1",
            name: "Typo check",
            enabled: true,
            priority: 0,
            matchMode: "all",
            conditions: [{ field: "app", operator: "equals", value: "Code", caseSensitve: true }],
            projectId: "proj-atlas",
            categoryId: null,
          },
        ],
        expectedRevision: 0,
      }).success,
    ).toBe(false);

    // Enforce active span explanation valueId consistency
    expect(() =>
      parseTimelineResponseV1({
        ...timeline,
        spans: timeline.spans.map((span) =>
          span === firstActive
            ? {
                ...span,
                projectId: "proj-atlas",
                projectSource: "rule",
                assignmentExplanation: {
                  project: {
                    field: "project",
                    source: "rule",
                    valueId: "proj-wrong",
                    ruleId: "r1",
                    ruleName: "Rule",
                    matchedConditions: [],
                    reason: "Mismatch",
                  },
                  category: {
                    field: "category",
                    source: "unassigned",
                    valueId: null,
                    ruleId: null,
                    ruleName: null,
                    matchedConditions: [],
                    reason: "None",
                  },
                },
              }
            : span,
        ),
      }),
    ).toThrow(/valueId/i);
  });
});
