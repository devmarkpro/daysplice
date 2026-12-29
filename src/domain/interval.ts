/**
 * Half-open interval [startMs, endMs) in epoch milliseconds.
 * Kept free of Node, DOM, Fastify, and database dependencies so interval logic
 * can be reused or verified across runtimes.
 */
export interface HalfOpenInterval {
  readonly startMs: number;
  readonly endMs: number;
}

export function isValidHalfOpenInterval(interval: HalfOpenInterval): boolean {
  return (
    Number.isFinite(interval.startMs) &&
    Number.isFinite(interval.endMs) &&
    interval.endMs > interval.startMs
  );
}

export function assertValidHalfOpenInterval(interval: HalfOpenInterval): HalfOpenInterval {
  if (!isValidHalfOpenInterval(interval)) {
    throw new RangeError(
      `Invalid half-open interval [${String(interval.startMs)}, ${String(interval.endMs)}): endMs must be greater than startMs.`,
    );
  }
  return interval;
}

export function getIntervalDurationMs(interval: HalfOpenInterval): number {
  assertValidHalfOpenInterval(interval);
  return interval.endMs - interval.startMs;
}
