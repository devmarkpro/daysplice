import { useMemo, useState } from "react";
import {
  attentionQueue, formatExactDurationMs, formatLocalDateTimePreview, formatOrganizationLabel,
  formatShortLocalDateLabel, hasActiveOrganizationFilter,
} from "../../domain/index.ts";
import { EvidencePager, useEvidencePage } from "./EvidencePager.tsx";
import { DayReviewIcon } from "./Icons.tsx";
import { ToolIcon } from "../ui/ToolIcon.tsx";
import type { AgendaDay, AgendaItem, AgendaSource } from "./timeAgenda.ts";
import shared from "./DayReview.module.css";
import session from "./SessionReview.module.css";
import css from "./ReviewQueue.module.css";

type TimelineSource = Extract<AgendaSource, { timeline: unknown }>;
type Reason = ReturnType<typeof attentionQueue<AgendaItem>>[number]["reason"];
const labels = {
  project: "No project", category: "No category", repeated: "Repeated assignments",
  unknown: "Unknown coverage", idle: "Confirmed idle", seams: "One-millisecond gaps",
} satisfies Record<Reason, string>;

function duration(ms: number) {
  return ms < 1000 ? `${ms} ms` : formatExactDurationMs(ms);
}

interface QueueProps {
  readonly source: TimelineSource;
  readonly close: () => void;
}

function Evidence({ source, close, item }: QueueProps & { readonly item: AgendaItem }) {
  const { selection, start, end, durationMs, projectId, categoryId } = item;
  if (!selection) return null;
  const { reportingTimeZone: zone, projects, categories } = source.timeline;
  const date = selection.localDate;
  const clock = (value: string) => formatLocalDateTimePreview(value, zone, date, { milliseconds: durationMs < 1000 });
  const active = item.kind === "active" || item.kind === "manual-entry";
  const project = formatOrganizationLabel(projects?.find((entry) => entry.id === projectId));
  const category = formatOrganizationLabel(categories?.find((entry) => entry.id === categoryId));
  return (
    <li>
      <div className={css.identity}>
        <strong className={css.itemHeading}>
          {item.kind === "active" ? (
            <ToolIcon label={item.label} kind={item.site ? "site" : "app"} size="compact" />
          ) : (
            <DayReviewIcon
              name={
                item.kind === "manual-entry"
                  ? "manual"
                  : item.kind === "idle"
                    ? "idle"
                    : item.kind === "hidden"
                      ? "hidden"
                      : "unknown"
              }
            />
          )}
          {item.label}
        </strong>
        {active && <span>{project ?? "No project"} · {category ?? "No category"}</span>}
        <span>{source.week && `${formatShortLocalDateLabel(date, zone)} · `}{clock(start)} – {clock(end)} · {duration(durationMs)}</span>
      </div>
      <div className={css.actions}>
        <button className={shared.secondaryButton} type="button" onClick={() => { close(); source.onReveal(selection); }}>
          Inspect
        </button>
        {!source.week && item.kind === "active" && (
          <button className={shared.toolButton} type="button" onClick={() => { close(); source.onSession(start); }}>
            Open session
          </button>
        )}
      </div>
    </li>
  );
}

function EvidenceList({ items, source, close }: QueueProps & { readonly items: readonly AgendaItem[] }) {
  const page = useEvidencePage(items.length, 6);
  return <div className={session.details}>
    <EvidencePager label="Interval" state={page} />
    <ul className={css.evidence}>
      {items.slice(page.first, page.end).map((item) => (
        <Evidence key={`${item.start}:${item.key}`} source={source} item={item} close={close} />
      ))}
    </ul>
  </div>;
}

export function ReviewQueue({ source, close, days }: QueueProps & { readonly days: readonly AgendaDay[] }) {
  const { observed, incompleteRanges } = source.timeline;
  const groups = useMemo(() => attentionQueue(days.flatMap((day) => day.items), observed.spans, incompleteRanges),
    [days, observed.spans, incompleteRanges]);
  const [selected, setSelected] = useState<Reason | null>(null);
  return (
    <section className={css.queue} aria-label="Review queue">
      <p>Review what matters to you. An interval can appear in more than one group.</p>
      {hasActiveOrganizationFilter(source.filter) && <p>Filters apply to activity. Gaps cover the whole range.</p>}
      {source.pending > 0 && (
        <button type="button" className={css.reason} disabled={source.busy} onClick={() => { close(); source.onApprovals(); }}>
          <span>Pending proposals · All devices</span><strong>{source.pending}</strong><DayReviewIcon name="right" />
        </button>
      )}
      {!!source.autopilot?.length && <button type="button" className={css.reason} disabled={source.busy} onClick={() => { close(); source.onAutopilot?.(); }}>
        <span>Needs you · Settings → Autopilot</span><strong>{source.autopilot.length} runs</strong><DayReviewIcon name="right" />
      </button>}
      {groups.length === 0 && <p role="status">No matching intervals to review. Try another date or filter.</p>}
      {groups.map(({ reason, items, durationMs }) => {
        const open = selected === reason;
        return (
          <div key={reason}>
            <button type="button" className={css.reason} aria-expanded={open}
              onClick={() => setSelected(open ? null : reason)}>
              <span>{labels[reason]} <small>({items.length})</small></span>
              <strong>{duration(durationMs)}</strong><DayReviewIcon name={open ? "up" : "down"} />
            </button>
            {open && <>
              {reason === "repeated" && <p>The same app or site has the same explicit project or category on multiple captures.</p>}
              {reason === "seams" && <p>These gaps between watcher events do not count as active time.</p>}
              <EvidenceList items={items} source={source} close={close} />
            </>}
          </div>
        );
      })}
    </section>
  );
}
