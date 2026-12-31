import { useEffect, useEffectEvent, useState } from "react";
import type {
  EditedTimelineResponseV1,
  ReportSourceIntervalV1,
  ReportSummaryResponseV1,
} from "../../contracts/index.ts";
import { getSpanOrganization, getTimelineSpanSelectionKey } from "../../domain/index.ts";
import type { DayspliceClient } from "../api/index.ts";
import type { EntryEditorSession } from "./EntryEditorPanel.tsx";
import { toMinimalSourceAnchors } from "./TimelineCardList.tsx";

type Day = EditedTimelineResponseV1;
type Summary = ReportSummaryResponseV1;

function resolveSession(interval: ReportSourceIntervalV1, day: Day): EntryEditorSession | null {
  // Report rows are clipped at midnight. Edit the saved entry, never its daily slice.
  const span = day.edited.spans.find((item) => getTimelineSpanSelectionKey(item) === interval.selectionKey);
  if (!span || span.start !== interval.start || span.end !== interval.end) return null;
  if (span.kind === "manual-entry" && span.entryId === interval.entryId) {
    const entry = day.edited.entries.find((item) => item.id === span.entryId);
    return entry ? { mode: "edit", entry, hideNoteUntilRevealed: true } : null;
  }
  if (span.kind !== "active" || interval.kind !== "active") return null;
  const org = getSpanOrganization(span);
  return {
    mode: "correct",
    originLabel: interval.label,
    initialLabel: span.site ?? span.app,
    anchorStart: span.start,
    anchorEnd: span.end,
    initialProjectId: org.projectId,
    initialCategoryId: org.categoryId,
    sourceAnchors: toMinimalSourceAnchors(span.sources),
  };
}

interface Read {
  readonly report: Summary;
  readonly target: ReportSourceIntervalV1;
  readonly day?: Day;
  readonly error?: string;
}

export function useReportEdit(
  report: Summary | null,
  load: DayspliceClient["getEditedTimeline"],
  start: (session: EntryEditorSession, day: Day) => void,
) {
  const [target, setTarget] = useState<ReportSourceIntervalV1 | null>(null);
  const [read, setRead] = useState<Read | null>(null);
  const onReady = useEffectEvent(start);
  useEffect(() => {
    if (!target || !report || report.basis !== "edited") return;
    const controller = new AbortController();
    const { signal } = controller;
    void load({ kind: "local-day", deviceId: report.device.deviceId, localDate: target.localDate }, signal)
      .then((day) => {
        if (signal.aborted) return;
        const session = resolveSession(target, day);
        if (
          !session ||
          day.revision !== report.revision ||
          day.device.deviceId !== report.device.deviceId ||
          day.reportingTimeZone !== report.reportingTimeZone
        ) {
          setRead({
            report,
            target,
            error: "This interval changed. Refresh the report and choose it again.",
          });
          return;
        }
        setRead({ report, target, day });
        onReady(session, day);
      })
      .catch(() => {
        if (!signal.aborted)
          setRead({ report, target, error: "Couldn’t load the entry. Refresh and try again." });
      });
    return () => controller.abort();
  }, [target, report, load]);
  const active = read?.report === report && read.target === target ? read : null;
  return {
    open: setTarget,
    close: () => {
      setTarget(null);
      setRead(null);
    },
    requested: target !== null,
    loading: Boolean(target && report && !active),
    day: active?.day,
    error: active?.error,
  };
}
