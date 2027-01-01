import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import styles from "./ReportsWorkspace.module.css";

const sections = {
  insights: "Insights",
  organize: "Organize",
  narrative: "Narrative",
  distribution: "Distribution",
  patterns: "Weekly pattern",
  focus: "Focus",
  treemap: "Tools",
  flow: "Time flow",
  graph: "Graph",
  breakdown: "Breakdown",
};

type Question = keyof typeof sections;
export type ReportSection = Question | "all";

function readSection(): ReportSection {
  const key = window.location.hash.slice(1);
  if (key === "all") return key;
  return Object.hasOwn(sections, key) ? key as Question : "insights";
}

function writeSection(section: ReportSection) {
  try {
    // A different question belongs to this visit, just like a filter change.
    window.history.replaceState(window.history.state, "", `#${section}`);
  } catch {
    // Embedded clients may expose read-only history. Keep the in-memory selection usable.
  }
}

export function useReportSection(initial: ReportSection | undefined) {
  const [section, setSection] = useState(initial ?? readSection);
  useEffect(() => {
    const restore = () => setSection(readSection());
    window.addEventListener("hashchange", restore);
    window.addEventListener("popstate", restore);
    return () => {
      window.removeEventListener("hashchange", restore);
      window.removeEventListener("popstate", restore);
    };
  }, []);
  const pending = useRef<Question | null>(null);
  useLayoutEffect(() => {
    if (pending.current === section) {
      reveal(pending.current);
      pending.current = null;
    }
  }, [section]);

  function choose(next: ReportSection) {
    if (next !== "all") {
      if (next === section) reveal(next);
      else pending.current = next;
    }
    writeSection(next);
    setSection(next);
  }
  const showing = (question: Question) => section === "all" || section === question;
  return { section, showing, choose };
}

function reveal(question: Question) {
  const panel = document.getElementById(question);
  if (!panel) return;
  panel.tabIndex = -1;
  panel.focus({ preventScroll: true });
  panel.scrollIntoView?.({ block: "start" });
}

interface NavigationProps {
  readonly section: ReportSection;
  readonly onChange: (next: ReportSection) => void;
}

export function ReportNavigation({ section, onChange }: NavigationProps) {
  const all = section === "all";
  useEffect(() => {
    // Back to report pushes a fresh workspace URL after the child view has mounted.
    if (section !== "insights" && !window.location.hash) writeSection(section);
  }, [section]);

  function follow(event: MouseEvent<HTMLAnchorElement>, question: Question) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onChange(question);
  }
  return (
    <nav className={styles.jumpLinks} aria-label="Report sections">
      {(Object.keys(sections) as Question[]).map((question) => (
        <a key={question} href={`#${question}`} aria-current={section === question ? "location" : undefined}
          onClick={(event) => follow(event, question)}>{sections[question]}</a>
      ))}
      <button type="button" aria-pressed={all} onClick={() => onChange(all ? "insights" : "all")}>
        All sections
      </button>
    </nav>
  );
}
