import styles from "./DayReview.module.css";

const ICON_PATHS = {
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
  idle: "M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z",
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
