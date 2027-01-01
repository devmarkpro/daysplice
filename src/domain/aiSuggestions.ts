import type { AssignmentOutput, AssignmentProposal } from "../contracts/aiAssignments.ts";
import type { AiPacketV1 } from "../contracts/aiPolicy.ts";
import { groundedText } from "./aiGrounding.ts";
import { validateAssignmentRuleset, type AssignmentRuleDraftInput } from "./assignmentRules.ts";
import type { EditedTimelineSpan } from "./editedTimeline.ts";
import { BATCH_ASSIGN_MAX_RANGES, BATCH_ASSIGN_MAX_TOTAL_ANCHORS, planRangeSelection, buildBatchAssignPlan, type PlannedBatchOverrideRange } from "./selectionPlanner.ts";
import type { Category, Project } from "./organization.ts";

type Proposal = AssignmentOutput["proposals"][number];

export function validClassification(output: AssignmentOutput, packet: AiPacketV1) {
  const seen = new Set<string>();
  let rules = 0;
  return output.proposals.every(({ handle, field, choice, match, pattern, rationale }) => {
    const session = packet.sessions.find((s) => s.handle === handle);
    const catalog = packet.catalog?.find((c) => c.id === choice && c.id.startsWith(field === "project" ? "p" : "c"));
    if (!session?.unassigned?.includes(field) || !catalog) return false;
    const key = JSON.stringify([match, match === "session" ? handle : pattern, field]);
    if (seen.has(key)) return false;
    seen.add(key);
    if (!groundedText(rationale, [catalog.name, ...session.tools.map((t) => t.name), ...(session.sanitizedTitles ?? [])], new Set())) return false;
    if (match === "session") return pattern === "";
    if (++rules > 3 || !pattern.trim()) return false;
    if (match === "title") return session.sanitizedTitles?.includes(pattern) === true;
    if (match === "url") return session.minimizedUrls?.includes(pattern) === true;
    return session.tools.some((t) => t.kind === match && t.name === pattern);
  });
}

export function suggestedRule(proposal: Proposal, value: string, id: string, name: string, existing: readonly AssignmentRuleDraftInput[],
  projects: readonly Project[], categories: readonly Category[]) {
  const { field, match, pattern } = proposal;
  if (match === "session") return null;
  const rule: AssignmentRuleDraftInput = { id, name: `Assign ${name}`.slice(0, 120), enabled: true,
    priority: Math.max(-1, ...existing.map((r) => r.priority)) + 1, matchMode: "all",
    projectId: field === "project" ? value : null, categoryId: field === "category" ? value : null,
    conditions: [{ field: match, operator: match === "site" ? "domain-matches" : "equals", value: pattern }],
  };
  return validateAssignmentRuleset([...existing, rule], { projects, categories }).valid ? rule : null;
}

type Scope = Pick<AssignmentProposal, "start" | "end" | "field">;
export function unassignedCaptures(spans: readonly EditedTimelineSpan[], scope: Scope) {
  const start = Date.parse(scope.start);
  const end = Date.parse(scope.end);
  return spans.filter((s) => s.kind === "active" && Date.parse(s.start) >= start && Date.parse(s.end) <= end &&
    !s.privateBrowsing && (scope.field === "project" ? !s.projectId && s.projectSource !== "manual"
      : !s.categoryId && s.categorySource !== "manual"));
}

export function planAssignments(rows: readonly AssignmentProposal[], spans: readonly EditedTimelineSpan[]) {
  const ranges = new Map<string, PlannedBatchOverrideRange>();
  for (const row of rows) {
    const selection = planRangeSelection({ spans: unassignedCaptures(spans, row) });
    const intent = { mode: "only-unassigned" as const, value: row.value };
    const next = buildBatchAssignPlan({ plan: selection,
      project: row.field === "project" ? intent : { mode: "keep" },
      category: row.field === "category" ? intent : { mode: "keep" } });
    for (const range of next.ranges) {
      const key = `${range.start}/${range.end}`;
      const prior = ranges.get(key);
      if ((prior?.project && range.project) || (prior?.category && range.category)) throw new RangeError("Choose one suggestion per field and session.");
      ranges.set(key, { ...prior, ...range });
    }
  }
  if (ranges.size > BATCH_ASSIGN_MAX_RANGES) throw new RangeError("Too many intervals. Choose fewer suggestions.");
  const limit = Math.floor(BATCH_ASSIGN_MAX_TOTAL_ANCHORS / Math.max(1, ranges.size));
  return [...ranges.values()].map((row) => row.sourceAnchors.length <= limit ? row : {
    ...row, sourceAnchors: [...row.sourceAnchors.slice(0, limit - 1), ...row.sourceAnchors.slice(-1)],
  });
}
