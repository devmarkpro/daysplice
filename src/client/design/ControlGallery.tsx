import { useContext, useMemo, useState } from "react";
import { AppearanceProvider } from "../appearance/AppearanceProvider.tsx";
import { AppearanceContext } from "../appearance/appearance.ts";
import { AppearanceControl } from "../appearance/AppearanceControl.tsx";
import { DayReview } from "../day-review/DayReview.tsx";
import segments from "../ui/SegmentedControl.module.css";
import styles from "./ControlGallery.module.css";
import { createWorkloadClient, workloads } from "./workloads.ts";

export default function ControlGallery() {
  const sample = new URLSearchParams(window.location.search).get("sample");
  const example = workloads.find((item) => item.id === sample);
  const client = useMemo(() => example ? createWorkloadClient(example.id) : null, [example]);
  return (
    <AppearanceProvider>
      {example && client ? (
        <DayReview liveClient={client} exampleName={example.name} initialMode="demo"
          initialRangeView={example.id === "week" ? "week" : "day"} />
      ) : <GalleryIndex />}
    </AppearanceProvider>
  );
}

function GalleryIndex() {
  const [basis, setBasis] = useState("Edited");
  const { dark } = useContext(AppearanceContext);
  return (
    <main className={styles.gallery}>
      <header>
        <img src={dark ? "/assets/daysplice-dark.svg" : "/assets/daysplice.svg"} alt="" />
        <h1>Daybreak controls</h1>
        <AppearanceControl />
      </header>
      <p>Try the app’s saved appearance and use Tab to check focus independently of selection.</p>
      <section>
        <h2>Segmented control</h2>
        <div className={segments.control} role="group" aria-label="Example basis">
          {["Edited", "Observed"].map((value) => (
            <button key={value} type="button" aria-pressed={basis === value} onClick={() => setBasis(value)}>
              {value}
            </button>
          ))}
          <button type="button" disabled>Unavailable</button>
        </div>
      </section>
      <section>
        <h2>Disclosure</h2>
        <details>
          <summary>Writing preferences</summary>
          <p>Every details element shares this chevron, focus ring and touch-size target.</p>
        </details>
        <details open>
          <summary>Before and after</summary>
          <p>The chevron points down while the content is open.</p>
        </details>
      </section>
      <h2>Try a workspace</h2>
      <p>Open the actual timeline, forms and reports with invented activity. Reload to reset edits.</p>
      <ul>
        {workloads.map(({ id, name, detail }) => (
          <li key={id}>
            <a href={`?sample=${id}`}>
              <strong>{name}</strong>
              <span>{detail}</span>
            </a>
          </li>
        ))}
      </ul>
    </main>
  );
}
