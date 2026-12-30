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

export interface TimedSpanLike {
  readonly start: string;
  readonly end: string;
  readonly durationMs: number;
  readonly kind: string;
  readonly projectSource?: string | undefined;
  readonly categorySource?: string | undefined;
  readonly assignmentExplanation?:
    | {
        readonly project: { readonly source: string };
        readonly category: { readonly source: string };
      }
    | undefined;
  readonly fieldOverrideIds?: readonly string[] | undefined;
}

export function validateOrderedRangeSpans(
  spans: readonly TimedSpanLike[],
  rangeStartMs: number,
  rangeEndMs: number,
  spansPath: readonly (string | number)[],
  ctx: z.RefinementCtx,
): void {
  let previousEndMs = rangeStartMs;

  for (const [index, span] of spans.entries()) {
    const startMs = Date.parse(span.start);
    const endMs = Date.parse(span.end);

    if (startMs < rangeStartMs || endMs > rangeEndMs) {
      ctx.addIssue({
        code: "custom",
        message: "Timeline span must lie within [range.start, range.end).",
        path: [...spansPath, index],
      });
    } else if (startMs < previousEndMs) {
      ctx.addIssue({
        code: "custom",
        message: "Timeline spans must be sorted chronologically without overlapping.",
        path: [...spansPath, index, "start"],
      });
    }

    previousEndMs = Math.max(previousEndMs, endMs);
  }
}

export function validateObservedSpansAndTotals(
  spans: readonly TimedSpanLike[],
  rangeStartMs: number,
  rangeEndMs: number,
  expectedTotals: { readonly activeMs: number; readonly idleMs: number; readonly unknownMs: number },
  pathPrefix: readonly string[],
  ctx: z.RefinementCtx,
): void {
  validateOrderedRangeSpans(spans, rangeStartMs, rangeEndMs, [...pathPrefix, "spans"], ctx);

  let activeMs = 0;
  let idleMs = 0;
  let unknownMs = 0;

  for (const [index, span] of spans.entries()) {
    if (span.kind === "active") {
      if (
        span.projectSource === "manual" ||
        span.categorySource === "manual" ||
        span.assignmentExplanation?.project.source === "manual" ||
        span.assignmentExplanation?.category.source === "manual" ||
        (span.fieldOverrideIds !== undefined && span.fieldOverrideIds.length > 0)
      ) {
        ctx.addIssue({
          code: "custom",
          message:
            "Observed spans must use automatic classification only and never manual overrides.",
          path: [...pathPrefix, "spans", index],
        });
      }
      activeMs += span.durationMs;
    } else if (span.kind === "idle") {
      idleMs += span.durationMs;
    } else {
      unknownMs += span.durationMs;
    }
  }

  if (
    expectedTotals.activeMs !== activeMs ||
    expectedTotals.idleMs !== idleMs ||
    expectedTotals.unknownMs !== unknownMs
  ) {
    ctx.addIssue({
      code: "custom",
      message: "totals must equal the exact millisecond sums of spans by kind.",
      path: [...pathPrefix, "totals"],
    });
  }
}

export function validateObservedStateInvariants(
  params: {
    readonly state: "ok" | "empty" | "missing-watcher";
    readonly device: { readonly watchers: { readonly window: "present" | "missing" } };
    readonly spans: readonly TimedSpanLike[];
    readonly incompleteRanges: readonly unknown[];
    readonly spansPath: readonly string[];
  },
  ctx: z.RefinementCtx,
): void {
  if (params.state === "empty") {
    if (params.device.watchers.window !== "present") {
      ctx.addIssue({
        code: "custom",
        message: 'state "empty" requires an available window watcher.',
        path: ["state"],
      });
    }
    if (params.spans.length > 0 || params.incompleteRanges.length > 0) {
      ctx.addIssue({
        code: "custom",
        message: 'state "empty" cannot include spans or incompleteRanges.',
        path: ["state"],
      });
    }
    return;
  }

  if (params.state === "missing-watcher") {
    if (params.device.watchers.window !== "missing") {
      ctx.addIssue({
        code: "custom",
        message: 'state "missing-watcher" requires watchers.window to be "missing".',
        path: ["state"],
      });
    }
    if (params.spans.some((span) => span.kind === "active")) {
      ctx.addIssue({
        code: "custom",
        message: 'state "missing-watcher" cannot include active spans.',
        path: [...params.spansPath],
      });
    }
  }
}
