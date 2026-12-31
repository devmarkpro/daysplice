import { readCssToken } from "../styles/readCssToken.ts";
import { useContext, useState } from "react";
import { DayReviewIcon } from "../day-review/Icons.tsx";
import { WorkspaceDialog } from "../day-review/WorkspaceDialog.tsx";
import { AppearanceContext, defaultAppearance } from "./appearance.ts";
import styles from "../day-review/DayReview.module.css";

// Resolve preset values when opening the picker. Persist colors, not CSS expressions.
function readPresets() {
  return {
    Glow: defaultAppearance.accent,
    Lagoon: readCssToken("--ds-preset-lagoon"),
    Cobalt: readCssToken("--ds-preset-cobalt"),
    Iris: readCssToken("--ds-preset-iris"),
    Berry: readCssToken("--ds-preset-berry"),
    Clay: readCssToken("--ds-preset-clay"),
    Moss: readCssToken("--ds-preset-moss"),
  };
}

export function AppearanceControl() {
  const [presets, setPresets] = useState<ReturnType<typeof readPresets> | null>(null);
  const { preference, update } = useContext(AppearanceContext);
  return (
    <>
      <button type="button" className={styles.toolButton} aria-label="Appearance" title="Appearance"
        aria-haspopup="dialog" onClick={() => setPresets(readPresets())}>
        <DayReviewIcon name="palette" />
      </button>
      {presets && (
        <WorkspaceDialog compact label="Appearance" onDismiss={() => setPresets(null)}>
          <div className={styles.appearance}>
            <h2 className={styles.editorTitle}>Appearance</h2>
            <fieldset>
              <legend>Theme</legend>
              <div className={styles.modeSwitch}>
                {(["system", "light", "dark"] as const).map((mode) => (
                  <button key={mode} type="button" aria-pressed={preference.mode === mode}
                    onClick={() => update({ ...preference, mode })}>
                    <DayReviewIcon name={mode === "system" ? "monitor" : mode === "dark" ? "idle" : "sun"} />
                    {mode === "system" ? "System" : mode === "dark" ? "Dark" : "Light"}
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend>Surface tone</legend>
              <div className={styles.modeSwitch}>
                {(["cool", "neutral", "warm"] as const).map((surface) => (
                  <button key={surface} type="button" aria-pressed={preference.surface === surface}
                    onClick={() => update({ ...preference, surface })}>
                    {surface === "cool" ? "Cool" : surface === "neutral" ? "Neutral" : "Warm"}
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend>Accent color</legend>
              <div className={styles.swatches}>
                {Object.entries(presets).map(([name, accent]) => (
                  <button type="button" key={name} style={{ backgroundColor: accent }}
                    aria-label={name} title={name} aria-pressed={preference.accent === accent}
                    onClick={() => update({ ...preference, accent })} />
                ))}
                <label>
                  <input type="color" aria-label="Custom accent" defaultValue={preference.accent} key={preference.accent}
                    ref={(input) => {
                      if (!input) return;
                      // Native change fires when the picker commits, not on every drag.
                      const commit = () => update({ ...preference, accent: input.value });
                      input.addEventListener("change", commit);
                      return () => input.removeEventListener("change", commit);
                    }} />
                  Custom
                </label>
              </div>
              <p className={styles.editorSubtitle}>Daysplice adjusts the shade for contrast. Category colors stay independent.</p>
            </fieldset>
            <fieldset>
              <legend>Day spacing</legend>
              <div className={styles.modeSwitch}>
                {(["comfortable", "compact"] as const).map((density) => (
                  <button key={density} type="button" aria-pressed={preference.density === density}
                    onClick={() => update({ ...preference, density })}>
                    {density === "compact" ? "Compact" : "Comfortable"}
                  </button>
                ))}
              </div>
            </fieldset>
            <div className={styles.editorActions}>
              <button type="button" className={styles.secondaryButton} onClick={() => update(defaultAppearance)}>Reset appearance</button>
              <button type="button" className={styles.primaryButton} onClick={() => setPresets(null)}>Done</button>
            </div>
          </div>
        </WorkspaceDialog>
      )}
    </>
  );
}
