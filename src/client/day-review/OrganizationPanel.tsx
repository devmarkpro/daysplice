import { WorkspaceDialog } from "./WorkspaceDialog.tsx";
import { useToolDismiss } from "./useToolDismiss.tsx";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { CategoryV1, OrganizationColorV1, ProjectV1 } from "../../contracts/index.ts";
import {
  findSharedOrganizationColors,
  ORGANIZATION_COLOR_LABELS,
  ORGANIZATION_COLORS,
  suggestOrganizationColor,
} from "../../domain/index.ts";
import styles from "./DayReview.module.css";
import { getOrganizationToneVar } from "./organizationColors.ts";
import type { MutationError } from "./useDayReview.ts";

export interface OrganizationPanelProps {
  readonly projects: readonly ProjectV1[];
  readonly categories: readonly CategoryV1[];
  readonly isMutating: boolean;
  readonly isSaving: boolean;
  readonly mutationError: MutationError | null;
  readonly onClose: () => void;
  readonly onCreateProject: (request: {
    readonly name: string;
    readonly color: OrganizationColorV1;
  }) => Promise<boolean>;
  readonly onUpdateProject: (
    projectId: string,
    request: {
      readonly name?: string;
      readonly color?: OrganizationColorV1;
      readonly archived?: boolean;
    },
  ) => Promise<boolean>;
  readonly onCreateCategory: (request: {
    readonly name: string;
    readonly color: OrganizationColorV1;
  }) => Promise<boolean>;
  readonly onUpdateCategory: (
    categoryId: string,
    request: {
      readonly name?: string;
      readonly color?: OrganizationColorV1;
      readonly archived?: boolean;
    },
  ) => Promise<boolean>;
}

interface CatalogItem {
  readonly id: string;
  readonly name: string;
  readonly color: OrganizationColorV1;
  readonly archivedAt: string | null;
}

/** "Meeting", "Meeting and Planning" or "Meeting, Planning and Study". */
function listItemNames(names: readonly string[]): string {
  return names.length <= 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
}

/** Keeps the badge short; the swatch label names everyone. */
function summarizeItemNames(names: readonly string[]): string {
  return names.length <= 2 ? listItemNames(names) : `${names.slice(0, 2).join(", ")} and ${String(names.length - 2)} more`;
}

function groupNamesByColor(
  items: readonly { readonly name: string; readonly color: OrganizationColorV1 }[],
): ReadonlyMap<OrganizationColorV1, readonly string[]> {
  const names = new Map<OrganizationColorV1, string[]>();
  for (const item of items) {
    names.set(item.color, [...(names.get(item.color) ?? []), item.name]);
  }
  return names;
}

export function ColorSwatchPicker({
  groupLabel,
  value,
  disabled,
  onChange,
  usedBy,
}: {
  readonly groupLabel: string;
  readonly value: OrganizationColorV1;
  readonly disabled: boolean;
  readonly onChange: (color: OrganizationColorV1) => void;
  /** Names of other active items of the same kind, by color, so people can avoid a color already in use. */
  readonly usedBy?: ReadonlyMap<OrganizationColorV1, readonly string[]>;
}) {
  return (
    <div className={styles.colorPickerRow} role="group" aria-label={groupLabel}>
      {ORGANIZATION_COLORS.map((color) => {
        const users = usedBy?.get(color) ?? [];
        const label =
          users.length > 0
            ? `${ORGANIZATION_COLOR_LABELS[color]}, used by ${listItemNames(users)}`
            : ORGANIZATION_COLOR_LABELS[color];
        return (
          <button
            key={color}
            type="button"
            className={styles.colorSwatchButton}
            aria-label={label}
            title={label}
            aria-pressed={value === color}
            data-in-use={users.length > 0 ? "true" : undefined}
            disabled={disabled}
            onClick={() => onChange(color)}
          >
            <span
              className={styles.colorSwatchDot}
              aria-hidden="true"
              style={{ background: getOrganizationToneVar(color) }}
            />
          </button>
        );
      })}
    </div>
  );
}

function CatalogSection({
  title,
  subtitle,
  singularLabel,
  scopeBadge,
  items,
  defaultColor,
  isMutating,
  testIdPrefix,
  onDirtyChange,
  onCreate,
  onUpdate,
}: {
  readonly title: string;
  readonly subtitle: string;
  readonly singularLabel: string;
  readonly scopeBadge?: string;
  readonly items: readonly CatalogItem[];
  readonly defaultColor: OrganizationColorV1;
  readonly isMutating: boolean;
  readonly testIdPrefix: "projects" | "categories";
  readonly onDirtyChange: (dirty: boolean) => void;
  readonly onCreate: (request: {
    readonly name: string;
    readonly color: OrganizationColorV1;
  }) => Promise<boolean>;
  readonly onUpdate: (
    id: string,
    request: {
      readonly name?: string;
      readonly color?: OrganizationColorV1;
      readonly archived?: boolean;
    },
  ) => Promise<boolean>;
}) {
  const inputId = useId();
  const [newName, setNewName] = useState("");
  const [pickedColor, setPickedColor] = useState<OrganizationColorV1 | null>(null);
  const [savedColor, setSavedColor] = useState<OrganizationColorV1>(defaultColor);
  const activeItems = items.filter((item) => item.archivedAt === null);
  const newColor =
    pickedColor ??
    (newName.trim() ? suggestOrganizationColor(newName, activeItems.map((item) => item.color)) : savedColor);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editColor, setEditColor] = useState<OrganizationColorV1>(defaultColor);
  const [showArchived, setShowArchived] = useState(false);

  const editing = items.find((item) => item.id === editingId);
  const changedRow = Boolean(editing && (editName !== editing.name || editColor !== editing.color));
  const dirty = newName.trim() !== "" || newColor !== savedColor || changedRow;
  const { requestClose: cancelRename, confirmation: discardRename } = useToolDismiss(
    changedRow, isMutating, () => setEditingId(null),
  );
  useLayoutEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const archivedItems = items.filter((item) => item.archivedAt !== null);
  const sharedColors = findSharedOrganizationColors(items);
  const editButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const pendingFocusIdRef = useRef<string | null>(null);

  // The recolor button disappears once the color is unique, so keep keyboard focus in the same row.
  // Its Edit button stays disabled until the update settles, so focus it once the catalog is idle.
  useEffect(() => {
    const id = pendingFocusIdRef.current;
    const button = id === null ? undefined : editButtonRefs.current.get(id);
    if (!isMutating && button !== undefined && !button.disabled) {
      pendingFocusIdRef.current = null;
      button.focus();
    }
  });

  async function handleRecolor(item: CatalogItem, color: OrganizationColorV1): Promise<void> {
    pendingFocusIdRef.current = item.id;
    if (!(await onUpdate(item.id, { color }))) {
      pendingFocusIdRef.current = null;
    }
  }

  async function handleCreateSubmit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmed = newName.trim();
    if (trimmed.length === 0) {
      return;
    }
    const ok = await onCreate({ name: trimmed, color: newColor });
    if (ok) {
      setNewName("");
      setSavedColor(newColor);
      setPickedColor(null);
    }
  }

  function startEditing(item: CatalogItem): void {
    setEditingId(item.id);
    setEditName(item.name);
    setEditColor(item.color);
  }

  async function handleSaveEdit(item: CatalogItem): Promise<void> {
    const trimmed = editName.trim();
    if (trimmed.length === 0) {
      return;
    }
    const ok = await onUpdate(item.id, { name: trimmed, color: editColor });
    if (ok) {
      setEditingId(null);
    }
  }

  return (
    <div className={styles.orgSection} data-testid={`org-section-${testIdPrefix}`}>
      {discardRename}
      <div className={styles.orgSectionHeader}>
        <h3>{title}</h3>
        {scopeBadge !== undefined && <span className={styles.cardPill}>{scopeBadge}</span>}
      </div>
      <p className={styles.editorSubtitle}>{subtitle}</p>

      <form
        className={styles.orgCreateForm}
        onSubmit={(event) => void handleCreateSubmit(event)}
        noValidate
      >
        <div className={styles.orgCreateInputRow}>
          <label htmlFor={inputId} className={styles.srOnly}>
            New {singularLabel} name
          </label>
          <input
            id={inputId}
            type="text"
            className={styles.textInput}
            placeholder={`New ${singularLabel} name`}
            aria-label={`New ${singularLabel} name`}
            maxLength={120}
            value={newName}
            disabled={isMutating}
            onChange={(event) => setNewName(event.target.value)}
          />
          <button
            type="submit"
            className={styles.primaryButton}
            disabled={isMutating || newName.trim().length === 0}
          >
            Add {singularLabel}
          </button>
        </div>
        <ColorSwatchPicker
          groupLabel={`Color for new ${singularLabel}`}
          value={newColor}
          disabled={isMutating}
          onChange={setPickedColor}
          usedBy={groupNamesByColor(activeItems)}
        />
      </form>

      {activeItems.length === 0 ? (
        <p className={styles.metaText}>No active {title.toLowerCase()} yet.</p>
      ) : (
        <ul className={styles.orgList} aria-label={`Active ${title.toLowerCase()}`}>
          {activeItems.map((item) => {
            const isEditing = editingId === item.id;
            const shared = sharedColors.get(item.id);
            const replacement = shared?.replacement ?? null;
            return (
              <li key={item.id} className={styles.orgListItem}>
                {isEditing ? (
                  <form
                    className={styles.orgEditInline}
                    noValidate
                    onSubmit={(event) => {
                      event.preventDefault();
                      void handleSaveEdit(item);
                    }}
                  >
                    <input
                      type="text"
                      className={styles.textInput}
                      aria-label={`Rename ${item.name}`}
                      maxLength={120}
                      value={editName}
                      disabled={isMutating}
                      onChange={(event) => setEditName(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          event.preventDefault();
                          event.stopPropagation();
                          cancelRename();
                        }
                      }}
                    />
                    <ColorSwatchPicker
                      groupLabel={`Color for ${item.name}`}
                      value={editColor}
                      disabled={isMutating}
                      onChange={setEditColor}
                      usedBy={groupNamesByColor(activeItems.filter((other) => other.id !== item.id))}
                    />
                    <div className={styles.orgItemActions}>
                      <button
                        type="submit"
                        className={styles.primaryButton}
                        disabled={isMutating || editName.trim().length === 0}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className={styles.secondaryButton}
                        disabled={isMutating}
                        onClick={cancelRename}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <span className={styles.orgItemIdentity}>
                      <span
                        className={styles.orgSwatch}
                        aria-hidden="true"
                        style={{ background: getOrganizationToneVar(item.color) }}
                      />
                      <strong>{item.name}</strong>
                      <span className={styles.metaText}>
                        {ORGANIZATION_COLOR_LABELS[item.color]}
                      </span>
                      {shared !== undefined && (
                        <span className={styles.orgSharedColor} data-testid={`${testIdPrefix}-shared-color`}>
                          Same color as {summarizeItemNames(shared.sharedWith)}
                        </span>
                      )}
                    </span>
                    <div className={styles.orgItemActions}>
                      {replacement !== null && (
                        <button
                          type="button"
                          className={`${styles.nudgeButton} ${styles.orgRecolorButton}`}
                          aria-label={`Use ${ORGANIZATION_COLOR_LABELS[replacement]} for ${item.name}`}
                          disabled={isMutating || changedRow}
                          onClick={() => void handleRecolor(item, replacement)}
                        >
                          <span
                            className={styles.orgSwatch}
                            aria-hidden="true"
                            style={{ background: getOrganizationToneVar(replacement) }}
                          />
                          Use {ORGANIZATION_COLOR_LABELS[replacement]}
                        </button>
                      )}
                      <button
                        ref={(button) => {
                          if (button === null) {
                            editButtonRefs.current.delete(item.id);
                          } else {
                            editButtonRefs.current.set(item.id, button);
                          }
                        }}
                        type="button"
                        className={styles.nudgeButton}
                        aria-label={`Edit ${item.name}`}
                        disabled={isMutating || changedRow}
                        onClick={() => startEditing(item)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className={styles.nudgeButton}
                        aria-label={`Archive ${item.name}`}
                        disabled={isMutating}
                        onClick={() => void onUpdate(item.id, { archived: true })}
                      >
                        Archive
                      </button>
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {archivedItems.length > 0 && (
        <div className={styles.orgArchivedBlock}>
          <button
            type="button"
            className={styles.nudgeButton}
            aria-expanded={showArchived}
            onClick={() => setShowArchived((prev) => !prev)}
          >
            {showArchived ? "Hide" : "Show"} archived {title.toLowerCase()} (
            {String(archivedItems.length)})
          </button>
          {showArchived && (
            <ul className={styles.orgList} aria-label={`Archived ${title.toLowerCase()}`}>
              {archivedItems.map((item) => (
                <li key={item.id} className={styles.orgListItem} data-archived="true">
                  <span className={styles.orgItemIdentity}>
                    <span
                      className={styles.orgSwatch}
                      aria-hidden="true"
                      style={{ background: getOrganizationToneVar(item.color) }}
                    />
                    <span>{item.name} (Archived)</span>
                  </span>
                  <button
                    type="button"
                    className={styles.nudgeButton}
                    aria-label={`Restore ${item.name}`}
                    disabled={isMutating}
                    onClick={() => void onUpdate(item.id, { archived: false })}
                  >
                    Restore
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export function OrganizationPanel({
  projects,
  categories,
  isMutating,
  isSaving,
  mutationError,
  onClose,
  onCreateProject,
  onUpdateProject,
  onCreateCategory,
  onUpdateCategory,
}: OrganizationPanelProps) {
  const headingId = useId();
  const [projectDraft, setProjectDraft] = useState(false);
  const [categoryDraft, setCategoryDraft] = useState(false);
  const { requestClose, confirmation } = useToolDismiss(projectDraft || categoryDraft, isSaving, onClose);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    closeButtonRef.current?.focus();
  }, []);

  const panel = (
    <section
      className={styles.editorPanel}
      aria-labelledby={headingId}
      data-testid="organization-panel"
      onKeyDown={(event) => {
        if (event.target instanceof Element && event.target.closest("dialog") !== event.currentTarget.closest("dialog")) return;
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          requestClose();
        }
      }}
    >
      <div className={styles.editorHeader}>
        <div>
          <h2 id={headingId} className={styles.editorTitle}>
            Projects &amp; global categories
          </h2>
          <p className={styles.editorSubtitle}>
            Use a project for the work and a category for the type of activity.
            Archiving keeps existing assignments intact.
          </p>
        </div>
        <button
          ref={closeButtonRef}
          type="button"
          className={styles.secondaryButton}
          disabled={isSaving}
          onClick={requestClose}
        >
          Done
        </button>
      </div>

      {mutationError !== null && (
        <div className={styles.failedSaveBanner} role="alert" data-testid="org-error-banner">
          <p className={styles.failedSaveCopy}>{mutationError.message}</p>
        </div>
      )}

      <div className={styles.orgPanelGrid}>
        <CatalogSection
          title="Projects"
          subtitle="Track which effort an interval supports."
          singularLabel="project"
          items={projects}
          defaultColor="teal"
          isMutating={isMutating}
          onDirtyChange={setProjectDraft}
          testIdPrefix="projects"
          onCreate={onCreateProject}
          onUpdate={onUpdateProject}
        />

        <CatalogSection
          title="Categories"
          subtitle="Global categories reusable across any project or unassigned entry."
          singularLabel="category"
          scopeBadge="Global scope"
          items={categories}
          defaultColor="violet"
          isMutating={isMutating}
          onDirtyChange={setCategoryDraft}
          testIdPrefix="categories"
          onCreate={onCreateCategory}
          onUpdate={onUpdateCategory}
        />
      </div>
    </section>
  );

  return (
    <WorkspaceDialog wide label="Projects and categories" busy={isSaving} onDismiss={requestClose}>
      {confirmation}
      {panel}
    </WorkspaceDialog>
  );
}
