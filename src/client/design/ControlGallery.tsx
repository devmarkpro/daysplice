import { useState } from "react";
import { AppearanceProvider } from "../appearance/AppearanceProvider.tsx";
import { AppearanceControl } from "../appearance/AppearanceControl.tsx";
import segments from "../ui/SegmentedControl.module.css";
import styles from "./ControlGallery.module.css";

export default function ControlGallery() {
  const [basis, setBasis] = useState("Edited");
  return (
    <AppearanceProvider>
      <main className={styles.gallery}>
        <header><h1>Daybreak controls</h1><AppearanceControl /></header>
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
      </main>
    </AppearanceProvider>
  );
}
