import type { ReactElement } from "react";
import { normalizeAppIconKey, normalizePublicIconHost } from "../../domain/index.ts";

interface BundledIconSpec {
  readonly toneVar: string;
  readonly paths: readonly string[];
  readonly circles?: readonly { readonly cx: number; readonly cy: number; readonly r: number }[];
}

const BUNDLED_ICONS: Readonly<Record<string, BundledIconSpec>> = {
  "code-studio": {
    toneVar: "var(--ds-tool-blue)",
    paths: ["m9 8-4 4 4 4", "m15 8 4 4-4 4", "m13 6-2 12"],
  },
  "visual-studio-code": {
    toneVar: "var(--ds-tool-blue)",
    paths: ["M16 4 7 12l9 8 3-1.5v-13L16 4Z", "M5 8.5 16 16.5", "M5 15.5 16 7.5"],
  },
  cursor: {
    toneVar: "var(--ds-tool-iris)",
    paths: ["M6 4 19 12l-6.5 1.5L10 20 6 4Z"],
  },
  terminal: {
    toneVar: "var(--ds-tool-teal)",
    paths: ["M4 6h16v12H4z", "m8 10 2.5 2L8 14", "M12.5 14H16"],
  },
  ghostty: {
    toneVar: "var(--ds-tool-teal)",
    paths: ["M6 19V10a6 6 0 0 1 12 0v9l-3-2-3 2-3-2-3 2Z"],
    circles: [
      { cx: 10, cy: 11, r: 1 },
      { cx: 14, cy: 11, r: 1 },
    ],
  },
  "web-browser": {
    toneVar: "var(--ds-tool-marigold)",
    paths: ["M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z", "M4.5 12h15", "M12 4c-3 2.8-3 13.2 0 16", "M12 4c3 2.8 3 13.2 0 16"],
  },
  "google-chrome": {
    toneVar: "var(--ds-tool-marigold)",
    paths: ["M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z", "M12 9h7.4", "M9.4 13.5 5.8 7.3", "M14.6 13.5 11 19.7"],
    circles: [{ cx: 12, cy: 12, r: 3 }],
  },
  firefox: {
    toneVar: "var(--ds-tool-marigold)",
    paths: ["M12 4a8 8 0 1 0 7.4 11", "M15 5c2.5 1.5 4 4.2 3.5 7.2-.6 3.2-3.5 5.3-6.7 5-2.6-.2-4.6-2.3-4.6-4.9 0-2 1.2-3.7 3-4.4"],
  },
  safari: {
    toneVar: "var(--ds-tool-blue)",
    paths: ["M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z", "m15.5 8.5-2 5-5 2 2-5 5-2Z"],
  },
  "team-chat": {
    toneVar: "var(--ds-tool-iris)",
    paths: ["M5 6h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-8l-4 3v-3H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z", "M8 10.5h8", "M8 13.5h5"],
  },
  slack: {
    toneVar: "var(--ds-tool-iris)",
    paths: ["M9 5v14", "M15 5v14", "M5 9h14", "M5 15h14"],
  },
  "design-canvas": {
    toneVar: "var(--ds-tool-rose)",
    paths: ["M12 4a8 8 0 1 0 0 16c2 0 3-1.4 1.8-3-.9-1.1 0-2.5 1.5-2.5h1.5C19.8 14.5 20 4 12 4Z"],
    circles: [
      { cx: 8.5, cy: 11.5, r: 0.9 },
      { cx: 10.5, cy: 8.2, r: 0.9 },
      { cx: 14.5, cy: 8.5, r: 0.9 },
    ],
  },
  figma: {
    toneVar: "var(--ds-tool-rose)",
    paths: ["M9.5 4.5H12v5H9.5a2.5 2.5 0 0 1 0-5Z", "M12 4.5h2.5a2.5 2.5 0 0 1 0 5H12v-5Z", "M9.5 9.5H12v5H9.5a2.5 2.5 0 0 1 0-5Z", "M9.5 14.5H12V17a2.5 2.5 0 1 1-2.5-2.5Z"],
    circles: [{ cx: 14.5, cy: 12, r: 2.2 }],
  },
  notebook: {
    toneVar: "var(--ds-tool-leaf)",
    paths: ["M6 4h12v16H6z", "M9.5 4v16", "M12 9h3.5", "M12 12.5h3"],
  },
  "docs-reader": {
    toneVar: "var(--ds-tool-leaf)",
    paths: ["M6 4h9l3 3v13H6V4Z", "M15 4v3h3", "M9 11h6", "M9 14.5h6", "M9 18h4"],
  },
  calendar: {
    toneVar: "var(--ds-tool-rose)",
    paths: ["M5 6h14v13H5z", "M8.5 4v3", "M15.5 4v3", "M5 10h14", "M8.5 13.5h3v2.5h-3z"],
  },
  "video-call": {
    toneVar: "var(--ds-tool-blue)",
    paths: ["M4 7.5h10.5v9H4z", "m14.5 10.5 5.5-2.8v8.6l-5.5-2.8"],
  },
  github: {
    toneVar: "var(--ds-text-primary)",
    paths: ["M9 18c-3.5 1-3.5-1.8-5-2.2", "M14 19.5v-2.8c0-.8-.2-1.4-.7-1.9 2.4-.3 4.7-1.2 4.7-5.1 0-1.1-.4-2-1.1-2.8.1-.3.5-1.4-.1-2.8 0 0-.9-.3-2.9 1.1a10 10 0 0 0-5.2 0C6.7 3.8 5.8 4.1 5.8 4.1c-.6 1.4-.2 2.5-.1 2.8-.7.8-1.1 1.7-1.1 2.8 0 3.9 2.3 4.8 4.7 5.1-.5.5-.7 1.1-.7 1.9v2.8"],
  },
  linear: {
    toneVar: "var(--ds-tool-iris)",
    paths: ["M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z", "m6.5 14.5 3 3", "m5.2 11.2 7.6 7.6", "m7.5 7.5 9 9"],
  },
  notion: {
    toneVar: "var(--ds-text-primary)",
    paths: ["M5.5 5.5h13v13h-13z", "M9 15.5v-7l6 7v-7"],
  },
  obsidian: {
    toneVar: "var(--ds-tool-iris)",
    paths: ["M12 3.5 18 9l-2 10.5L12 20.5 7 16l1-7.5 4-5Z", "M12 3.5 11 12l5 7.5"],
  },
  docker: {
    toneVar: "var(--ds-tool-blue)",
    paths: ["M4 13h15c-.5 3.5-3.2 5.5-7.5 5.5S4.5 16.5 4 13Z", "M7 10h2.5v3H7z", "M10.5 10H13v3h-2.5z", "M14 10h2.5v3H14z", "M10.5 7H13v3h-2.5z"],
  },
};

const ALIAS_TO_BUNDLED: Readonly<Record<string, string>> = {
  code: "visual-studio-code",
  "vs-code": "visual-studio-code",
  chrome: "google-chrome",
  iterm2: "terminal",
  alacritty: "terminal",
  wezterm: "terminal",
  kitty: "terminal",
  warp: "terminal",
  arc: "web-browser",
  brave: "web-browser",
  "brave-browser": "web-browser",
  edge: "web-browser",
  "microsoft-edge": "web-browser",
  teams: "team-chat",
  "microsoft-teams": "team-chat",
  discord: "team-chat",
  telegram: "team-chat",
  zoom: "video-call",
  "zoom-us": "video-call",
  "github-desktop": "github",
  "docker-desktop": "docker",
  "github.com": "github",
  "linear.app": "linear",
  "figma.com": "figma",
  "notion.so": "notion",
  "slack.com": "slack",
  "obsidian.md": "obsidian",
  "docker.com": "docker",
};

export function lookupBundledIconKey(label: string, kind: "site" | "app"): string | null {
  if (kind === "site") {
    const host = normalizePublicIconHost(label);
    if (host !== null) {
      if (Object.hasOwn(ALIAS_TO_BUNDLED, host)) {
        const mapped = ALIAS_TO_BUNDLED[host];
        if (mapped !== undefined && Object.hasOwn(BUNDLED_ICONS, mapped)) {
          return mapped;
        }
      }
      // Match direct subdomains of bundled sites (e.g. docs.github.com -> github)
      const parts = host.split(".");
      if (parts.length >= 2) {
        const apex = `${parts[parts.length - 2] ?? ""}.${parts[parts.length - 1] ?? ""}`;
        if (Object.hasOwn(ALIAS_TO_BUNDLED, apex)) {
          const apexMapped = ALIAS_TO_BUNDLED[apex];
          if (apexMapped !== undefined && Object.hasOwn(BUNDLED_ICONS, apexMapped)) {
            return apexMapped;
          }
        }
      }
    }
    return null;
  }

  const key = normalizeAppIconKey(label);
  if (key === null) {
    return null;
  }
  if (Object.hasOwn(BUNDLED_ICONS, key)) {
    return key;
  }
  if (Object.hasOwn(ALIAS_TO_BUNDLED, key)) {
    const alias = ALIAS_TO_BUNDLED[key];
    if (alias !== undefined && Object.hasOwn(BUNDLED_ICONS, alias)) {
      return alias;
    }
  }
  return null;
}

export function renderBundledToolIcon(
  bundledKey: string,
  className?: string,
): ReactElement | null {
  if (!Object.hasOwn(BUNDLED_ICONS, bundledKey)) {
    return null;
  }
  const spec = BUNDLED_ICONS[bundledKey];
  if (spec === undefined) {
    return null;
  }
  return (
    <svg
      className={className}
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      style={{ color: spec.toneVar }}
      data-bundled-icon={bundledKey}
    >
      <rect
        x="1.5"
        y="1.5"
        width="21"
        height="21"
        rx="5.5"
        fill="currentColor"
        fillOpacity="0.14"
        stroke="currentColor"
        strokeOpacity="0.28"
        strokeWidth="1.2"
      />
      {spec.paths.map((d) => (
        <path
          key={d}
          d={d}
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
      {spec.circles?.map((circle) => (
        <circle
          key={`${String(circle.cx)}-${String(circle.cy)}`}
          cx={circle.cx}
          cy={circle.cy}
          r={circle.r}
          fill="currentColor"
        />
      ))}
    </svg>
  );
}
