import type { GroundingIssue } from "../../domain/aiGrounding.ts";

export type OutputIssue = GroundingIssue | "json" | "schema";

// Neither a retry nor an error response may repeat model output, including Zod messages and paths.
export const outputIssues: Record<OutputIssue, { message: string; repair: string }> = {
  json: {
    message: "The provider did not return readable JSON.",
    repair: "Return a single complete JSON object without fences, comments or surrounding text.",
  },
  schema: {
    message: "The provider returned JSON with missing, extra or invalid fields.",
    repair: "Include every required field with its exact type. Use only the specified keys and allowed values.",
  },
  bounds: {
    message: "The response did not meet the length or item count limits.",
    repair: "Check the minimum and maximum lengths and item counts. Keep text concise and omit optional items.",
  },
  citation: {
    message: "The response cited missing, ineligible or repeated activity.",
    repair: "Copy eligible handles exactly from the packet. Do not duplicate citations in a list or title a session twice.",
  },
  fact: {
    message: "Daysplice could not verify a fact against the cited activity.",
    repair: "Check each fact ID against its own citation. Use the exact braced ID for that metric. Omit unsupported claims.",
  },
  measurement: {
    message: "The response included a number or measurement Daysplice could not verify.",
    repair: "Remove literal measurements, digits, number words and units from prose. Keep only required fact tokens in braces.",
  },
  prose: {
    message: "The response contained a link, domain name or unsupported formatting in plain text.",
    repair: "Remove domain names, links, markup and line breaks from prose. Describe the activity without quoting raw names.",
  },
  blocker: {
    message: "The response cited a blocker without a matching plain-text note.",
    repair: "Return an empty blockerSources array.",
  },
  distraction: {
    message: "The response described a distraction without a verified count.",
    repair: "Return an empty distractions array.",
  },
  assignment: {
    message: "The response repeated an assignment or suggested an unavailable choice.",
    repair: "Only assign fields listed in unassigned, once per session and field. Copy a matching ID from catalog or skip it.",
  },
  catalog: {
    message: "The response named a group that wasn't sent, repeated a name or reused an existing name.",
    repair: "Name only fields listed in a group's unassigned, once per group and field. Copy group handles exactly and never reuse a catalog name.",
  },
  rule: {
    message: "The suggested rules exceeded the limit or used an unsupported pattern.",
    repair: 'Suggest only one-off assignments with "match":"session" and "pattern":"". Omit recurring rules.',
  },
};
