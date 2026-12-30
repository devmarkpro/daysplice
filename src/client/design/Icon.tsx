import styles from "./Showcase.module.css";

const paths = {
  development: "m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16",
  research: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6",
  meeting: "M14 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm4-4a4 4 0 0 1 0 8m1 3a5 5 0 0 1 5 5v2",
  study: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
  unassigned: "M4 3h16v18H4zM8 3v18m4-13h4m-4 4h4",
  review: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8 12l3 3 5-6",
  left: "m14 6-6 6 6 6",
  right: "m10 6 6 6-6 6",
  down: "m6 9 6 6 6-6",
  monitor: "M2 4h20v13H2zm10 13v4m-5 0h10",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2",
  filter: "M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm8 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
  selected: "M3 3h6m6 0h6M3 3v6m18-6v6M3 21v-6m18 6v-6M3 21h6m6 0h6M9 12l2 2 4-4",
  info: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v5m0-9v.5",
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg className={styles.icon} aria-hidden="true" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}
