## Context

The summary already separates filtered active intervals from idle and unknown coverage.
It does not locate hidden spans or filtered-out activity on the clock.

## Goals / Non-Goals

Show sequence, variation and change, with a route back to individual intervals.
Long-range navigation belongs to #64 and its dependent issues.

## Decisions

- Position intervals by elapsed time within each local day, labeling days that are not 24 hours long.
- Leave blank space unclassified when filters or hidden spans can explain it.
- Use medians and interpolated quartiles instead of smoothing a small sample.
- Read the previous period only when requested and reject a different revision rather than comparing inconsistent snapshots.

## Risks / Trade-offs

- A 14-day period containing a fall-back hour may exceed the service limit. Explain the limit and offer a shorter selection.
- Missing history is not a baseline of zero. Suppress comparisons when the previous range has no recorded activity or coverage.
