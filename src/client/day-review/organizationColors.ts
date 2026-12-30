import type { CSSProperties } from "react";
import type { OrganizationColor } from "../../domain/index.ts";

export function getOrganizationColorStyle(color: OrganizationColor | null): CSSProperties {
  if (color === null) {
    return {};
  }
  return {
    "--org-tone": `var(--ds-color-${color})`,
    "--org-fill": `var(--ds-fill-${color})`,
  } as CSSProperties;
}

export function getOrganizationToneVar(color: OrganizationColor): string {
  return `var(--ds-color-${color})`;
}
