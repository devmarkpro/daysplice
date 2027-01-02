import type { AiBriefV1 } from "../contracts/aiBrief.ts";
import type { AiPacketFactV1, AiPacketV1 } from "../contracts/aiPolicy.ts";
import { formatExactDurationMs } from "./format.ts";

export function renderAiFact(fact: AiPacketFactV1): string {
  if (fact.direction) {
    const { direction, ...value } = fact;
    return `${direction === "up" ? "+" : direction === "down" ? "−" : ""}${renderAiFact(value)}`;
  }
  if (fact.kind === "duration" && fact.durationMs !== undefined) {
    const remainder = fact.durationMs % 1000;
    const whole = fact.durationMs - remainder;
    if (!remainder) return formatExactDurationMs(whole);
    return `${whole ? `${formatExactDurationMs(whole)} ` : ""}${remainder}ms`;
  }
  if (fact.kind === "count" && fact.count !== undefined) return String(fact.count);
  if (fact.kind === "percent" && fact.percent !== undefined) return `${fact.percent}%`;
  if (fact.kind === "clock-time" && fact.localTime) return fact.localTime;
  throw new RangeError("Missing fact value.");
}

const factToken = /\{(f[1-9]\d*)\}/g;
export function renderAiText(text: string, facts: readonly AiPacketFactV1[]) {
  return text.replace(factToken, (_, id: string) => {
    const fact = facts.find((value) => value.id === id);
    if (!fact) throw new RangeError("Unknown fact token.");
    return renderAiFact(fact);
  });
}

function isPlain(text: string) {
  return !/[<>[\]{}\r\n`*]|(?:https?:|www\.|mailto:|javascript:)|[\w-]+\.[a-z]{2,}\b/iu.test(text)
    && !/^(?:#|>|[-+])\s/u.test(text);
}

// A provider can spell out a measurement even if it never emits a digit.
// Keep numerical prose out of the free-text portion of the answer.
const numberWords = new Set((
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen " +
  "twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million billion dozen half quarter double twice triple couple " +
  "een twee drie vier vijf zes zeven acht negen tien elf twaalf honderd duizend procent " +
  "eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf hundert tausend prozent " +
  "deux trois quatre cinq six sept huit neuf dix onze douze cent mille " +
  "uno dos tres cuatro cinco seis siete ocho nueve diez once doce cien ciento mil"
).split(" "));

function hasLiteralMeasurement(text: string) {
  const normalized = text.normalize("NFKC").toLowerCase();
  // Duration and percentage tokens already carry their units. A unit supplied by
  // the model would turn even a valid count into an unsupported measurement.
  return /\p{N}|[%‰]|\b(?:hours?|hrs?|minutes?|mins?|seconds?|secs?|milliseconds?|percent(?:age)?|per cent|uur|uren|minuten|stunden?|heures?|horas?|minutos?)\b/u.test(normalized) ||
    /\b(?:an?|several|multiple|a few)\s+(?:days?|times?|tasks?)\b/u.test(normalized) ||
    normalized.split(/[^\p{L}]+/u).some((word) => numberWords.has(word));
}

export type GroundingIssue = "fact" | "prose" | "measurement" | "citation" | "distraction" | "blocker" | "assignment" | "rule" | "bounds" | "catalog";

function nameInWord(word: string) {
  let start = 0;
  let end = word.length;
  while (start < end && "('’\"“‘".includes(word.charAt(start))) start++;
  while (end > start && ".,;:!?)'’\"”".includes(word.charAt(end - 1))) end--;
  return word.slice(start, end).toLowerCase().replace(/['’]s$/u, "");
}

// A disclosed name like iTerm2 or studio.example is not a measurement or a URL.
// Match the whole name so a URL, path or unrelated subdomain cannot borrow its evidence.
function maskCitedNames(text: string, disclosed: string[]) {
  const names = new Set(disclosed.filter((name) => /^(?:[a-z]{2,}\d+|(?:[a-z0-9-]+\.)+[a-z]{2,})$/i.test(name))
    .map((name) => name.toLowerCase()));
  if (!names.size) return text;
  return text.replace(/\S+/gu, (word) => names.has(nameInWord(word)) ? " " : word);
}

export function validTitleEdit(edited: string, original: string) {
  // Match the validated names before allowing user-entered digits, so studio2 and studio3 stay distinct.
  const names = original.split(/\s+/u).map(nameInWord);
  const prose = maskCitedNames(edited, names);
  return groundedText(prose.replace(/\p{N}/gu, "n"), [], new Set());
}

export function textIssue(text: string, disclosed: string[], allowedFacts: Set<string>): GroundingIssue | null {
  let valid = true;
  const prose = maskCitedNames(text, disclosed).replace(factToken, (_, id: string) => {
    if (!allowedFacts.has(id)) valid = false;
    return " ";
  });
  if (!valid) return "fact";
  if (!isPlain(prose)) return "prose";
  // Only a complete identifier in the cited evidence can carry literal digits.
  // A timestamp, a fact value or the number in an opaque handle is not evidence for prose.
  const identifiers = /(?:\b(?:PR|issue|ticket|build)\s+#?|\b[\p{L}]{2,}-|#)\d+\b/giu;
  const evidence = new Set(disclosed.flatMap((s) => s.match(identifiers) ?? []));
  const rest = prose.replace(identifiers, (id) => evidence.has(id) ? " " : id);
  return hasLiteralMeasurement(rest) ? "measurement" : null;
}

export function groundedText(text: string, disclosed: string[], allowedFacts: Set<string>) {
  return textIssue(text, disclosed, allowedFacts) === null;
}

export function validateBrief(brief: AiBriefV1, packet: AiPacketV1) {
  return checkBrief(brief, packet).blockers;
}

export function checkBrief(brief: AiBriefV1, packet: AiPacketV1) {
  const reject = (issue: GroundingIssue) => ({ issue, blockers: null });
  const sessions = new Map(packet.sessions.map((s) => [s.handle, s]));
  const localFacts = new Set(packet.sessions.flatMap((s) => [s.durationFactId, s.startFactId, s.endFactId,
    ...s.tools.map((t) => t.durationFactId)]));
  const common = packet.facts.filter((f) => !localFacts.has(f.id) && !/^[sbm]\d+ /.test(f.label)).map((f) => f.id);
  for (const bullet of [...brief.highlights, ...brief.distractions, ...brief.nextFocus]) {
    if (new Set(bullet.citations).size !== bullet.citations.length) return reject("citation");
    const disclosed: string[] = [];
    const allowed = new Set(common);
    for (const id of bullet.citations) {
      const session = sessions.get(id);
      if (!session) return reject("citation");
      disclosed.push(session.label ?? "", session.project ?? "", session.category ?? "",
        ...(session.sanitizedTitles ?? []), ...session.tools.map((t) => t.name));
      for (const ref of [session.durationFactId, session.startFactId, session.endFactId,
        ...session.tools.map((t) => t.durationFactId)]) if (ref) allowed.add(ref);
      if (brief.distractions.includes(bullet)) {
        for (const fact of packet.facts) if (fact.label === `${id} distractions`) allowed.add(fact.id);
      }
    }
    const issue = textIssue(bullet.text, disclosed, allowed);
    if (issue) return reject(issue);
  }
  for (const bullet of brief.distractions) {
    if (!packet.facts.some((fact) => fact.kind === "count" && (fact.count ?? 0) > 0 &&
      bullet.citations.some((id) => fact.label === `${id} distractions`) && bullet.text.includes(`{${fact.id}}`))) return reject("distraction");
  }
  const blockers: string[] = [];
  for (const id of new Set(brief.blockerSources)) {
    const note = sessions.get(id)?.note;
    if (!note || !/^block(?:ed by|er|ers)\s*:\s*\S/i.test(note) || !isPlain(note) || /\p{N}/u.test(note)) return reject("blocker");
    blockers.push(note);
  }
  return { issue: null, blockers };
}

export function standupText(draft: Readonly<Record<string, string>>, markdown: boolean) {
  return Object.entries(draft).map(([label, body]) => `${markdown ? "## " : ""}${label}\n${body}`).join("\n\n");
}
