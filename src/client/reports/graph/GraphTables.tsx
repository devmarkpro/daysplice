import { useState } from "react";
import { formatDurationMs, type ActivityGraphModel } from "../../../domain/index.ts";
import reportStyles from "../ReportsWorkspace.module.css";
import { NodeBadge } from "./GraphInspector.tsx";
import { percentOf, type GraphSelection } from "./graphPresentation.ts";
import styles from "./ReportGraph.module.css";

const INITIAL_ROWS = 25;

interface GraphTablesProps {
  readonly model: ActivityGraphModel;
  readonly selection: GraphSelection | null;
  readonly onSelect: (selection: GraphSelection) => void;
}

function MoreRows({ total, expanded, noun, onToggle }: { readonly total: number; readonly expanded: boolean; readonly noun: string; readonly onToggle: () => void }) {
  if (total <= INITIAL_ROWS) return null;
  return (
    <button type="button" className={reportStyles.secondaryButton} aria-expanded={expanded} onClick={onToggle}>
      {expanded ? `Show the first ${String(INITIAL_ROWS)} ${noun}` : `Show all ${String(total)} ${noun}`}
    </button>
  );
}

/** The tables list every tool and pair, so they work without the canvas or a pointer. */
export function GraphTables({ model, selection, onSelect }: GraphTablesProps) {
  const [allTools, setAllTools] = useState(false);
  const [allPairs, setAllPairs] = useState(false);
  const toolById = new Map(model.tools.map((tool) => [tool.id, tool]));
  const groupIndex = new Map(model.groups.map((group) => [group.id, group.index]));
  const tools = allTools ? model.tools : model.tools.slice(0, INITIAL_ROWS);
  const pairs = allPairs ? model.switchLinks : model.switchLinks.slice(0, INITIAL_ROWS);

  return (
    <>
      <div className={reportStyles.tableScroll}>
        <table className={reportStyles.reportTable} data-testid="graph-tools-table">
          <caption className={reportStyles.metaText}>Tools in the graph, longest first</caption>
          <thead>
            <tr>
              <th scope="col">Tool</th>
              <th scope="col">Active time</th>
              <th scope="col">Switches (out, in)</th>
              <th scope="col">Connected tools</th>
              <th scope="col">Quick visits into it</th>
              <th scope="col">Group</th>
            </tr>
          </thead>
          <tbody>
            {tools.map((tool) => {
              const selected = selection?.kind === "node" && selection.id === tool.id;
              const group = tool.groupId === null ? undefined : groupIndex.get(tool.groupId);
              return (
                <tr key={tool.id} data-selected={selected ? "true" : undefined}>
                  <th scope="row">
                    <button
                      type="button"
                      className={styles.rowButton}
                      aria-pressed={selected}
                      onClick={() => onSelect({ kind: "node", id: tool.id })}
                    >
                      <NodeBadge node={tool} />
                      {tool.label}
                    </button>
                  </th>
                  <td>
                    {formatDurationMs(tool.durationMs)} ({String(percentOf(tool.durationMs, model.totals.filteredActiveMs))}%)
                  </td>
                  <td>
                    {String(tool.switchesOut + tool.switchesIn)} ({String(tool.switchesOut)}, {String(tool.switchesIn)})
                  </td>
                  <td>{String(tool.partnerCount)}</td>
                  <td>{String(tool.quickVisitsReceived)}</td>
                  <td>{group === undefined ? "None" : `Group ${String(group)}`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <MoreRows total={model.tools.length} expanded={allTools} noun="tools" onToggle={() => setAllTools((value) => !value)} />

      {model.switchLinks.length > 0 && (
        <>
          <div className={reportStyles.tableScroll}>
            <table className={reportStyles.reportTable} data-testid="graph-switches-table">
              <caption className={reportStyles.metaText}>Direct switches between two tools, most frequent first</caption>
              <thead>
                <tr>
                  <th scope="col">Tools</th>
                  <th scope="col">Switches</th>
                  <th scope="col">Each way</th>
                  <th scope="col">Quick visits</th>
                </tr>
              </thead>
              <tbody>
                {pairs.map((link) => {
                  const source = toolById.get(link.sourceId)?.label ?? link.sourceId;
                  const target = toolById.get(link.targetId)?.label ?? link.targetId;
                  const selected = selection?.kind === "link" && selection.id === link.id;
                  return (
                    <tr key={link.id} data-selected={selected ? "true" : undefined}>
                      <th scope="row">
                        <button
                          type="button"
                          className={styles.rowButton}
                          aria-pressed={selected}
                          onClick={() => onSelect({ kind: "link", id: link.id })}
                        >
                          {source} ⇄ {target}
                        </button>
                      </th>
                      <td>{String(link.totalCount)}</td>
                      <td>
                        {String(link.forwardCount)} {source} → {target}, {String(link.backwardCount)} back
                      </td>
                      <td>{String(link.quickVisitsForward + link.quickVisitsBackward)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <MoreRows total={model.switchLinks.length} expanded={allPairs} noun="pairs" onToggle={() => setAllPairs((value) => !value)} />
        </>
      )}
    </>
  );
}
