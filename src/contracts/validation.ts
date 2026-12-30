import type { z } from "zod";

export function validateHalfOpenPair(
  start: string,
  end: string,
  ctx: z.RefinementCtx,
  expectedDurationMs?: number,
): void {
  const startMs = Date.parse(start);
  const endMs = Date.parse(end);

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    ctx.addIssue({
      code: "custom",
      message: `Invalid half-open interval [${start}, ${end}): end must be strictly after start.`,
      path: ["end"],
    });
    return;
  }

  if (expectedDurationMs !== undefined && endMs - startMs !== expectedDurationMs) {
    ctx.addIssue({
      code: "custom",
      message: `durationMs (${String(expectedDurationMs)}) must equal end - start (${String(endMs - startMs)}).`,
      path: ["durationMs"],
    });
  }
}
