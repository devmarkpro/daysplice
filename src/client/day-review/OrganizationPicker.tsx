import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  formatOrganizationLabel, ORGANIZATION_COLOR_LABELS, suggestOrganizationColor, type OrganizationColor,
} from "../../domain/index.ts";
import { usePickerPopup } from "../ui/usePickerPopup.ts";
import styles from "../ui/OrganizationPicker.module.css";
import { DayReviewIcon } from "./Icons.tsx";
import { getOrganizationToneVar } from "./organizationColors.ts";

type Kind = "project" | "category";
interface Item {
  readonly id: string;
  readonly name: string;
  readonly color: OrganizationColor;
  readonly archivedAt: string | null;
}

export type CreateOrganization = (
  kind: Kind, request: { name: string; color: OrganizationColor; expectedRevision?: number },
) => Promise<{ item: Item; revision: number } | { error: string; saved: boolean; conflict?: boolean }>;
export const OrganizationCreation = createContext<CreateOrganization | null>(null);

interface Choice {
  readonly value: string;
  readonly label: string;
  readonly color?: OrganizationColor;
  readonly create?: boolean;
}
interface PickerProps {
  readonly id: string;
  readonly label: string;
  readonly kind: Kind;
  readonly items: readonly Item[];
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly options?: readonly Choice[];
  readonly disabled?: boolean;
  readonly filter?: boolean;
  readonly revisionGuard?: {
    readonly expected: number | undefined;
    readonly advance: (revision: number) => void;
    readonly onConflict: () => void;
  };
  readonly onCreationError?: (failed: boolean) => void;
}

const unassigned = [{ value: "", label: "Unassigned" }];
const normalize = (name: string) => name.trim().normalize("NFC").toLowerCase();

function choicesFor({ items, options = unassigned, filter, value, kind }: PickerProps, text: string, canCreate: boolean) {
  const query = normalize(text);
  const exact = items.find((item) => normalize(item.name) === query);
  const choices: Choice[] = options.filter((option) => normalize(option.label).includes(query));
  for (const item of items) {
    if (!filter && item.archivedAt !== null && item.id !== value) continue;
    const label = formatOrganizationLabel(item) ?? item.name;
    if (normalize(label).includes(query)) choices.push({ label, value: item.id, color: item.color });
  }
  const exactIndex = choices.findIndex((choice) => choice.value === exact?.id);
  const reserved = options.some((option) => normalize(option.label) === query);
  if (canCreate && query && !exact && !reserved && text.length <= 120) {
    const usedColors = items.filter((item) => item.archivedAt === null).map((item) => item.color);
    choices.push({ label: `Create ${kind} “${text}”`, value: text, color: suggestOrganizationColor(text, usedColors), create: true });
  }
  const archived = !filter && exact?.archivedAt != null && exact.id !== value;
  return { choices, exactIndex, archived };
}

function Swatch({ color }: { readonly color: OrganizationColor }) {
  return <span aria-hidden="true" className={styles.swatch} style={{ background: getOrganizationToneVar(color) }} />;
}

export function OrganizationPicker(props: PickerProps) {
  const { kind, id, label, value, items, onChange, filter, disabled = false, options = unassigned, onCreationError } = props;
  const create = useContext(OrganizationCreation);
  const listId = useId();
  const [query, setQuery] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<number | null>(null);
  const [problem, setProblem] = useState<{ error: string; saved: boolean; name: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [created, setCreated] = useState<Item | null>(null);
  const restoreFocus = useRef(false);
  const open = query !== null && (!disabled || pending);
  const selected = items.find((item) => item.id === value) ?? (created?.id === value ? created : null);
  const display = selected ? formatOrganizationLabel(selected) : options.find((option) => option.value === value)?.label;
  const text = query?.trim() ?? "";
  const { choices, exactIndex, archived } = open
    ? choicesFor(props, text, !filter && !!create && !problem?.saved)
    : { choices: [], exactIndex: -1, archived: false };
  const initial = text ? Math.max(0, exactIndex) : choices.findIndex((choice) => choice.value === value);
  const index = highlight !== null && choices[highlight] ? highlight : initial;
  const active = open ? choices[index] : undefined;
  const activeId = active ? `${listId}-${index}` : undefined;
  const { input, popup } = usePickerPopup(open, activeId);

  // A rule can be discarded without blurring its input. Release its guard on unmount too.
  useLayoutEffect(() => {
    if (!problem || !open || !onCreationError) return;
    onCreationError(true);
    return () => onCreationError(false);
  }, [problem, open, onCreationError]);

  useLayoutEffect(() => {
    if (!restoreFocus.current || pending || input.current?.matches(":disabled")) return;
    restoreFocus.current = false;
    if (document.activeElement === document.body) input.current?.focus({ preventScroll: true });
  }, [disabled, pending, input]);

  function search(next: string | null) {
    setQuery(next);
    setHighlight(null);
    setProblem(null);
  }

  if (!open && query !== null) search(null);

  function openSearch() {
    if (!open && !pending) search(problem && !problem.saved ? problem.name : "");
  }

  async function choose(choice: Choice) {
    if (disabled || pending) return;
    if (!choice.create) {
      search(null);
      if (choice.value !== value) onChange(choice.value);
      return;
    }
    if (!create || !choice.color) return;
    setPending(true);
    restoreFocus.current = true;
    const guard = props.revisionGuard;
    const expectedRevision = guard?.expected;
    const result = await create(kind, {
      name: choice.value, color: choice.color,
      ...(expectedRevision !== undefined ? { expectedRevision } : {}),
    });
    setPending(false);
    if ("error" in result) {
      if (guard && result.conflict) {
        search(null);
        guard.onConflict();
        return;
      }
      setProblem({ ...result, name: choice.value });
      return;
    }
    setCreated(result.item);
    if (expectedRevision !== undefined && result.revision !== expectedRevision + 1) {
      guard?.onConflict();
    } else {
      guard?.advance(result.revision);
    }
    search(null);
    onChange(result.item.id);
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      if (!open) {
        openSearch();
        return;
      }
      const count = choices.length;
      if (!count) return;
      const down = event.key === "ArrowDown";
      if (index < 0) setHighlight(down ? 0 : count - 1);
      else setHighlight((index + (down ? 1 : -1) + count) % count);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      if (!pending) search(null);
    } else if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      if (!open) openSearch();
      else if (active) void choose(active);
    }
  }

  return <div className={styles.field} data-filter={!!filter}>
    <div className={styles.control}>
      {!open && selected && <Swatch color={selected.color} />}
      <input id={id} ref={input} role="combobox" aria-label={label} aria-autocomplete="list"
        aria-controls={open ? listId : undefined} aria-expanded={open} aria-activedescendant={activeId}
        aria-busy={pending} autoComplete="off" spellCheck={false} disabled={disabled && !pending}
        readOnly={pending || disabled} data-value={value} value={query ?? display ?? ""}
        placeholder={filter ? "Search…" : "Find or add…"}
        onFocus={(event) => event.currentTarget.select()} onClick={openSearch}
        onChange={(event) => search(event.target.value)} onKeyDown={handleKey}
        onBlur={(event) => {
          // Disabling an editor fieldset can blur its input before the write finishes.
          if (pending && event.currentTarget.matches(":disabled")) return;
          restoreFocus.current = false;
          search(null);
        }} />
      <DayReviewIcon name={open ? "up" : "down"} />
    </div>
    {!open && problem && <p className={styles.failure} role="alert">{problem.name}: {problem.error}</p>}
    {open && <div ref={popup} className={styles.popup}>
      <div role="listbox" id={listId} aria-label={kind === "project" ? "Project options" : "Category options"}>
        {choices.map((choice, i) => <div role="option" tabIndex={-1} id={`${listId}-${i}`} key={choice.create ? "create" : `item:${choice.value}`}
          aria-selected={!choice.create && value === choice.value} data-active={index === i} data-create={choice.create}
          data-value={choice.create ? undefined : choice.value} className={styles.option}
          onClick={() => void choose(choice)}>
          {choice.create && <DayReviewIcon name="plus" />}
          {choice.color && <Swatch color={choice.color} />}
          <span>{choice.label}</span>
          {choice.create && choice.color && <small>{ORGANIZATION_COLOR_LABELS[choice.color]}</small>}
          {!choice.create && value === choice.value && <DayReviewIcon name="active" />}
        </div>)}
      </div>
      {problem && <p role="alert">{problem.error}</p>}
      {pending && <p role="status">Creating {kind}…</p>}
      {archived && <p role="status">Archived. Restore this {kind} in Projects &amp; categories.</p>}
      {!archived && !problem && !choices.length && <p role="status">
        {text.length > 120 && !filter ? "Use 120 characters or fewer." : `No matching ${kind}.`}
      </p>}
      {choices.some((choice) => choice.create) && <p>New items stay in your catalog even if you cancel.</p>}
    </div>}
  </div>;
}
