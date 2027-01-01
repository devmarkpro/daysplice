// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CategoryV1 } from "../../src/contracts/index.ts";
import { GraphInspector, resolveGraphSelection } from "../../src/client/reports/graph/GraphInspector.tsx";
import {
  buildActivityGraph,
  categoryNodeId,
  toolNodeId,
  type ReportSourceInterval,
} from "../../src/domain/index.ts";

afterEach(cleanup);

const CATEGORY_NAMES = ["Writing", "Research", "Review", "Admin"] as const;

function category(index: number): CategoryV1 {
  return {
    id: `c${String(index)}`,
    name: CATEGORY_NAMES[index] ?? "Other",
    color: "sky",
    scope: "global",
    projectId: null,
    archivedAt: null,
    createdAt: "2026-03-01T00:00:00.000Z",
    updatedAt: "2026-03-01T00:00:00.000Z",
  };
}

/** Editor spends 40, 30, 20 and 10 minutes in four categories, so the smallest share is fourth. */
function editorWithFourCategories(): ReportSourceInterval[] {
  let cursor = Date.parse("2026-03-09T09:00:00.000Z");
  return [40, 30, 20, 10].map((minutes, index) => {
    const start = new Date(cursor).toISOString();
    cursor += minutes * 60_000;
    const id = `editor-${String(index)}`;
    return {
      id,
      selectionKey: id,
      kind: "active",
      entryId: null,
      localDate: "2026-03-09",
      start,
      end: new Date(cursor).toISOString(),
      durationMs: minutes * 60_000,
      label: "Editor",
      attributionKind: "app",
      attributionKey: "app:Editor",
      viaApp: null,
      projectId: null,
      categoryId: `c${String(index)}`,
    };
  });
}

describe("graph inspector", () => {
  it("lets the keyboard reach every category a tool was assigned to", () => {
    const categories = CATEGORY_NAMES.map((_, index) => category(index));
    const model = buildActivityGraph({ intervals: editorWithFourCategories(), projects: [], categories });
    const onSelect = vi.fn();
    render(
      <GraphInspector
        model={model}
        selection={resolveGraphSelection(model, { kind: "node", id: toolNodeId("app:Editor") })}
        focusDepth={null}
        hiddenLayer={null}
        projectMap={new Map()}
        categoryMap={new Map(categories.map((entry) => [entry.id, entry]))}
        onSelect={onSelect}
        onChangeFocusDepth={vi.fn()}
      />,
    );
    const inspector = screen.getByTestId("graph-inspector");

    expect(within(inspector).queryByRole("button", { name: /Admin/ })).toBeNull();
    const toggle = within(inspector).getByRole("button", { name: "Show all 4 categories" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.textContent).toBe("Show the first 3 categories");
    fireEvent.click(within(inspector).getByRole("button", { name: /Admin/ }));

    expect(onSelect).toHaveBeenCalledWith({ kind: "node", id: categoryNodeId("c3") });
  });
});
