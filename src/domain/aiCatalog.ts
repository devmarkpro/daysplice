import type { CatalogOutput } from "../contracts/aiCatalog.ts";
import type { AiPacketV1 } from "../contracts/aiPolicy.ts";
import { textIssue, type GroundingIssue } from "./aiGrounding.ts";
import { sanitizeAiTitle } from "./aiPacket.ts";

/** Compares names the way storage rejects duplicates: trimmed and ignoring case, within one kind. */
export function catalogNameKey(name: string) {
  return name.normalize("NFC").trim().toLowerCase();
}

/**
 * Checks suggested names against the packet that was sent. A name for an unsent group, a field the
 * group isn't missing, a second name for the same group and field, or a name that copies a catalog
 * item the packet shared fails the whole response, so the provider gets one retry with a fixed hint.
 */
export function catalogIssue(output: CatalogOutput, packet: AiPacketV1): GroundingIssue | null {
  const shared = { project: new Set<string>(), category: new Set<string>() };
  for (const item of packet.catalog ?? []) shared[item.id.startsWith("p") ? "project" : "category"].add(catalogNameKey(item.name));
  const seen = new Set<string>();
  for (const { group: handle, field, name, rationale } of output.suggestions) {
    const group = packet.groups?.find((candidate) => candidate.handle === handle);
    const key = `${handle}:${field}`;
    if (!group?.unassigned.includes(field) || seen.has(key) || shared[field].has(catalogNameKey(name))) return "catalog";
    seen.add(key);
    // A name goes into a picker and a rule, so it follows the same cleaning as a shared title.
    if (sanitizeAiTitle(name) !== name) return "prose";
    const evidence = [group.label, ...(group.titles ?? [])];
    const issue = textIssue(name, evidence, new Set()) ?? textIssue(rationale, [...evidence, name], new Set());
    if (issue) return issue;
  }
  return null;
}
