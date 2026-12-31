import { useEffect, useRef, useState } from "react";
import type { OrganizationColorV1 } from "../../contracts/index.ts";
import { ColorSwatchPicker } from "./OrganizationPanel.tsx";
import { DayReviewIcon } from "./Icons.tsx";
import styles from "./DayReview.module.css";

export type AssignmentKind = "project" | "category";
export type CreateAssignment = (
  request: { name: string; color: OrganizationColorV1 },
  onCreated: (id: string) => void,
) => Promise<boolean>;

export function InlineAssignment({ kind, create, onSelect, onCancel, busy, error }: {
  readonly kind: AssignmentKind;
  readonly create: CreateAssignment;
  readonly onSelect: (id: string) => void;
  readonly onCancel: () => void;
  readonly busy: boolean;
  readonly error: string | undefined;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [color, setColor] = useState<OrganizationColorV1>(kind === "project" ? "violet" : "teal");
  const [missingItem, setMissingItem] = useState(false);
  useEffect(() => { input.current?.focus(); }, []);

  async function add() {
    if (busy || missingItem || !name.trim()) return;
    let selected = false;
    const saved = await create({ name: name.trim(), color }, (id) => {
      selected = true;
      onSelect(id);
    });
    // Older services may acknowledge a write without returning the item.
    // Never guess an ID or encourage a duplicate write in that case.
    if (saved && !selected) setMissingItem(true);
  }

  return (
    <div className={styles.inlineAssignment} role="group" aria-label={`New ${kind}`}>
      <label className={styles.fieldGroup}>
        <span className={styles.fieldLabel}>New {kind} name</span>
        <input ref={input} type="text" maxLength={120} className={styles.textInput} value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void add();
            }
          }} />
      </label>
      <ColorSwatchPicker groupLabel={`New ${kind} color`} value={color} disabled={busy} onChange={setColor} />
      <p className={styles.editorSubtitle}>This {kind} stays in your catalog even if you cancel the entry.</p>
      {error && <p className={styles.inlineError} role="alert">{error}</p>}
      {missingItem && <p role="alert">Saved. Close this section and select the {kind} from the list.</p>}
      <div className={styles.editorActions}>
        <button type="button" className={styles.primaryButton} onClick={() => void add()}
          disabled={busy || missingItem || !name.trim()}>
          <DayReviewIcon name="plus" />Create {kind}
        </button>
        <button type="button" className={styles.secondaryButton} onClick={onCancel}>Cancel {kind}</button>
      </div>
    </div>
  );
}
