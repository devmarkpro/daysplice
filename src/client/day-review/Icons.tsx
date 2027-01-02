import styles from "./DayReview.module.css";

const ICON_PATHS = {
  expand: "M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5",
  day: "M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M8 14h3v3H8z",
  week: "M3 5h18v15H3zM3 10h18M9 10v10m6-10v10M7 3v4m10-4v4",
  reports: "M4 20h16M6 16v-5m6 5V4m6 12V8",
  folder: "M3 6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  sparkle: "M11 3l1.8 5.2L18 10l-5.2 1.8L11 17l-1.8-5.2L4 10l5.2-1.8zM18.5 14.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z",
  rules: "M4 4h6v6H4zM14 14h6v6h-6zM7 10v5a2 2 0 0 0 2 2h5M14 7h6m-3-3 3 3-3 3",
  approvals: "M12 3 3 6v5q0 6 9 10 9-4 9-10V6zM8 11l3 3 5-5",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.4-1.5a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z",
  palette: "M12 3a9 9 0 1 0 0 18c3 0 4-2 2-4s0-3 2-3h2c5 0 4-11-6-11ZM7 11h.5M10 7.5h.5M15 8h.5",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
  code: "m8 6-6 6 6 6m8-12 6 6-6 6M14 3l-4 18",
  terminal: "M4 5h16v14H4zM7 9l3 3-3 3m6 0h4",
  chat: "M5 4h14q2 0 2 2v10q0 2-2 2h-9l-6 3v-3q-1 0-1-2V6q0-2 2-2Zm2 5h10M7 13h6",
  web: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM3 12h18M12 3q-8 9 0 18 8-9 0-18Z",
  call: "M3 6h12v12H3zm12 4 6-3v10l-6-3",
  mail: "M3 5h18v14H3zM3 6l9 7 9-7",
  notebook: "M5 3h14v18H5zM9 3v18m3-13h4m-4 4h3",
  layers: "m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5",
  left: "m14 6-6 6 6 6",
  right: "m10 6 6 6-6 6",
  down: "m6 9 6 6 6-6",
  up: "m18 15-6-6-6 6",
  monitor: "M2 4h20v13H2zm10 13v4m-5 0h10",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2",
  info: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v5m0-9v.5",
  alert: "M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0ZM12 9v4m0 4h.01",
  lock: "M7 11V7a5 5 0 0 1 10 0v4M5 11h14v10H5z",
  active: "M9 12l2 2 4-4m6 2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  moon: "M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z",
  idle: "M17 8h1a4 4 0 0 1 0 8h-1M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V8Zm3-5v2m4-2v2m4-2v2",
  unknown: "M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3m.08 4h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  manual: "M12 20h9M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z",
  hidden: "M17.94 17.94A10.94 10.94 0 0 1 12 20C7 20 2.73 16.89 1 12a11.05 11.05 0 0 1 5.06-5.94M9.9 4.24A10.94 10.94 0 0 1 12 4c5 0 9.27 3.11 11 8a11.05 11.05 0 0 1-4.16 5.06M1 1l22 22",
  plus: "M12 5v14M5 12h14",
  undo: "M3 7v6h6M21 17a9 9 0 0 0-15-6.7L3 13",
  split: "M12 3v18M4 9l4 3-4 3M20 9l-4 3 4 3",
  merge: "M4 6l5 6-5 6M20 6l-5 6 5 6M9 12h6",
  trash: "M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14",
  restore: "M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5",
} as const;

export type DayReviewIconName = keyof typeof ICON_PATHS;

export function DayReviewIcon({ name }: { readonly name: DayReviewIconName }) {
  return (
    <svg
      className={styles.icon}
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}
