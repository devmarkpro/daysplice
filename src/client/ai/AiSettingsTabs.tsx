import type { CorrectionCatalog } from "./Corrections.tsx";
import { useEffect, useState, type ReactNode } from "react";
import type { DayReviewController, TimelineViewBasis } from "../day-review/useDayReview.ts";
import { AiDataPolicyTab } from "./AiDataPolicyTab.tsx";
import { AiHistoryTab } from "./AiHistoryTab.tsx";
import { AutopilotTab } from "./AutopilotTab.tsx";
import css from "./AiData.module.css";

const tabs = ["Providers", "Data", "Autopilot", "History", "MCP"] as const;
export type AiDataApi = DayReviewController["aiData"];

export function AiSettingsTabs({ catalog, api, date, basis, providers, children, onDirtyChange }: {
  catalog?: CorrectionCatalog | undefined;
  api: AiDataApi | undefined;
  date: string | null;
  basis: TimelineViewBasis;
  providers: ReactNode;
  children: ReactNode;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [active, setActive] = useState(0);
  const [openedData, setOpenedData] = useState(false);
  const [policyDirty, setPolicyDirty] = useState(false);
  const [autoDirty, setAutoDirty] = useState(false);
  useEffect(() => { onDirtyChange(policyDirty || autoDirty); }, [policyDirty, autoDirty, onDirtyChange]);
  const [previewEpoch, setPreviewEpoch] = useState(0);
  if (!api) return <>{providers}{children}</>;
  function select(index: number) {
    if (active === 1 && index !== 1) setPreviewEpoch((n) => n + 1);
    setActive(index);
    if (index === 1) setOpenedData(true);
  }
  const panels = [providers,
    openedData && <AiDataPolicyTab key="data" api={api} date={date} basis={basis} previewEpoch={previewEpoch} onDirtyChange={setPolicyDirty} />,
    <AutopilotTab catalog={catalog} key="autopilot" api={api} date={date} onDirtyChange={setAutoDirty} />,
    active === 3 && <AiHistoryTab key="history" api={api} />, children];
  return <>
    <div role="tablist" aria-label="AI and MCP settings" className={css.modeSwitch}>
      {tabs.map((label, index) => <button type="button" key={label} id={`ai-tab-${label}`}
        role="tab" aria-selected={active === index} tabIndex={active === index ? 0 : -1}
        aria-controls={`ai-panel-${label}`} onClick={() => select(index)} onKeyDown={(event) => {
          const targets: Record<string, number> = { Home: 0, End: tabs.length - 1,
            ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length };
          const next = targets[event.key];
          if (next === undefined) return;
          event.preventDefault();
          select(next);
          document.getElementById(`ai-tab-${tabs[next]}`)?.focus();
        }}>{label}</button>)}
    </div>
    {tabs.map((label, index) => <div role="tabpanel" key={label} hidden={active !== index}
      id={`ai-panel-${label}`} aria-labelledby={`ai-tab-${label}`}>{panels[index]}</div>)}
  </>;
}
