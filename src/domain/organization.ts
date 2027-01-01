import { assertValidHalfOpenInterval } from "./interval.ts";
import { compareLexicographically, parseIsoInstantMs } from "./isoInstant.ts";
import type { EditedTimelineSpan, SourceAnchor } from "./editedTimeline.ts";

export const ORGANIZATION_COLORS = [
  "teal",
  "violet",
  "sky",
  "rose",
  "gold",
  "mint",
  "indigo",
  "amber",
  "slate",
] as const;

export type OrganizationColor = (typeof ORGANIZATION_COLORS)[number];

function countColorUse(usedColors: readonly OrganizationColor[]): ReadonlyMap<OrganizationColor, number> {
  const counts = new Map<OrganizationColor, number>();
  for (const color of usedColors) {
    counts.set(color, (counts.get(color) ?? 0) + 1);
  }
  return counts;
}

/**
 * Suggest once at creation. Renames and changes to the palette must not recolor saved work.
 * Starts from the name's hash so a name keeps its suggestion, then skips to the least used color,
 * because two items of the same kind with one color can't be told apart in charts and filters.
 */
export function suggestOrganizationColor(
  name: string,
  usedColors: readonly OrganizationColor[] = [],
): OrganizationColor {
  const key = name.trim().normalize("NFC").toLowerCase();
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (Math.imul(hash, 31) + key.charCodeAt(i)) >>> 0;
  }
  const counts = countColorUse(usedColors);
  const fewestUses = Math.min(...ORGANIZATION_COLORS.map((color) => counts.get(color) ?? 0));
  for (let offset = 0; offset < ORGANIZATION_COLORS.length; offset++) {
    const color = ORGANIZATION_COLORS[(hash + offset) % ORGANIZATION_COLORS.length];
    if (color !== undefined && (counts.get(color) ?? 0) === fewestUses) {
      return color;
    }
  }
  return ORGANIZATION_COLORS[0];
}

interface ColoredCatalogItem {
  readonly id: string;
  readonly name: string;
  readonly color: OrganizationColor;
  readonly archivedAt: string | null;
}

export interface SharedOrganizationColor {
  /** Names of the other active items of the same kind with this color, in catalog order. */
  readonly sharedWith: readonly string[];
  /** An unused color to switch to, or `null` when every color is taken. */
  readonly replacement: OrganizationColor | null;
}

/** Finds active items whose color another active item of the same kind also uses. */
export function findSharedOrganizationColors(
  items: readonly ColoredCatalogItem[],
): ReadonlyMap<string, SharedOrganizationColor> {
  const active = items.filter((item) => item.archivedAt === null);
  const counts = countColorUse(active.map((item) => item.color));
  const shared = new Map<string, SharedOrganizationColor>();
  for (const item of active) {
    if ((counts.get(item.color) ?? 0) < 2) {
      continue;
    }
    const others = active.filter((other) => other.id !== item.id);
    const replacement = suggestOrganizationColor(item.name, others.map((other) => other.color));
    shared.set(item.id, {
      sharedWith: others.filter((other) => other.color === item.color).map((other) => other.name),
      replacement: counts.has(replacement) ? null : replacement,
    });
  }
  return shared;
}

export const ORGANIZATION_COLOR_LABELS: Readonly<Record<OrganizationColor, string>> = {
  teal: "Teal",
  violet: "Violet",
  sky: "Sky",
  rose: "Rose",
  gold: "Gold",
  mint: "Mint",
  indigo: "Indigo",
  amber: "Amber",
  slate: "Slate",
};

export type CategoryScope = "global";

export type FieldAssignmentSource = "manual" | "rule" | "unassigned";

export interface Project {
  readonly id: string;
  readonly name: string;
  readonly color: OrganizationColor;
  readonly archivedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface Category {
  readonly id: string;
  readonly name: string;
  readonly color: OrganizationColor;
  readonly scope: CategoryScope;
  readonly projectId: string | null;
  readonly archivedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SpanFieldOverride {
  readonly id: string;
  readonly deviceId: string;
  readonly start: string;
  readonly end: string;
  readonly projectOverridden: boolean;
  readonly projectId: string | null;
  readonly categoryOverridden: boolean;
  readonly categoryId: string | null;
  readonly sourceAnchors: readonly SourceAnchor[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface DefaultGlobalCategorySeed {
  readonly id: string;
  readonly name: string;
  readonly color: OrganizationColor;
}

export const DEFAULT_GLOBAL_CATEGORY_SEEDS: readonly DefaultGlobalCategorySeed[] = [
  { id: "cat-development", name: "Development", color: "teal" },
  { id: "cat-research", name: "Research", color: "violet" },
  { id: "cat-review", name: "Code review", color: "sky" },
  { id: "cat-meeting", name: "Meeting", color: "rose" },
  { id: "cat-study", name: "Study", color: "gold" },
];

export const DEFAULT_SEED_TIMESTAMP = "2026-01-01T00:00:00.000Z";

export function createDefaultGlobalCategories(
  timestampIso: string = DEFAULT_SEED_TIMESTAMP,
): Category[] {
  return DEFAULT_GLOBAL_CATEGORY_SEEDS.map((seed) => ({
    id: seed.id,
    name: seed.name,
    color: seed.color,
    scope: "global",
    projectId: null,
    archivedAt: null,
    createdAt: timestampIso,
    updatedAt: timestampIso,
  }));
}

export const UNASSIGNED_FILTER_VALUE = "__unassigned__" as const;

export interface TimelineOrganizationFilter {
  /** `null` = all projects, `"__unassigned__"` = no project, otherwise a specific project ID. */
  readonly projectId: string | null;
  /** `null` = all categories, `"__unassigned__"` = no category, otherwise a specific category ID. */
  readonly categoryId: string | null;
}

export const EMPTY_ORGANIZATION_FILTER: TimelineOrganizationFilter = {
  projectId: null,
  categoryId: null,
};

export function hasActiveOrganizationFilter(filter: TimelineOrganizationFilter): boolean {
  return filter.projectId !== null || filter.categoryId !== null;
}

export interface ResolvedSpanOrganization {
  readonly isClassifiable: boolean;
  readonly projectId: string | null;
  readonly categoryId: string | null;
  readonly projectSource: FieldAssignmentSource;
  readonly categorySource: FieldAssignmentSource;
  readonly fieldOverrideIds: readonly string[];
}

export function getSpanOrganization(span: EditedTimelineSpan): ResolvedSpanOrganization {
  if (span.kind === "manual-entry") {
    const projectId = span.projectId ?? null;
    const categoryId = span.categoryId ?? null;
    return {
      isClassifiable: true,
      projectId,
      categoryId,
      projectSource: projectId !== null ? "manual" : "unassigned",
      categorySource: categoryId !== null ? "manual" : "unassigned",
      fieldOverrideIds: [],
    };
  }
  if (span.kind === "active") {
    const projectId = span.projectId ?? null;
    const categoryId = span.categoryId ?? null;
    return {
      isClassifiable: true,
      projectId,
      categoryId,
      projectSource: span.projectSource ?? (projectId !== null ? "rule" : "unassigned"),
      categorySource: span.categorySource ?? (categoryId !== null ? "rule" : "unassigned"),
      fieldOverrideIds: span.fieldOverrideIds ?? [],
    };
  }
  return {
    isClassifiable: false,
    projectId: null,
    categoryId: null,
    projectSource: "unassigned",
    categorySource: "unassigned",
    fieldOverrideIds: [],
  };
}

export function matchesOrganizationFields(
  fields: { readonly projectId: string | null; readonly categoryId: string | null },
  filter: TimelineOrganizationFilter,
): boolean {
  if (!hasActiveOrganizationFilter(filter)) {
    return true;
  }
  if (filter.projectId !== null) {
    const matchesProject =
      filter.projectId === UNASSIGNED_FILTER_VALUE
        ? fields.projectId === null
        : fields.projectId === filter.projectId;
    if (!matchesProject) {
      return false;
    }
  }
  if (filter.categoryId !== null) {
    const matchesCategory =
      filter.categoryId === UNASSIGNED_FILTER_VALUE
        ? fields.categoryId === null
        : fields.categoryId === filter.categoryId;
    if (!matchesCategory) {
      return false;
    }
  }
  return true;
}

export function matchesOrganizationFilter(
  span: EditedTimelineSpan,
  filter: TimelineOrganizationFilter,
): boolean {
  if (!hasActiveOrganizationFilter(filter)) {
    return true;
  }
  const org = getSpanOrganization(span);
  if (!org.isClassifiable) {
    return false;
  }
  return matchesOrganizationFields(org, filter);
}

export function computeFilteredActiveDurationMs(
  spans: readonly EditedTimelineSpan[],
  filter: TimelineOrganizationFilter,
): number {
  let totalMs = 0;
  for (const span of spans) {
    if (
      (span.kind === "active" || span.kind === "manual-entry") &&
      matchesOrganizationFilter(span, filter)
    ) {
      totalMs += span.durationMs;
    }
  }
  return totalMs;
}

export interface CategoryBreakdownItem {
  /** `null` represents Unassigned active time. */
  readonly categoryId: string | null;
  readonly name: string;
  readonly color: OrganizationColor;
  readonly archived: boolean;
  readonly durationMs: number;
  readonly percent: number;
}

/**
 * Computes exact-millisecond active duration grouped by category across `spans`
 * (combining observed active and manual entries without rounding before summing).
 * Percentages are computed from exact milliseconds before display rounding.
 */
export function summarizeCategoryBreakdown(
  spans: readonly EditedTimelineSpan[],
  categories: readonly Category[],
): CategoryBreakdownItem[] {
  const byId = new Map<string, Category>();
  for (const cat of categories) {
    byId.set(cat.id, cat);
  }

  const durationByKey = new Map<string, number>();
  let totalActiveMs = 0;

  for (const span of spans) {
    if (span.kind !== "active" && span.kind !== "manual-entry") {
      continue;
    }
    const key = span.categoryId ?? UNASSIGNED_FILTER_VALUE;
    durationByKey.set(key, (durationByKey.get(key) ?? 0) + span.durationMs);
    totalActiveMs += span.durationMs;
  }

  if (totalActiveMs === 0) {
    return [];
  }

  const items: CategoryBreakdownItem[] = [];
  for (const [key, durationMs] of durationByKey.entries()) {
    const percent = Math.round((durationMs / totalActiveMs) * 100);
    if (key === UNASSIGNED_FILTER_VALUE) {
      items.push({
        categoryId: null,
        name: "Unassigned",
        color: "slate",
        archived: false,
        durationMs,
        percent,
      });
    } else {
      const cat = byId.get(key);
      items.push({
        categoryId: key,
        name: cat?.name ?? "Unknown category",
        color: cat?.color ?? "slate",
        archived: cat !== undefined && cat.archivedAt !== null,
        durationMs,
        percent,
      });
    }
  }

  items.sort((left, right) => {
    // Keep Unassigned last when durations tie, otherwise sort descending by duration
    if (right.durationMs !== left.durationMs) {
      return right.durationMs - left.durationMs;
    }
    if (left.categoryId === null && right.categoryId !== null) {
      return 1;
    }
    if (left.categoryId !== null && right.categoryId === null) {
      return -1;
    }
    return compareLexicographically(left.name, right.name);
  });

  return items;
}

export function formatOrganizationLabel(
  item: { readonly name: string; readonly archivedAt: string | null } | undefined,
): string | null {
  if (item === undefined) {
    return null;
  }
  return item.archivedAt !== null ? `${item.name} (Archived)` : item.name;
}

export function sortCatalogItems<
  T extends { readonly id: string; readonly name: string; readonly archivedAt: string | null },
>(items: readonly T[]): T[] {
  return [...items].sort((left, right) => {
    const leftArchived = left.archivedAt !== null ? 1 : 0;
    const rightArchived = right.archivedAt !== null ? 1 : 0;
    if (leftArchived !== rightArchived) {
      return leftArchived - rightArchived;
    }
    const nameDiff = compareLexicographically(left.name.toLowerCase(), right.name.toLowerCase());
    if (nameDiff !== 0) {
      return nameDiff;
    }
    return compareLexicographically(left.id, right.id);
  });
}

export type FieldOverrideAction =
  | { readonly mode: "manual"; readonly value: string | null }
  | { readonly mode: "automatic" };

export interface SpanFieldOverrideMutationPlan {
  readonly removed: readonly SpanFieldOverride[];
  readonly upserted: readonly SpanFieldOverride[];
  readonly resultOverride: SpanFieldOverride | null;
}

/**
 * Pure planner for creating, updating, trimming/splitting, or resetting a device-scoped
 * captured-span field override across `[startIso, endIso)`. Shared by SQLite, in-memory,
 * and synthetic Demo backends so all three enforce identical override semantics.
 */
export function planSpanFieldOverrideMutation(input: {
  readonly deviceId: string;
  readonly startIso: string;
  readonly endIso: string;
  readonly project?: FieldOverrideAction;
  readonly category?: FieldOverrideAction;
  readonly sourceAnchors: readonly SourceAnchor[];
  readonly existingDeviceOverrides: readonly SpanFieldOverride[];
  readonly nowIso: string;
  readonly createId: () => string;
}): SpanFieldOverrideMutationPlan {
  const targetStartMs = parseIsoInstantMs(input.startIso);
  const targetEndMs = parseIsoInstantMs(input.endIso);
  assertValidHalfOpenInterval({ startMs: targetStartMs, endMs: targetEndMs });

  if (input.project === undefined && input.category === undefined) {
    throw new RangeError("At least one field action (project or category) must be provided.");
  }

  const removed = new Map<string, SpanFieldOverride>();
  const upserted = new Map<string, SpanFieldOverride>();

  const overlapping = input.existingDeviceOverrides.filter((item) => {
    if (item.deviceId !== input.deviceId) {
      return false;
    }
    const itemStartMs = parseIsoInstantMs(item.start);
    const itemEndMs = parseIsoInstantMs(item.end);
    return itemStartMs < targetEndMs && itemEndMs > targetStartMs;
  });

  const exactExisting = overlapping.find(
    (item) => item.start === input.startIso && item.end === input.endIso,
  );
  const otherOverlapping = overlapping.filter((item) => item.id !== exactExisting?.id);

  for (const other of otherOverlapping) {
    const touchesProject = input.project !== undefined && other.projectOverridden;
    const touchesCategory = input.category !== undefined && other.categoryOverridden;
    if (!touchesProject && !touchesCategory) {
      continue;
    }

    removed.set(other.id, other);

    const otherStartMs = parseIsoInstantMs(other.start);
    const otherEndMs = parseIsoInstantMs(other.end);

    if (otherStartMs < targetStartMs) {
      const leading: SpanFieldOverride = {
        ...other,
        id: input.createId(),
        end: input.startIso,
        updatedAt: input.nowIso,
      };
      upserted.set(leading.id, leading);
    }

    const middleStartMs = Math.max(otherStartMs, targetStartMs);
    const middleEndMs = Math.min(otherEndMs, targetEndMs);
    const middleHasProject = other.projectOverridden && input.project === undefined;
    const middleHasCategory = other.categoryOverridden && input.category === undefined;
    if (middleEndMs > middleStartMs && (middleHasProject || middleHasCategory)) {
      const middle: SpanFieldOverride = {
        ...other,
        id: input.createId(),
        start: new Date(middleStartMs).toISOString(),
        end: new Date(middleEndMs).toISOString(),
        projectOverridden: middleHasProject,
        projectId: middleHasProject ? other.projectId : null,
        categoryOverridden: middleHasCategory,
        categoryId: middleHasCategory ? other.categoryId : null,
        updatedAt: input.nowIso,
      };
      upserted.set(middle.id, middle);
    }

    if (otherEndMs > targetEndMs) {
      const trailing: SpanFieldOverride = {
        ...other,
        id: input.createId(),
        start: input.endIso,
        updatedAt: input.nowIso,
      };
      upserted.set(trailing.id, trailing);
    }
  }

  let nextProjectOverridden = exactExisting?.projectOverridden ?? false;
  let nextProjectId = exactExisting?.projectId ?? null;
  if (input.project !== undefined) {
    if (input.project.mode === "manual") {
      nextProjectOverridden = true;
      nextProjectId = input.project.value;
    } else {
      nextProjectOverridden = false;
      nextProjectId = null;
    }
  }

  let nextCategoryOverridden = exactExisting?.categoryOverridden ?? false;
  let nextCategoryId = exactExisting?.categoryId ?? null;
  if (input.category !== undefined) {
    if (input.category.mode === "manual") {
      nextCategoryOverridden = true;
      nextCategoryId = input.category.value;
    } else {
      nextCategoryOverridden = false;
      nextCategoryId = null;
    }
  }

  if (exactExisting !== undefined) {
    removed.set(exactExisting.id, exactExisting);
  }

  let resultOverride: SpanFieldOverride | null = null;
  if (nextProjectOverridden || nextCategoryOverridden) {
    resultOverride = {
      id: exactExisting?.id ?? input.createId(),
      deviceId: input.deviceId,
      start: input.startIso,
      end: input.endIso,
      projectOverridden: nextProjectOverridden,
      projectId: nextProjectOverridden ? nextProjectId : null,
      categoryOverridden: nextCategoryOverridden,
      categoryId: nextCategoryOverridden ? nextCategoryId : null,
      sourceAnchors:
        input.sourceAnchors.length > 0 ? input.sourceAnchors : (exactExisting?.sourceAnchors ?? []),
      createdAt: exactExisting?.createdAt ?? input.nowIso,
      updatedAt: input.nowIso,
    };
    upserted.set(resultOverride.id, resultOverride);
  }

  return {
    removed: [...removed.values()],
    upserted: [...upserted.values()],
    resultOverride,
  };
}

/**
 * Resolves the uniform effective manual override value for `field` across an entire
 * half-open interval `[rangeStartIso, rangeEndIso)`, even when adjacent or split override
 * records cover the interval piecewise with the same value. Returns `null` if any sub-slice
 * has no manual override or resolves to a different value.
 */
export function resolveUniformOverrideFieldForRange(
  overrides: readonly SpanFieldOverride[],
  deviceId: string,
  rangeStartIso: string,
  rangeEndIso: string,
  field: "project" | "category",
): string | null {
  const rangeStartMs = parseIsoInstantMs(rangeStartIso);
  const rangeEndMs = parseIsoInstantMs(rangeEndIso);
  assertValidHalfOpenInterval({ startMs: rangeStartMs, endMs: rangeEndMs });

  const relevant: {
    readonly override: SpanFieldOverride;
    readonly clippedStartMs: number;
    readonly clippedEndMs: number;
    readonly updatedAtMs: number;
  }[] = [];

  const points = new Set<number>([rangeStartMs, rangeEndMs]);
  for (const candidate of overrides) {
    if (candidate.deviceId !== deviceId) {
      continue;
    }
    const applies = field === "project" ? candidate.projectOverridden : candidate.categoryOverridden;
    if (!applies) {
      continue;
    }
    const startMs = parseIsoInstantMs(candidate.start);
    const endMs = parseIsoInstantMs(candidate.end);
    const clippedStartMs = Math.max(startMs, rangeStartMs);
    const clippedEndMs = Math.min(endMs, rangeEndMs);
    if (clippedEndMs <= clippedStartMs) {
      continue;
    }
    relevant.push({
      override: candidate,
      clippedStartMs,
      clippedEndMs,
      updatedAtMs: parseIsoInstantMs(candidate.updatedAt),
    });
    points.add(clippedStartMs);
    points.add(clippedEndMs);
  }

  if (relevant.length === 0) {
    return null;
  }

  const boundaries = [...points].sort((a, b) => a - b);
  let agreedValue: string | null | undefined;

  for (let index = 0; index + 1 < boundaries.length; index += 1) {
    const sliceStart = boundaries[index];
    const sliceEnd = boundaries[index + 1];
    if (sliceStart === undefined || sliceEnd === undefined || sliceEnd <= sliceStart) {
      continue;
    }

    let winner: (typeof relevant)[number] | null = null;
    for (const candidate of relevant) {
      if (candidate.clippedStartMs <= sliceStart && candidate.clippedEndMs >= sliceEnd) {
        if (
          winner === null ||
          candidate.updatedAtMs > winner.updatedAtMs ||
          (candidate.updatedAtMs === winner.updatedAtMs &&
            compareLexicographically(candidate.override.id, winner.override.id) > 0)
        ) {
          winner = candidate;
        }
      }
    }

    if (winner === null) {
      return null;
    }
    const sliceValue =
      field === "project" ? winner.override.projectId : winner.override.categoryId;
    if (sliceValue === null) {
      return null;
    }
    if (agreedValue === undefined) {
      agreedValue = sliceValue;
    } else if (agreedValue !== sliceValue) {
      return null;
    }
  }

  return agreedValue ?? null;
}
