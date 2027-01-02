import { useState } from "react";
import { DayReviewIcon } from "./Icons.tsx";
import css from "./SessionReview.module.css";

export function useEvidencePage(count: number, size: number) {
  const [requested, setRequested] = useState(1);
  const pages = Math.max(1, Math.ceil(count / size));
  const page = Math.min(requested, pages);
  const first = (page - 1) * size;
  const end = Math.min(first + size, count);
  return { page, pages, count, first, end, go: setRequested };
}

export function EvidencePager({ label, state }: {
  readonly label: "Interval" | "Switch" | "Event" | "Value";
  readonly state: ReturnType<typeof useEvidencePage>;
}) {
  const { page, pages, count, first, end, go } = state;
  const [draft, setDraft] = useState<string | null>(null);
  if (pages < 2) return null;

  function commit() {
    const next = Number(draft);
    if (Number.isInteger(next) && next >= 1 && next <= pages) go(next);
    setDraft(null);
  }

  return (
    <nav className={css.pagination} aria-label={`${label} pages`}>
      <span aria-live="polite">{first + 1}–{end} of {count}</span>
      <div className={css.pageActions}>
        <button type="button" aria-label="Previous" aria-disabled={page === 1}
          onClick={() => { if (page > 1) go(page - 1); }}><DayReviewIcon name="left" /></button>
        <label>
          <input type="number" inputMode="numeric" min={1} max={pages} required aria-label={`${label} page`}
            value={draft ?? page} onChange={(event) => setDraft(event.target.value)} onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                if (event.currentTarget.reportValidity()) commit();
              }
              if (event.key === "Escape") setDraft(null);
            }} />
          <span>of {pages}</span>
        </label>
        <button type="button" aria-label="Next" aria-disabled={page === pages}
          onClick={() => { if (page < pages) go(page + 1); }}><DayReviewIcon name="right" /></button>
      </div>
    </nav>
  );
}
