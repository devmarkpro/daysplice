import { useState } from "react";
import { categories, categoryKeys, device, duration, monday, week, zone, type Block, type Example } from "./examples.ts";
import { Icon } from "./Icon.tsx";
import { palette, Timeline } from "./Timeline.tsx";
import s from "./Showcase.module.css";

const examples = {
  Dense: monday,
  Sparse: week[5],
  "Partial coverage": monday,
  Midnight: week[1],
  Empty: week[6],
  Loading: monday,
  Offline: monday,
};
type Scene = keyof typeof examples;

function Summary({ day, selected, filter, setFilter }: {
  day: Example;
  selected: Block | undefined;
  filter: string;
  setFilter: (filter: string) => void;
}) {
  return (
    <aside className={s.sidebar} aria-label="Day details">
      <section className={s.card}>
        <div className={s.row}>
          <h2>Observed</h2>
          <span className={s.meta}>{day.weekday.slice(0, 3)}, Mar {day.date}</span>
        </div>
        <strong className={s.total}>{duration(day.observed)}</strong>
        <div className={s.bar} aria-hidden="true">
          {day.legend.map(({ category, minutes }) =>
            <span key={category} style={{ ...palette(category), flex: minutes }} />)}
        </div>
        <table aria-label="Observed time by category" className={s.legend}>
          <tbody>
            {day.legend.map(({ category, minutes, percent }) => (
              <tr key={category} style={palette(category)}>
                <th scope="row">
                  <button aria-pressed={category === filter} onClick={() => setFilter(category === filter ? "" : category)}>
                    <span className={s.swatch} />{categories[category]}{filter === category && " ✓"}
                  </button>
                </th>
                <td>{duration(minutes)}</td>
                <td>{percent}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {selected?.category && (
        <section className={s.card} aria-label="Selected interval" aria-live="polite" style={palette(selected.category)}>
          <div className={s.kicker}><Icon name="selected" />Selected interval</div>
          <h2>{selected.label}</h2>
          <div className={s.category}><Icon name={selected.category} />{categories[selected.category]}</div>
          <div className={s.range}>
            <span>{selected.start} – {selected.end}</span><strong>{duration(selected.minutes)}</strong>
          </div>
          <div className={s.note}><Icon name="info" />Resize handles are a preview.</div>
        </section>
      )}
    </aside>
  );
}

export function Showcase() {
  const [day, setDay] = useState(monday);
  const [selected, setSelected] = useState(monday.blocks[1]);
  const [weekly, setWeekly] = useState(false);
  const [filter, setFilter] = useState("");
  const [scene, setScene] = useState<Scene>("Dense");

  function select(next: Example, block?: Block) {
    setDay(next);
    setSelected(block);
    if (day !== next) {
      if (next === examples.Empty) setScene("Empty");
      else if (next === examples.Sparse) setScene("Sparse");
      else if (block?.sources.includes(2013)) setScene("Midnight");
      else setScene("Dense");
    }
  }

  function show(next: Scene) {
    const target = examples[next];
    let block = target.blocks[0];
    if (next === "Midnight") block = target.blocks.at(-1);
    if (next === "Dense") block = target.blocks[1];
    if (next === "Partial coverage") block = target.blocks.find(item => item.kind === "unassigned");
    setDay(target);
    setSelected(block);
    setScene(next);
    setFilter("");
    if (next === "Empty") setWeekly(false);
  }

  const unavailable = scene === "Loading" || scene === "Offline";
  const empty = !weekly && !day.blocks.length;
  const previous = week[week.indexOf(day) - 1];
  const next = week[week.indexOf(day) + 1];

  return (
    <main className={s.showcase}>
      <header className={s.mast}>
        <div className={s.container}>
          <a className={s.brand} href="/" aria-label="Daysplice service status">
            <svg width="30" height="30" viewBox="0 0 30 30" fill="currentColor" aria-hidden="true">
              <path d="M3 3h7v24H3zM14 3h1a12 12 0 0 1 11 8H14zm0 12h13a12 12 0 0 1-13 12z"/>
            </svg>
            Daysplice
          </a>
          <span className={s.subtitle}>Design showcase</span>
          <div className={s.tools}>
            <span className={s.synthetic}>Synthetic data</span>
            <label className={s.dropdown}>
              <select aria-label="Example state" value={scene} onChange={event => show(event.target.value as Scene)}>
                {Object.keys(examples).map(key => <option key={key}>{key}</option>)}
              </select>
              <Icon name="down" />
            </label>
          </div>
        </div>
      </header>
      <div className={s.container}>
        <div className={s.toolbar}>
          <div className={s.dates}>
            <h1>{weekly ? "March 9 – 15, 2026" : `${day.weekday}, March ${day.date}, 2026`}</h1>
            {!unavailable && <div className={s.arrows}>
              <button aria-label="Previous day" disabled={!previous} onClick={() => previous && select(previous, previous.blocks[0])}><Icon name="left" /></button>
              <button aria-label="Next day" disabled={!next} onClick={() => next && select(next, next.blocks[0])}><Icon name="right" /></button>
            </div>}
          </div>
          <div className={s.tools}>
            <div className={s.switcher}>
              <button aria-pressed={!weekly} onClick={() => setWeekly(false)}>Day</button>
              <button aria-pressed={weekly} onClick={() => setWeekly(true)}>Week</button>
            </div>
            <label className={s.dropdown}>
              <Icon name="filter" />
              <select aria-label="Category filter" value={filter} onChange={event => setFilter(event.target.value)}>
                <option value="">All categories</option>
                {categoryKeys.map(key => <option key={key} value={key}>{categories[key]}</option>)}
              </select>
              <Icon name="down" />
            </label>
          </div>
        </div>
        <div className={weekly ? s.weekLayout : s.layout}>
          <section className={s.panel} aria-label="Activity">
            <div className={s.panelHead}>
              <span><Icon name="monitor" />{device}</span>
              <span><Icon name="clock" />{zone}</span>
            </div>
            {unavailable || empty ? (
              <div className={s.message} role="status">
                <Icon name={unavailable ? "info" : "clock"} />
                <h2>{scene === "Loading" ? "Loading activity…" : scene === "Offline" ? "ActivityWatch is offline" : "No activity"}</h2>
                {scene === "Offline" && <>
                  <p>Couldn’t connect to ActivityWatch.</p>
                  <button onClick={() => show("Dense")}>Retry</button>
                </>}
                {empty && <p>No events for {day.weekday}, March {day.date}.</p>}
              </div>
            ) : <Timeline {...{ day, weekly, filter, selected, select }} />}
          </section>
          {!unavailable && !empty && <Summary {...{ day, selected, filter, setFilter }} />}
        </div>
      </div>
    </main>
  );
}
