import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_MCP_READ_SCOPES,
  MCP_MAX_REPORT_ROW_LIMIT,
  MCP_MAX_SPAN_LIMIT,
  MCP_SENSITIVE_READ_SCOPES,
  MCP_WRITE_PROPOSAL_SCOPES,
  mcpGetCapabilitiesToolInputV1Schema,
  mcpGetEditedTimelineToolInputV1Schema,
  mcpGetObservedActivityToolInputV1Schema,
  mcpGetReportSummaryToolInputV1Schema,
  mcpListRulesToolInputV1Schema,
  parseMcpCapabilitiesResponseV1,
  parseMcpEditedTimelineResponseV1,
  parseMcpObservedActivityResponseV1,
  parseMcpProposalResponseV1,
  parseMcpProposalsListResponseV1,
  parseMcpReportSummaryResponseV1,
  parseMcpRulesResponseV1,
  parseUiAgentProposalsResponseV1,
  RULES_APPLY_SCOPE_WARNING,
} from "../../src/contracts/index.ts";

function readContractFixture(fileName: string): Record<string, unknown> {
  const fullPath = path.resolve(process.cwd(), "fixtures/contracts", fileName);
  return JSON.parse(fs.readFileSync(fullPath, "utf8")) as Record<string, unknown>;
}

describe("MCP v1 contract fixtures and strict schemas (#23)", () => {
  it("parses all five versioned MCP v1 contract fixtures", () => {
    const capabilities = parseMcpCapabilitiesResponseV1(
      readContractFixture("mcp-capabilities.v1.json"),
    );
    expect(capabilities.mode).toBe("read-only");
    expect(capabilities.writesEnabled).toBe(false);
    expect(capabilities.tools).toHaveLength(14);
    expect(capabilities.grantedScopes).not.toContain("read:watchers");
    expect(capabilities.tools).toContainEqual({ name: "daysplice_get_watcher_context", readOnly: true, requiredScope: "read:watchers" });
    expect(capabilities.grantedScopes).not.toContain("read:ai");
    expect(capabilities.tools.filter((tool) => tool.requiredScope === "read:ai")).toHaveLength(2);
    expect(capabilities.privacyNotice.redaction).toEqual({
      titles: "redacted",
      urls: "redacted",
      notes: "redacted",
      rulePatterns: "redacted",
    });

    const activity = parseMcpObservedActivityResponseV1(
      readContractFixture("mcp-observed-activity.v1.json"),
    );
    expect(activity.basis).toBe("observed");
    expect(activity.totals.activeMs).toBe(3_600_000);
    expect(activity.spans[0]?.kind).toBe("active");

    const edited = parseMcpEditedTimelineResponseV1(
      readContractFixture("mcp-edited-timeline.v1.json"),
    );
    expect(edited.observed.totals.activeMs).toBe(3_600_000);
    expect(edited.edited.totals.manualEntryMs).toBe(900_000);
    expect(edited.edited.blocks).toHaveLength(1);
    expect(edited.edited.blocks?.[0]).toMatchObject({
      basis: "captured-evidence",
      note: null,
      noteRedacted: true,
      activeMs: 2_700_000,
    });
    expect(edited.resultBounds.blocks?.totalCount).toBe(1);

    const rules = parseMcpRulesResponseV1(readContractFixture("mcp-rules.v1.json"));
    expect(rules.rules[0]?.conditions[0]).toEqual({
      field: "site",
      operator: "domain-matches",
      value: null,
      valueRedacted: true,
    });

    const report = parseMcpReportSummaryResponseV1(
      readContractFixture("mcp-report-summary.v1.json"),
    );
    expect(report.totals.filteredActiveMs).toBe(3_600_000);
    expect(report.resultBounds.intervals.truncated).toBe(true);
    expect(report.intervals).toHaveLength(1);
  });

  it("keeps default MCP scopes read-only with zero sensitive or write scopes", () => {
    for (const sensitive of MCP_SENSITIVE_READ_SCOPES) {
      expect(DEFAULT_MCP_READ_SCOPES).not.toContain(sensitive);
    }
    for (const writeScope of MCP_WRITE_PROPOSAL_SCOPES) {
      expect(DEFAULT_MCP_READ_SCOPES).not.toContain(writeScope);
    }
  });

  it("parses MCP proposal and UI agent approvals fixtures and enforces noteRedacted and mode invariants (#24)", () => {
    const proposal = parseMcpProposalResponseV1(readContractFixture("mcp-proposal.v1.json"));
    expect(proposal.proposal.status).toBe("pending");
    expect(proposal.proposal.preview.rawActivityWatchImmutable).toBe(true);
    expect(proposal.proposal.preview.noteRedacted).toBe(true);
    expect(proposal.proposal.preview.proposedNote).toBeNull();

    const mcpList = parseMcpProposalsListResponseV1(
      readContractFixture("mcp-proposals-list.v1.json"),
    );
    expect(mcpList.proposals).toHaveLength(1);
    expect(mcpList.proposals[0]?.status).toBe("approved");
    expect(mcpList.proposals[0]?.preview.noteRedacted).toBe(true);
    expect(mcpList.proposals[0]?.preview.proposedNote).toBeNull();
    expect(mcpList.resultBounds.totalCount).toBe(1);

    const uiList = parseUiAgentProposalsResponseV1(
      readContractFixture("ui-agent-proposals.v1.json"),
    );
    expect(uiList.proposals).toHaveLength(1);
    expect(uiList.proposals[0]?.status).toBe("approved");
    expect(uiList.proposals[0]?.appliedRevision).toBe(4);
    expect(uiList.proposals[0]?.preview.noteRedacted).toBe(false);

    // Reject leaked proposedNote when noteRedacted is true
    const leaked = readContractFixture("mcp-proposal.v1.json");
    const prop = leaked["proposal"] as Record<string, unknown>;
    const preview = prop["preview"] as Record<string, unknown>;
    preview["proposedNote"] = "Should not leak";
    expect(() => parseMcpProposalResponseV1(leaked)).toThrow(/proposedNote must be null/);

    // Reject inconsistent capabilities mode vs writesEnabled
    const badCaps = readContractFixture("mcp-capabilities.v1.json");
    badCaps["writesEnabled"] = true;
    expect(() => parseMcpCapabilitiesResponseV1(badCaps)).toThrow(/writesEnabled/);

    // Parse rule revision proposal fixture (#25) and enforce pattern/value redaction invariants
    const ruleProp = parseMcpProposalResponseV1(readContractFixture("mcp-rule-proposal.v1.json"));
    expect(ruleProp.proposal.domain).toBe("rules");
    expect(ruleProp.proposal.operation).toBe("replace-rules");
    expect(ruleProp.proposal.preview.rulesPreview?.scopeWarning).toBe(RULES_APPLY_SCOPE_WARNING);
    expect(
      ruleProp.proposal.preview.rulesPreview?.proposedRules[0]?.conditions[0]?.valueRedacted,
    ).toBe(true);
    expect(ruleProp.proposal.preview.rulesPreview?.proposedRules[0]?.conditions[0]?.value).toBeNull();

    const leakedRuleProp = readContractFixture("mcp-rule-proposal.v1.json");
    const leakedRulesPreview = (
      (leakedRuleProp["proposal"] as Record<string, unknown>)["preview"] as Record<string, unknown>
    )["rulesPreview"] as Record<string, unknown>;
    const leakedRule = (leakedRulesPreview["proposedRules"] as Record<string, unknown>[])[0];
    const leakedCond = (leakedRule?.["conditions"] as Record<string, unknown>[])[0];
    if (leakedCond !== undefined) {
      leakedCond["value"] = "Code Studio";
    }
    expect(() => parseMcpProposalResponseV1(leakedRuleProp)).toThrow(/value must be null/);
  });

  it("rejects forged extra arguments, oversized ranges, and out-of-bounds limits on tool inputs", () => {
    // Forged scope expansion arguments
    expect(
      mcpGetCapabilitiesToolInputV1Schema.safeParse({ scopes: ["read:titles"] }).success,
    ).toBe(false);
    expect(
      mcpGetObservedActivityToolInputV1Schema.safeParse({
        deviceId: "work-laptop",
        date: "2026-03-09",
        includeTitles: true,
      }).success,
    ).toBe(false);
    expect(
      mcpGetEditedTimelineToolInputV1Schema.safeParse({
        deviceId: "work-laptop",
        date: "2026-03-09",
        includeNotes: true,
      }).success,
    ).toBe(false);
    expect(
      mcpListRulesToolInputV1Schema.safeParse({
        includePatterns: true,
      }).success,
    ).toBe(false);
    expect(
      mcpGetReportSummaryToolInputV1Schema.safeParse({
        deviceId: "work-laptop",
        date: "2026-03-09",
        upstreamUrl: "http://127.0.0.1:5600/api/0/buckets/",
      }).success,
    ).toBe(false);

    // Date and start/end combined or missing
    expect(
      mcpGetObservedActivityToolInputV1Schema.safeParse({
        deviceId: "work-laptop",
        date: "2026-03-09",
        start: "2026-03-09T00:00:00.000Z",
        end: "2026-03-10T00:00:00.000Z",
      }).success,
    ).toBe(false);
    expect(
      mcpGetObservedActivityToolInputV1Schema.safeParse({
        deviceId: "work-laptop",
      }).success,
    ).toBe(false);

    // Range > 14 days (336 hours)
    expect(
      mcpGetObservedActivityToolInputV1Schema.safeParse({
        deviceId: "work-laptop",
        start: "2026-03-01T00:00:00.000Z",
        end: "2026-03-15T00:00:01.000Z",
      }).success,
    ).toBe(false);

    // Out-of-bounds limits
    expect(
      mcpGetObservedActivityToolInputV1Schema.safeParse({
        deviceId: "work-laptop",
        date: "2026-03-09",
        limit: MCP_MAX_SPAN_LIMIT + 1,
      }).success,
    ).toBe(false);
    expect(
      mcpGetReportSummaryToolInputV1Schema.safeParse({
        deviceId: "work-laptop",
        date: "2026-03-09",
        rowLimit: MCP_MAX_REPORT_ROW_LIMIT + 1,
      }).success,
    ).toBe(false);
  });

  it("rejects inconsistent redaction flags and broken resultBounds invariants", () => {
    const leakedTitle = readContractFixture("mcp-observed-activity.v1.json");
    const spans = leakedTitle["spans"] as Record<string, unknown>[];
    const sources = (spans[0] as Record<string, unknown>)["sources"] as Record<string, unknown>[];
    sources[0] = { ...sources[0], title: "Private Doc", titleRedacted: true };
    expect(() => parseMcpObservedActivityResponseV1(leakedTitle)).toThrow(/title must be null/);

    const leakedNote = readContractFixture("mcp-edited-timeline.v1.json");
    const edited = leakedNote["edited"] as Record<string, unknown>;
    const entries = edited["entries"] as Record<string, unknown>[];
    entries[0] = { ...entries[0], note: "Private note", noteRedacted: true };
    expect(() => parseMcpEditedTimelineResponseV1(leakedNote)).toThrow(/note must be null/);

    const leakedPattern = readContractFixture("mcp-rules.v1.json");
    const rules = leakedPattern["rules"] as Record<string, unknown>[];
    const conditions = (rules[0] as Record<string, unknown>)["conditions"] as Record<
      string,
      unknown
    >[];
    conditions[0] = { ...conditions[0], value: "secret-pattern", valueRedacted: true };
    expect(() => parseMcpRulesResponseV1(leakedPattern)).toThrow(/value must be null/);

    const brokenBounds = readContractFixture("mcp-report-summary.v1.json");
    const rb = brokenBounds["resultBounds"] as Record<string, unknown>;
    rb["intervals"] = {
      totalCount: 2,
      returnedCount: 1,
      offset: 0,
      limit: 1,
      truncated: false,
    };
    expect(() => parseMcpReportSummaryResponseV1(brokenBounds)).toThrow(/truncated/);
  });
});
