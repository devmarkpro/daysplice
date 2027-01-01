import type { AiDisclosurePolicyV1, AiPacketFactV1, AiPacketV1 } from "../contracts/aiPolicy.ts";
import type { Narrative, NarrativeArtifact } from "../contracts/aiNarrative.ts";
import type { RollupSummaryResponseV1 as Rollup } from "../contracts/rollups.ts";
import { disclosureFor, sanitizeAiTitle } from "./aiPacket.ts";
import { textIssue, renderAiText, type GroundingIssue } from "./aiGrounding.ts";
import type { FocusAnalysisModel } from "./focusMetrics.ts";
import { comparePeriods } from "./reportInsights.ts";
import { addCalendarDays } from "./timeZone.ts";

export function comparisonDates(first: string, days: number) {
  return { startDate: addCalendarDays(first, -days), endDate: addCalendarDays(first, -1) };
}

export function narrativePacket(report: Rollup, previous: Rollup, policy: AiDisclosurePolicyV1, focus: FocusAnalysisModel | null,
  byteLength: (s: string) => number, hidden: readonly string[]) {
  const fields = disclosureFor(policy, "range-review");
  const { startDate, endDate, dayCount } = report.range;
  const facts: AiPacketFactV1[] = [];
  const evidence: NonNullable<AiPacketV1["evidence"]> = [];
  const citations: NarrativeArtifact["citations"] = [];
  const packet: AiPacketV1 = { schemaVersion: 1, feature: "range-review", deviceLabel: "Device A", basis: report.basis,
    reportingTimeZone: report.reportingTimeZone, range: { localDates: startDate === endDate ? [startDate] : [startDate, endDate] }, facts, sessions: [], evidence };
  const missing = (r: Rollup) => r.byDay.some((d) => d.coverageState !== "complete" || d.incomplete || d.webIncomplete || d.unknownMs > 0);
  const missingCoverage = missing(report);
  const comparable = !missingCoverage && !missing(previous);
  const duration = (label: string, durationMs: number) => ({ kind: "duration" as const, label, durationMs });
  const delta = (value: number) => ({ ...duration("Change from preceding period", Math.abs(value)),
    direction: value > 0 ? "up" as const : value < 0 ? "down" as const : "same" as const });
  let skipped = 0;
  function add(citation: NarrativeArtifact["citations"][number], values: Omit<AiPacketFactV1, "id">[]) {
    const first = facts.length;
    const metricIds = values.map((value) => {
      const id = `f${facts.length + 1}`;
      facts.push({ id, ...value });
      return id;
    });
    const { handle, label } = citation;
    evidence.push({ handle, label, metricIds });
    if (byteLength(JSON.stringify(packet)) > policy.maxPacketBytes) {
      facts.length = first;
      evidence.pop();
      skipped++;
    } else citations.push(citation);
  }
  const temporal = (handle: string, label: string, date: string, target: "day" | "week") => ({ handle, label, date, target, categoryId: null });
  const activeMs = report.totals.filteredActiveMs;
  const totals: Omit<AiPacketFactV1, "id">[] = [duration("Active", activeMs), duration("Unknown", report.totals.unknownMs),
    { kind: "count", label: "Days", count: dayCount }];
  if (comparable) totals.push(delta(activeMs - previous.totals.filteredActiveMs));
  if (focus && !missingCoverage && focus.overallFocusScore !== null) {
    totals.push({ kind: "percent", label: "Focus score", percent: focus.overallFocusScore },
      { kind: "count", label: "Distractions", count: focus.totalDistractions });
  }
  add(temporal("period", missingCoverage ? "Period with unknown coverage" : "Period", startDate, dayCount === 1 ? "day" : "week"), totals);
  const denied = [...hidden, ...policy.exclusions.map((r) => r.pattern)].map((v) => v.normalize("NFKC").toLowerCase()).filter(Boolean);
  const changes = comparePeriods(report, previous, "category");
  if (fields.categories) for (const row of report.byCategory.slice(0, 6)) {
    if (!row.categoryId || !row.durationMs || sanitizeAiTitle(row.name) !== row.name || !/^[\p{L}\p{N} &'_-]+$/u.test(row.name) ||
        [row.categoryId, row.name].some((v) => denied.some((s) => v.normalize("NFKC").toLowerCase().includes(s)))) continue;
    const change = changes.find((item) => item.id === row.filterValue);
    add({ handle: `cat${citations.length}`, label: row.name, date: startDate, target: "category", categoryId: row.categoryId },
      [duration("Category active", row.durationMs), { kind: "percent", label: "Share", percent: row.percent },
        ...(comparable && change ? [delta(change.delta)] : [])]);
  }
  if (dayCount > 14) {
    for (const week of [...report.byWeek].sort((a, b) => b.filteredActiveMs - a.filteredActiveMs)) {
      if (!week.filteredActiveMs) continue;
      add(temporal(`w:${week.weekKey}`, week.weekKey, week.clippedStartDate, "week"),
        [duration("Week active", week.filteredActiveMs), duration("Unknown", week.unknownMs)]);
    }
  } else {
    for (const day of report.byDay) {
      const known = !day.incomplete && !day.webIncomplete && day.coverageState === "complete" && !day.unknownMs;
      add(temporal(`d:${day.localDate}`, known ? day.localDate : `${day.localDate} (unknown coverage)`, day.localDate, "day"),
        [duration("Day active", day.filteredActiveMs), duration("Unknown", day.unknownMs)]);
    }
  }
  return { packet, citations, missingCoverage, skipped };
}

export function validateNarrative(output: Narrative, packet: AiPacketV1) {
  return narrativeIssue(output, packet) === null;
}

export function narrativeIssue(output: Narrative, packet: AiPacketV1): GroundingIssue | null {
  if (output.suggestions.length > 3) return "bounds";
  for (const line of [...output.highlights, ...output.suggestions]) {
    const point = packet.evidence?.find((item) => item.handle === line.citation);
    if (!point) return "citation";
    if (!point.metricIds.some((id) => line.text.includes(`{${id}}`))) return "fact";
    const cites = (label: string) => packet.facts.some((f) => f.label === label && line.text.includes(`{${f.id}}`));
    if (/\bfocus\b/i.test(line.text) && !cites("Focus score")) return "fact";
    if (/\bdistractions?\b/i.test(line.text) && !cites("Distractions")) return "fact";
    if (/\b(prior|preceding|previous|more than|less than|rose|fell|change[ds]?|increase[ds]?|decrease[ds]?|declined|grew|compared|up from|down from)\b/i.test(line.text) &&
        !packet.facts.some((f) => f.direction && line.text.includes(`{${f.id}}`))) return "fact";
    const issue = textIssue(line.text, [], new Set(point.metricIds));
    if (issue) return issue;
  }
  return null;
}

export function narrativeLines(artifact: NarrativeArtifact) {
  const render = (items: Narrative["highlights"]) => items.map(({ text, citation }) => {
    const target = artifact.citations.find((c) => c.handle === citation);
    if (!target) throw new RangeError("Invalid narrative citation.");
    return { text: renderAiText(text, artifact.facts), target };
  });
  return [{ heading: "Highlights", rows: render(artifact.output.highlights) },
    { heading: "Suggestions", rows: render(artifact.output.suggestions) }].filter((s) => s.rows.length);
}
export const missingCoverageNote = "Some coverage is unknown. Focus and prior-period comparisons may be unavailable.";
export function narrativeMarkdown(artifact: NarrativeArtifact) {
  return [`# ${artifact.title}`, ...(artifact.missingCoverage ? [missingCoverageNote] : []),
    ...narrativeLines(artifact).map(({ heading, rows }) => `## ${heading}\n${rows.map(({ text, target }) => `- ${text} (${target.label})`).join("\n")}`)].join("\n\n");
}
