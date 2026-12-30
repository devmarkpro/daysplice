import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { categories, duration, week, type Block, type Category, type Example } from "./examples.ts";
import { Icon } from "./Icon.tsx";
import s from "./Showcase.module.css";

export function palette(category: Category) {
  return {
    "--tone": `var(--ds-category-${category})`,
    "--surface": `var(--ds-fill-${category})`,
  } as CSSProperties;
}

interface TimelineProps {
  day: Example;
  weekly: boolean;
  filter: string;
  selected: Block | undefined;
  select: (day: Example, block?: Block) => void;
}

function Activity({ block, active, filter }: { block: Block; active: boolean; filter: string }) {
  const { category, label, start, end, minutes } = block;
  return (
    <>
      {category && <span className={s.symbol}><Icon name={category} /></span>}
      <span className={s.caption}>
        <strong>{category && filter === category && "✓ "}{label}</strong>
        {category && <span className={s.kind}>{categories[category]}</span>}
      </span>
      <span className={s.times}>{start} – {end}</span>
      <span className={s.length}>{duration(minutes)}</span>
      {active && <><span aria-hidden="true" className={s.grip} /><span aria-hidden="true" className={s.grip} /></>}
    </>
  );
}

// Each boundary has a single grid line across all visible dates. Let short
// intervals grow to fit labels and collapse the long overnight breaks.
export function Timeline({ day, weekly, filter, selected, select }: TimelineProps) {
  const days = weekly ? week : [day];
  const slots = [...new Set(days.flatMap(d => d.blocks.flatMap(b => [b.start, b.end])))]
    .sort((a, b) => a.localeCompare(b, "en"));
  const line = (time: string) => slots.indexOf(time) + 2;
  const chosen = useRef<HTMLButtonElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<boolean, ScrollToOptions>());

  useLayoutEffect(() => {
    positions.current.clear();
  }, [day, selected]);

  useLayoutEffect(() => {
    const container = viewport.current;
    if (!container) return;
    const position = positions.current.get(weekly);
    if (position) {
      container.scrollTo(position);
      return;
    }
    const button = chosen.current ?? container.querySelector("button[aria-pressed=true]");
    if (!button) {
      container.scrollTop = 0;
      return;
    }
    const bounds = button.getBoundingClientRect();
    const frame = container.getBoundingClientRect();
    const gutter = container.querySelector("[aria-hidden=true]")?.clientWidth ?? 0;
    if (bounds.left < frame.left + gutter || bounds.right > frame.right) {
      container.scrollLeft += bounds.left - frame.left - gutter - 8;
    }
    if (bounds.top < frame.top + (weekly ? 56 : 0) || bounds.bottom > frame.bottom) {
      container.scrollTop += bounds.top - frame.top - frame.height / 3;
    }
  }, [day, selected, weekly]);

  return (
    <div ref={viewport} className={s.viewport} role="region" aria-label="Timeline"
      onScroll={({ currentTarget }) => {
        positions.current.set(weekly, { top: currentTarget.scrollTop, left: currentTarget.scrollLeft });
      }}
      onFocus={event => {
        // Tabbing can otherwise leave a partially visible column behind the time ruler.
        if (event.target.matches("button:focus-visible")) {
          event.target.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
      }}>
      <div className={weekly ? s.week : s.day}>
        {weekly && days.map((d, index) => (
          <button key={d.date} className={s.column} style={{ gridColumn: index + 2 }}
            aria-pressed={d === day} aria-label={`${d.weekday}, March ${d.date}`}
            onClick={() => select(d, d.blocks[0])}>
            {d.weekday.slice(0, 3)} {d.date}
          </button>
        ))}
        {slots.map((time, index) => {
          const show = !weekly || time.endsWith(":00") || time === "08:30" || time === "23:55";
          return <div key={time} className={s.tick} style={{ gridRow: index + 2 }} aria-hidden="true">
            {show && time}
          </div>;
        })}
        {days.map((d, index) => d.blocks.map(block => {
          const active = selected === block;
          const { category, start, end, label } = block;
          const style = {
            gridColumn: index + 2,
            gridRow: `${line(start)} / ${line(end)}`,
            "--minutes": block.minutes,
            ...(category && palette(category)),
          };
          const key = d.date + start;
          if (!category) {
            return (
              <div key={key} style={style} className={s.gap} data-kind={block.kind}
                role="group" aria-label={`${d.weekday} ${start} – ${end}, ${label}`}>
                <Activity block={block} active={false} filter={filter} />
              </div>
            );
          }
          return (
            <button key={key} style={style} className={s.block} ref={active ? chosen : null}
              data-muted={Boolean(filter && filter !== category)}
              aria-label={`${d.weekday} ${start} – ${end}, ${label}, ${categories[category]}, ${duration(block.minutes)}`}
              aria-pressed={active} onClick={() => select(d, block)}>
              <Activity block={block} active={active} filter={filter} />
            </button>
          );
        }))}
      </div>
    </div>
  );
}
