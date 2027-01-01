import type { AiRunErrorCodeV1 } from "../../../contracts/index.ts";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function extractVersionString(stdout: string, stderr: string): string | null {
  const combined = `${stdout}\n${stderr}`;
  const semverMatch = /\bv?(\d+\.\d+(?:\.\d+)?(?:[-+][a-zA-Z0-9.-]+)?)\b/.exec(combined);
  if (semverMatch?.[1] !== undefined) {
    return semverMatch[1].slice(0, 80);
  }
  return null;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function checkMissingHelpFlags(
  helpText: string,
  requiredFlags: readonly string[],
): readonly string[] {
  const missing: string[] = [];
  for (const flag of requiredFlags) {
    const pattern = new RegExp(`(?:^|[\\s,|\\[(])${escapeRegExp(flag)}(?:$|[\\s,|\\])=:<])`, "m");
    if (!pattern.test(helpText)) {
      missing.push(flag);
    }
  }
  return missing;
}

export function extractStructuredJson(
  rawText: string,
): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  const trimmed = rawText.trim();
  if (trimmed.length === 0) {
    return { ok: false };
  }

  try {
    return { ok: true, value: JSON.parse(trimmed) };
  } catch {
    // Allow a single strictly fenced ```json ... ``` response with no surrounding text
  }

  if (trimmed.startsWith("```") && trimmed.endsWith("```")) {
    const firstNewline = trimmed.indexOf("\n");
    if (firstNewline > 0) {
      const openingFence = trimmed.slice(0, firstNewline).trim().toLowerCase();
      if (openingFence === "```" || openingFence === "```json") {
        const innerWithClosing = trimmed.slice(firstNewline + 1, -3);
        if (innerWithClosing.endsWith("\n")) {
          try {
            return { ok: true, value: JSON.parse(innerWithClosing.trim()) };
          } catch {
            return { ok: false };
          }
        }
      }
    }
  }

  return { ok: false };
}

export function classifyErrorText(text: string): AiRunErrorCodeV1 {
  const normalized = text.toLowerCase();

  if (
    /unknown option|unrecognized option|unexpected argument|unknown flag|flag provided but not defined|not a recognized flag|invalid option|unrecognized subcommand/.test(
      normalized,
    )
  ) {
    return "unsupported-version";
  }

  if (
    /rate[\s_-]?limit|http\s*429|\b429\b|too many requests|quota exceeded|resource_exhausted|overloaded_error|capacity limit/.test(
      normalized,
    )
  ) {
    return "rate-limited";
  }

  if (
    /not logged in|login required|not authenticated|unauthenticated|unauthorized|\b401\b|invalid api key|missing api key|api key.*(required|missing|invalid)|credential.*(expired|missing|invalid)|authentication.*failed|please.*(log\s*in|sign\s*in)|run .*login/.test(
      normalized,
    )
  ) {
    return "not-authenticated";
  }

  return "provider-error";
}
