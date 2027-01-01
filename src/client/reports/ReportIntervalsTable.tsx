import { createContext, useContext } from "react";
import type { CategoryV1, ProjectV1, ReportSourceIntervalV1 } from "../../contracts/index.ts";
import {
  formatDurationMs,
  formatLocalDateTimePreview,
  formatOrganizationLabel,
  formatShortLocalDateLabel,
  getLocalDayRange,
} from "../../domain/index.ts";
import { ReportEditButton } from "./ReportEditButton.tsx";
import { ToolIcon } from "../ui/ToolIcon.tsx";
import styles from "./ReportsWorkspace.module.css";

export function formatAttributionKindBadge(kind: "site" | "app" | "unattributed"): string {
  if (kind === "site") {
    return "Site";
  }
  if (kind === "app") {
    return "App";
  }
  return "Unattributed";
}

export function resolveOrgName(
  id: string | null,
  map: ReadonlyMap<string, ProjectV1 | CategoryV1>,
): string {
  if (id === null) {
    return "Unassigned";
  }
  const found = map.get(id);
  return found !== undefined ? (formatOrganizationLabel(found) ?? id) : id;
}

export const ReportPages = createContext<{
  scope: string;
  pages: Readonly<Record<string, number>>;
  change: (key: string, page: number) => void;
} | null>(null);

export interface ReportIntervalsTableProps {
  readonly ariaLabel: string;
  readonly pageKey: string;
  readonly editScope?: string;
  readonly intervals: readonly ReportSourceIntervalV1[];
  readonly reportingTimeZone: string;
  readonly projectMap: ReadonlyMap<string, ProjectV1>;
  readonly categoryMap: ReadonlyMap<string, CategoryV1>;
  readonly includeDatePrefix?: boolean;
  readonly onOpenIntervalInDayView: (interval: ReportSourceIntervalV1) => void;
}

export function ReportIntervalsTable({
  ariaLabel,
  pageKey,
  editScope = ariaLabel,
  intervals,
  reportingTimeZone,
  projectMap,
  categoryMap,
  includeDatePrefix = true,
  onOpenIntervalInDayView,
}: ReportIntervalsTableProps) {
  const context = useContext(ReportPages);
  if (!context) throw new Error("Report interval tables require ReportPages");
  // A saved edit can change the first interval without changing the selected slice.
  const key = JSON.stringify([context.scope, pageKey]);
  const page = context.pages[key] ?? 0;
  const setPage = (value: number) => context.change(key, value);
  const size = 25;
  const current = Math.min(page, Math.max(0, Math.ceil(intervals.length / size) - 1));
  const start = current * size;
  return (
    <>
      {intervals.length > size && (
        <div className={styles.controlsGroup} role="group" aria-label={`${ariaLabel} pages`}>
          <button
            type="button"
            className={styles.compactButton}
            aria-disabled={!current}
            onClick={() => {
              if (current) setPage(current - 1);
            }}
          >
            Previous intervals
          </button>
          <span aria-live="polite">
            {start + 1}–{Math.min(start + size, intervals.length)} of {intervals.length}
          </span>
          <button
            type="button"
            className={styles.compactButton}
            aria-disabled={start + size >= intervals.length}
            onClick={() => {
              if (start + size < intervals.length) setPage(current + 1);
            }}
          >
            Next intervals
          </button>
        </div>
      )}
      <div className={styles.tableScroll}>
        <table className={`${styles.reportTable} ${styles.drilldownTable}`} aria-label={ariaLabel}>
          <thead>
            <tr>
              <th scope="col">Interval</th>
              <th scope="col">Activity</th>
              <th scope="col">Project</th>
              <th scope="col">Category</th>
              <th scope="col">Duration</th>
              <th scope="col">Timeline</th>
            </tr>
          </thead>
          <tbody>
            {intervals.slice(start, start + size).map((interval) => {
              const dayRange = getLocalDayRange(interval.localDate, reportingTimeZone);
              const startLabel = formatLocalDateTimePreview(
                interval.start,
                reportingTimeZone,
                interval.localDate,
                { milliseconds: interval.durationMs < 1000 },
              );
              const endLabel = formatLocalDateTimePreview(
                interval.end,
                reportingTimeZone,
                interval.localDate,
                { milliseconds: interval.durationMs < 1000, isRangeEnd: true, rangeEndIso: dayRange.end },
              );
              return (
                <tr key={interval.id}>
                  <td>
                    <div className={styles.controlsGroup}>
                      <ReportEditButton scope={editScope} interval={interval} />
                      <span>
                        {includeDatePrefix
                          ? `${formatShortLocalDateLabel(interval.localDate, reportingTimeZone)} · ${startLabel} – ${endLabel}`
                          : `${startLabel} – ${endLabel}`}
                      </span>
                    </div>
                  </td>
                  <td>
                    <span className={styles.labelCell}>
                      {interval.kind === "active" &&
                        (interval.attributionKey.startsWith("site:") ||
                          interval.attributionKey.startsWith("app:")) && (
                          <ToolIcon
                            label={interval.label}
                            kind={interval.attributionKey.startsWith("site:") ? "site" : "app"}
                            size="compact"
                          />
                        )}
                      <strong>{interval.label}</strong>
                    </span>
                    {interval.viaApp !== null && (
                      <div className={styles.metaText}>via {interval.viaApp}</div>
                    )}
                    {interval.kind === "manual-entry" && (
                      <div className={styles.metaText}>Manual entry (Unattributed)</div>
                    )}
                  </td>
                  <td data-label="Project">{resolveOrgName(interval.projectId, projectMap)}</td>
                  <td data-label="Category">{resolveOrgName(interval.categoryId, categoryMap)}</td>
                  <td>{formatDurationMs(interval.durationMs)}</td>
                  <td>
                    <button
                      type="button"
                      className={styles.compactButton}
                      onClick={() => onOpenIntervalInDayView(interval)}
                    >
                      Open in Day view
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
