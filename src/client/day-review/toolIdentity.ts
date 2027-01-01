import type { DayReviewIconName } from "./Icons.tsx";

interface ToolIdentity {
  readonly icon: DayReviewIconName;
  readonly tone: string;
}

const tools: readonly [RegExp, DayReviewIconName, string][] = [
  [/calendar|schedule/i, "day", "rose"],
  [/chat|slack|teams|telegram|messages/i, "chat", "iris"],
  [/code|studio|editor|cursor|idea/i, "code", "blue"],
  [/terminal|shell|iterm|ghostty/i, "terminal", "teal"],
  [/browser|firefox|chrome|safari|edge|arc/i, "web", "marigold"],
  [/call|video|meet|zoom/i, "call", "blue"],
  [/mail|outlook/i, "mail", "blue"],
  [/note|obsidian|notion|docs/i, "notebook", "leaf"],
  [/design|canvas|figma|sketch/i, "palette", "rose"],
];

// Fallback glyph and tone from app name or site host when icons are disabled, offline, or uncached.
export function toolIdentity(label: string, site = false): ToolIdentity {
  const match = site ? undefined : tools.find(([pattern]) => pattern.test(label));
  if (match) return { icon: match[1], tone: `var(--ds-tool-${match[2]})` };
  const tones = ["teal", "iris", "marigold", "blue", "rose", "leaf"];
  let hash = 0;
  for (const char of label) hash = (hash * 31 + char.charCodeAt(0)) % 65536;
  return { icon: site ? "web" : "layers", tone: `var(--ds-tool-${tones[hash % tones.length]})` };
}
