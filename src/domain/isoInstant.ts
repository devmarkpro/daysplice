import { parseIsoDateParts } from "./timeZone.ts";

const ISO_INSTANT_PATTERN =
  /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|([+-])(\d{2}):(\d{2}))$/;

export function compareLexicographically(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

/**
 * Parses an ISO-8601 instant with an explicit UTC (`Z`) or `±HH:MM` offset designator.
 * Rejects timezone-less naive strings so calculations never depend on the host timezone.
 */
export function parseIsoInstantMs(isoTimestamp: string): number {
  const match = ISO_INSTANT_PATTERN.exec(isoTimestamp);
  if (match === null) {
    throw new RangeError(
      `Invalid ISO-8601 instant "${isoTimestamp}": an explicit UTC (Z) or offset designator is required.`,
    );
  }

  const datePart = match[1];
  if (datePart === undefined) {
    throw new RangeError(`Invalid ISO-8601 instant "${isoTimestamp}".`);
  }
  parseIsoDateParts(datePart);

  const hour = Number(match[2]);
  const minute = Number(match[3]);
  const second = Number(match[4]);
  if (hour > 23 || minute > 59 || second > 59) {
    throw new RangeError(`Invalid time component in ISO-8601 instant "${isoTimestamp}".`);
  }

  if (match[5] !== undefined) {
    const offsetHour = Number(match[6]);
    const offsetMinute = Number(match[7]);
    if (offsetHour > 23 || offsetMinute > 59) {
      throw new RangeError(`Invalid timezone offset in ISO-8601 instant "${isoTimestamp}".`);
    }
  }

  const ms = Date.parse(isoTimestamp);
  if (!Number.isFinite(ms)) {
    throw new RangeError(`Invalid ISO-8601 instant "${isoTimestamp}".`);
  }
  return ms;
}
