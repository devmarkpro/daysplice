import type { CSSProperties } from "react";
import { toolIdentity } from "../day-review/toolIdentity.ts";
import { useIconsContext } from "../icons/IconsContext.tsx";
import { ToolIcon } from "./ToolIcon.tsx";
import styles from "./ToolIconStack.module.css";

export interface ToolIconStackItem {
  readonly key: string;
  readonly label: string;
  readonly kind: "site" | "app";
}

export interface ToolIconStackProps {
  readonly items: readonly ToolIconStackItem[];
  readonly maxVisible?: number;
  readonly className?: string;
}

export const DEFAULT_TOOL_ICON_STACK_LIMIT = 5;

/**
 * Compact overlapping card-deck stack of secondary app/site icons with an optional
 * `+N` overflow badge. Purely decorative (`aria-hidden="true"`) beside the row's
 * accessible text summary, and automatically hidden when `icons.enabled === false`.
 */
export function ToolIconStack({
  items,
  maxVisible = DEFAULT_TOOL_ICON_STACK_LIMIT,
  className,
}: ToolIconStackProps) {
  const { settings } = useIconsContext();
  if (!settings.enabled || items.length === 0) {
    return null;
  }

  const boundedMax = Math.max(1, Math.min(maxVisible, DEFAULT_TOOL_ICON_STACK_LIMIT));
  const visible = items.slice(0, boundedMax);
  const overflowCount = items.length - visible.length;
  const rootClassName = className !== undefined ? `${styles.stack} ${className}` : styles.stack;

  return (
    <span className={rootClassName} data-testid="tool-icon-stack" aria-hidden="true">
      {visible.map((item, index) => (
        <span
          key={item.key}
          className={styles.card}
          data-slot={String(index)}
          style={{ "--card-tone": toolIdentity(item.label, item.kind === "site").tone } as CSSProperties}
        >
          <ToolIcon label={item.label} kind={item.kind} size="tile" />
        </span>
      ))}
      {overflowCount > 0 && (
        <span className={styles.overflow} data-testid="tool-icon-stack-overflow">
          +{String(overflowCount)}
        </span>
      )}
    </span>
  );
}
