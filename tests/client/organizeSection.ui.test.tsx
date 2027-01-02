// @vitest-environment jsdom
import { chooseOrganization } from "./chooseOrganization.ts";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import editedTimelineFixture from "../../fixtures/contracts/edited-timeline.v1.json" with { type: "json" };
import rulesPreviewFixture from "../../fixtures/contracts/rules-preview.v1.json" with { type: "json" };
import {
  parseEditedTimelineResponseV1,
  type CategoryV1,
  type EditedTimelineResponseV1,
  type ProjectV1,
  type ReportSummaryResponseV1,
  type RulesResponseV1,
} from "../../src/contracts/index.ts";
import { RulesPanel } from "../../src/client/day-review/RulesPanel.tsx";
import { OrganizeSection, type OrganizeApi } from "../../src/client/reports/OrganizeSection.tsx";
import type { OrganizeNamesApi } from "../../src/client/reports/OrganizeNames.tsx";
import catalogFixture from "../../fixtures/contracts/ai-catalog.v1.json" with { type: "json" };
import previewFixture from "../../fixtures/contracts/ai-packet-preview.v1.json" with { type: "json" };
import { catalogResultsSchema, type CatalogResults } from "../../src/contracts/aiCatalog.ts";
import { parseAiPacketPreviewResponseV1 } from "../../src/contracts/index.ts";

afterEach(() => {
  cleanup();
});

const MINUTE = 60_000;
const stamp = "2026-03-09T00:00:00.000Z";
const projects: ProjectV1[] = [
  { id: "proj-atlas", name: "Atlas", color: "teal", archivedAt: null, createdAt: stamp, updatedAt: stamp },
];
const categories: CategoryV1[] = [
  {
    id: "cat-development", name: "Development", color: "sky", scope: "global", projectId: null,
    archivedAt: null, createdAt: stamp, updatedAt: stamp,
  },
];

function span(startIso: string, minutes: number, app: string, title: string, assigned = false) {
  const start = Date.parse(startIso);
  const end = new Date(start + minutes * MINUTE).toISOString();
  return {
    kind: "active",
    start: startIso,
    end,
    durationMs: minutes * MINUTE,
    app,
    continuesBefore: false,
    continuesAfter: false,
    sources: [{
      eventId: `aw-watcher-window_workstation-alpha:${startIso}`,
      bucketId: "aw-watcher-window_workstation-alpha",
      app,
      title,
      start: startIso,
      end,
      durationMs: minutes * MINUTE,
      originalStart: startIso,
      originalEnd: end,
      continuesBefore: false,
      continuesAfter: false,
    }],
    ...(assigned
      ? { projectId: "proj-atlas", categoryId: "cat-development", projectSource: "rule", categorySource: "rule" }
      : {}),
  };
}

function timeline(revision: number, canUndo: boolean): EditedTimelineResponseV1 {
  const spans = [
    span("2026-03-09T09:00:00.000Z", 60, "Code Studio", "Atlas - editor.ts (synthetic)", true),
    span("2026-03-09T10:00:00.000Z", 40, "Notebook", "Orbit plan (synthetic)"),
    span("2026-03-09T10:40:00.000Z", 20, "Notebook", "Orbit review notes (synthetic)"),
  ];
  return parseEditedTimelineResponseV1({
    ...editedTimelineFixture,
    revision,
    canUndo,
    edited: {
      ...editedTimelineFixture.edited,
      spans,
      totals: {
        activeMs: 120 * MINUTE, observedActiveMs: 120 * MINUTE, manualEntryMs: 0, hiddenMs: 0, idleMs: 0, unknownMs: 0,
      },
      entries: [],
      hiddenSpans: [],
    },
  });
}

const report = {
  reportingTimeZone: "UTC",
  basis: "edited",
  filter: { projectId: null, categoryId: null },
  device: { deviceId: "workstation-alpha" },
  range: { start: "2026-03-09T00:00:00.000Z", end: "2026-03-16T00:00:00.000Z" },
} as unknown as ReportSummaryResponseV1;

function organizeApi(overrides: Partial<OrganizeApi> = {}): OrganizeApi {
  return {
    loadEditedTimeline: vi.fn(() => Promise.resolve(timeline(4, false))),
    projects,
    categories,
    refreshVersion: 0,
    busy: false,
    onReviewRule: vi.fn(),
    applied: null,
    onUndo: vi.fn(),
    onAppliedFocused: vi.fn(),
    names: null,
    ...overrides,
  };
}

describe("Organize unassigned time in Reports (#139)", () => {
  it("shows coverage and groups, explains a missing choice, and hands a prepared rule to the rule builder", async () => {
    const api = organizeApi();
    render(<OrganizeSection api={api} report={report} />);

    const coverage = await screen.findByTestId("organize-coverage");
    expect(coverage.textContent).toContain("50%");
    expect(coverage.textContent).toContain("2h");
    expect(api.loadEditedTimeline).toHaveBeenCalledWith(
      {
        kind: "half-open-range",
        deviceId: "workstation-alpha",
        start: "2026-03-09T00:00:00.000Z",
        end: "2026-03-16T00:00:00.000Z",
      },
      expect.any(AbortSignal),
    );
    expect(screen.getAllByTestId("organize-group").map((group) => group.dataset.kind)).toEqual(["app", "title"]);
    screen.getByRole("listitem", { name: "Notebook" });
    const orbit = screen.getByRole("listitem", { name: "Orbit" });
    expect(orbit.textContent).toContain("Window title contains “Orbit”");
    expect(orbit.textContent).toContain("100% of assignable time");

    fireEvent.click(within(orbit).getByRole("button", { name: "Review rule" }));
    expect(api.onReviewRule).not.toHaveBeenCalled();
    const hint = within(orbit).getByRole("status");
    expect(hint.textContent).toBe("Choose a project or a category for this rule first.");
    const projectField = within(orbit).getByRole("combobox", { name: "Project for Orbit" });
    expect(document.activeElement).toBe(projectField);
    expect(within(orbit).getByRole("button", { name: "Review rule" }).getAttribute("aria-describedby")).toBe(hint.id);

    chooseOrganization(projectField, "proj-atlas");
    expect(within(orbit).queryByRole("status")).toBeNull();
    fireEvent.click(within(orbit).getByRole("button", { name: "Review rule" }));
    expect(api.onReviewRule).toHaveBeenCalledWith({
      startDate: "2026-03-09",
      endDate: "2026-03-15",
      draft: expect.objectContaining({
        name: "Title word: Orbit",
        enabled: true,
        matchMode: "all",
        conditions: [{ field: "title", operator: "contains", value: "Orbit" }],
        projectId: "proj-atlas",
        categoryId: null,
      }) as unknown,
    });

    expect(within(orbit).queryByText("Orbit plan (synthetic)")).toBeNull();
    fireEvent.click(within(orbit).getByText("Sample captures"));
    // Titles render only once a person opens the samples.
    expect(await within(orbit).findByText("Orbit plan (synthetic)")).toBeTruthy();
  });

  it("offers Undo only for the revision its rule made and moves focus to the status, then to the heading", async () => {
    const onAppliedFocused = vi.fn();
    const onUndo = vi.fn();
    const loadEditedTimeline = vi.fn(() => Promise.resolve(timeline(5, true)));
    const applied = { ruleName: "Title word: Orbit", revision: 5, focus: true };
    const { rerender } = render(
      <OrganizeSection api={organizeApi({ loadEditedTimeline, applied, onAppliedFocused, onUndo })} report={report} />,
    );

    const status = await screen.findByTestId("organize-applied");
    expect(status.textContent).toContain("Rule “Title word: Orbit” applied to all history.");
    await waitFor(() => expect(document.activeElement).toBe(status));
    expect(onAppliedFocused).toHaveBeenCalledTimes(1);

    fireEvent.click(within(status).getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    loadEditedTimeline.mockImplementation(() => Promise.resolve(timeline(6, true)));
    rerender(<OrganizeSection api={organizeApi({ loadEditedTimeline, applied: null, refreshVersion: 1 })} report={report} />);
    expect(screen.queryByTestId("organize-applied")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "How much of this time is organized?" }));

    // Another change since the rule applied, such as a manual edit, hides the offer.
    rerender(
      <OrganizeSection
        api={organizeApi({ loadEditedTimeline, applied: { ...applied, focus: false }, refreshVersion: 2 })}
        report={report}
      />,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByTestId("organize-applied")).toBeNull();
  });

  it("keeps a failed read recoverable with Retry", async () => {
    const loadEditedTimeline = vi
      .fn<OrganizeApi["loadEditedTimeline"]>()
      .mockRejectedValueOnce(new Error("ActivityWatch is offline."))
      .mockResolvedValue(timeline(4, false));
    render(<OrganizeSection api={organizeApi({ loadEditedTimeline })} report={report} />);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("ActivityWatch is offline.");
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Loading the range…")).toBeTruthy();
    expect(await screen.findByTestId("organize-coverage")).toBeTruthy();
    expect(loadEditedTimeline).toHaveBeenCalledTimes(2);
  });

  it("follows the report's project and category filters, and explains that it always uses Edited time", async () => {
    const onlyUnassigned = { ...report, filter: { projectId: "__unassigned__", categoryId: null } } as ReportSummaryResponseV1;
    const { rerender } = render(<OrganizeSection api={organizeApi()} report={onlyUnassigned} />);
    expect((await screen.findByTestId("organize-coverage")).textContent).toContain("0% of 1h active time");

    const observedAtlas = { ...report, basis: "observed", filter: { projectId: "proj-atlas", categoryId: null } } as ReportSummaryResponseV1;
    rerender(<OrganizeSection api={organizeApi()} report={observedAtlas} />);
    expect(await screen.findByText("Everything in this range has a project and a category.")).toBeTruthy();
    expect(screen.getByText(/Turn the largest unassigned groups into rules/).textContent)
      .toContain("Organize always uses Edited time");
  });

  it("hides Undo and pauses group actions while a newer timeline loads", async () => {
    const applied = { ruleName: "Title word: Orbit", revision: 5, focus: false };
    const loadEditedTimeline = vi.fn<OrganizeApi["loadEditedTimeline"]>(() => Promise.resolve(timeline(5, true)));
    const { rerender } = render(<OrganizeSection api={organizeApi({ loadEditedTimeline, applied })} report={report} />);
    expect(await screen.findByTestId("organize-applied")).toBeTruthy();

    // An edit elsewhere bumps the refresh version; until the reread lands, Undo could name the wrong change.
    loadEditedTimeline.mockImplementation(() => new Promise(() => undefined));
    rerender(<OrganizeSection api={organizeApi({ loadEditedTimeline, applied, refreshVersion: 1 })} report={report} />);
    expect(screen.queryByTestId("organize-applied")).toBeNull();
    const orbit = screen.getByRole("listitem", { name: "Orbit" });
    expect((within(orbit).getByRole("button", { name: "Review rule" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("region", { busy: true })).toBeTruthy();
  });

  it("says when everything is organized", async () => {
    const organized = timeline(4, false);
    const spans = organized.edited.spans.filter((item) => item.kind === "active" && item.projectId === "proj-atlas");
    const loadEditedTimeline = vi.fn(() =>
      Promise.resolve({ ...organized, edited: { ...organized.edited, spans } }),
    );
    render(<OrganizeSection api={organizeApi({ loadEditedTimeline })} report={report} />);
    expect(await screen.findByText("Everything in this range has a project and a category.")).toBeTruthy();
    expect(screen.queryAllByTestId("organize-group")).toHaveLength(0);
  });
});

function savedRules(): RulesResponseV1 {
  return {
    contractVersion: 1,
    revision: 3,
    rules: [{
      id: "rule-organize-1",
      name: "Sample: Notebook",
      enabled: true,
      priority: 0,
      matchMode: "all",
      conditions: [{ field: "app", operator: "equals", value: "Notebook" }],
      projectId: null,
      categoryId: "cat-development",
      createdAt: stamp,
      updatedAt: stamp,
    }],
  } as unknown as RulesResponseV1;
}

function renderPanel(options: {
  readonly saved: RulesResponseV1;
  readonly onPreviewRules: React.ComponentProps<typeof RulesPanel>["onPreviewRules"];
  readonly onApplyRules: React.ComponentProps<typeof RulesPanel>["onApplyRules"];
  readonly onInitialDraftApplied: React.ComponentProps<typeof RulesPanel>["onInitialDraftApplied"];
}) {
  return render(
    <RulesPanel
      deviceId="workstation-alpha"
      selectedDate="2026-03-11"
      reportingTimeZone="UTC"
      projects={projects}
      categories={categories}
      isMutating={false}
      isSaving={false}
      rulesRefreshVersion={0}
      onClose={vi.fn()}
      onLoadRules={() => Promise.resolve(options.saved)}
      onPreviewRules={options.onPreviewRules}
      onApplyRules={options.onApplyRules}
      onInitialDraftApplied={options.onInitialDraftApplied}
      initialDraft={{
        id: "rule-organize-1",
        name: "Title word: Orbit",
        enabled: true,
        priority: 0,
        matchMode: "all",
        conditions: [{ field: "title", operator: "contains", value: "Orbit" }],
        projectId: "proj-atlas",
        categoryId: null,
      }}
      initialPreviewDates={{ startDate: "2026-03-09", endDate: "2026-03-15" }}
    />,
  );
}

async function previewAndApply() {
  fireEvent.click(screen.getByRole("button", { name: "Run dry-run preview" }));
  const apply = screen.getByRole("button", { name: "Apply ruleset to all history" });
  await waitFor(() => expect((apply as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(apply);
}

describe("Rule builder prefilled from Organize (#139)", () => {
  it("adds the prepared rule after the saved rules with a unique id, focuses its name and previews the report range", async () => {
    const onPreviewRules = vi.fn(() => new Promise<never>(() => undefined));
    renderPanel({ saved: savedRules(), onPreviewRules, onApplyRules: vi.fn(), onInitialDraftApplied: vi.fn() });

    const prepared = await screen.findByTestId("rule-card-1");
    const name = within(prepared).getByDisplayValue("Title word: Orbit");
    await waitFor(() => expect(document.activeElement).toBe(name));
    expect(within(prepared).getByDisplayValue("Orbit")).toBeTruthy();
    expect(within(screen.getByTestId("rule-card-0")).getByDisplayValue("Sample: Notebook")).toBeTruthy();
    expect((screen.getByLabelText("Preview from") as HTMLInputElement).value).toBe("2026-03-09");
    expect((screen.getByLabelText("Preview to") as HTMLInputElement).value).toBe("2026-03-15");

    fireEvent.click(screen.getByRole("button", { name: "Run dry-run preview" }));
    await waitFor(() => expect(onPreviewRules).toHaveBeenCalledTimes(1));
    const request = (onPreviewRules.mock.calls[0] as unknown as [{ rules: { id: string }[]; query: unknown }])[0];
    expect(request.rules.map((rule) => rule.id)).toEqual(["rule-organize-1", "rule-organize-1-2"]);
    expect(JSON.stringify(request.query)).toContain("2026-03-09");
  });

  it("reports the prepared rule after an apply under its saved name, and not once the person removed it", async () => {
    const saved = savedRules();
    const onPreviewRules = () => Promise.resolve({ ...rulesPreviewFixture, baseRevision: 3 } as never);
    const applyWith = (rules: unknown[]) =>
      vi.fn(() => Promise.resolve({ ok: true as const, response: { ...saved, revision: 4, rules } as unknown as RulesResponseV1 }));
    const renamed = { ...saved.rules[0], id: "rule-organize-1-2", name: "Orbit titles" };
    const onInitialDraftApplied = vi.fn();
    const onApplyRules = applyWith([saved.rules[0], renamed]);
    const { unmount } = renderPanel({ saved, onPreviewRules, onApplyRules, onInitialDraftApplied });
    const name = within(await screen.findByTestId("rule-card-1")).getByDisplayValue("Title word: Orbit");
    fireEvent.change(name, { target: { value: "Orbit titles" } });
    await previewAndApply();
    await waitFor(() => expect(onInitialDraftApplied).toHaveBeenCalledWith({ ruleName: "Orbit titles", revision: 4 }));
    unmount();

    // The saved rule shares the draft's original id, so only the id the prepared rule got counts.
    const removedApply = applyWith([{ ...saved.rules[0], name: "Notebook" }]);
    const removedCallback = vi.fn();
    renderPanel({ saved, onPreviewRules, onApplyRules: removedApply, onInitialDraftApplied: removedCallback });
    const prepared = await screen.findByTestId("rule-card-1");
    fireEvent.click(within(prepared).getByRole("button", { name: "Delete rule Title word: Orbit" }));
    fireEvent.change(within(screen.getByTestId("rule-card-0")).getByDisplayValue("Sample: Notebook"), {
      target: { value: "Notebook" },
    });
    await previewAndApply();
    await waitFor(() => expect(removedApply).toHaveBeenCalledTimes(1));
    expect(removedCallback).not.toHaveBeenCalled();
  });
});

describe("AI names for new projects and categories in Organize (#140)", () => {
  const pending = catalogResultsSchema.parse(catalogFixture.result);
  const accepted = catalogResultsSchema.parse(catalogFixture.accepted);
  const empty: CatalogResults = { ...pending, items: [] };
  const preview = parseAiPacketPreviewResponseV1(previewFixture);

  function namesApi(overrides: Partial<OrganizeNamesApi> = {}): OrganizeNamesApi {
    return {
      demo: false,
      load: vi.fn(() => Promise.resolve({ policy: { policyRevision: 7 } })) as unknown as OrganizeNamesApi["load"],
      preview: vi.fn(() => Promise.resolve(preview)),
      readCatalog: vi.fn(() => Promise.resolve(empty)),
      generateCatalog: vi.fn(() => Promise.resolve(pending)),
      reviewCatalog: vi.fn(() => Promise.resolve(accepted)),
      ...overrides,
    };
  }

  async function sendForNames(names: OrganizeNamesApi) {
    const panel = await screen.findByTestId("organize-names");
    fireEvent.click(within(panel).getByRole("button", { name: "Suggest names" }));
    await within(panel).findByRole("button", { name: "Send and get names" });
    fireEvent.click(within(panel).getByRole("button", { name: "Send and get names" }));
    await waitFor(() => expect(names.generateCatalog).toHaveBeenCalledTimes(1));
    return panel;
  }

  it("previews the grouped packet, sends it only after approval and shows each name on its group", async () => {
    const names = namesApi();
    render(<OrganizeSection api={organizeApi({ names })} report={report} />);

    const panel = await screen.findByTestId("organize-names");
    expect(within(panel).getByRole("heading", { name: "Name new projects and categories" })).toBeTruthy();
    expect(screen.queryByTestId("organize-suggestion")).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "Suggest names" }));
    await within(panel).findByRole("button", { name: "Send and get names" });
    expect(names.preview).toHaveBeenCalledWith({
      feature: "name-catalog", start: report.range.start, end: report.range.end, basis: "edited",
      filter: { projectId: null, categoryId: null }, expectedRevision: 7,
    });
    expect(names.generateCatalog).not.toHaveBeenCalled();
    // Organize lists the Orbit title word group, and the packet carries no title group.
    expect(within(panel).getByText(/^Title word groups weren’t sent\./)).toBeTruthy();

    fireEvent.click(within(panel).getByRole("button", { name: "Send and get names" }));
    await waitFor(() => expect(screen.getAllByTestId("organize-suggestion")).toHaveLength(2));
    expect(names.generateCatalog).toHaveBeenCalledWith({
      deviceId: "workstation-alpha", start: report.range.start, end: report.range.end,
      filter: { projectId: null, categoryId: null },
      approval: { previewId: preview.previewId, packetHash: preview.packetHash, remember: preview.rememberedApprovalActive },
    }, expect.any(AbortSignal));
    const notebook = screen.getByRole("listitem", { name: "Notebook" });
    expect(within(notebook).getByRole("group", { name: "AI suggests a new category: “Planning”" })).toBeTruthy();
    const orbit = screen.getByRole("listitem", { name: "Orbit" });
    expect(within(orbit).getByRole("group", { name: "AI suggests a new project: “Orbit Launch”" })).toBeTruthy();
    expect(within(panel).getByRole("button", { name: "Suggest again" })).toBeTruthy();
    expect(within(panel).getByRole("status").textContent).toBe("2 names to review on the groups below.");
  });

  it("creates the accepted name and opens its rule with the other field the person already chose", async () => {
    const names = namesApi();
    const api = organizeApi({ names });
    render(<OrganizeSection api={api} report={report} />);
    await sendForNames(names);

    const notebook = await screen.findByRole("listitem", { name: "Notebook" });
    chooseOrganization(within(notebook).getByRole("combobox", { name: "Project for Notebook" }), "proj-atlas");
    fireEvent.click(within(notebook).getByRole("button", { name: "Create and review rule" }));

    await waitFor(() => expect(api.onReviewRule).toHaveBeenCalledTimes(1));
    expect(names.reviewCatalog).toHaveBeenCalledWith({
      deviceId: "workstation-alpha", start: report.range.start, end: report.range.end,
      action: "accept", ids: [pending.items[0]?.id],
    });
    expect(api.onReviewRule).toHaveBeenCalledWith({
      startDate: "2026-03-09",
      endDate: "2026-03-15",
      draft: expect.objectContaining({
        name: "App: Notebook",
        conditions: [{ field: "app", operator: "equals", value: "Notebook" }],
        projectId: "proj-atlas",
        categoryId: "cat-planning",
      }) as unknown,
    });
    expect(within(notebook).queryByTestId("organize-suggestion")).toBeNull();
  });

  it("dismisses a name without opening a rule and says it won't come back", async () => {
    const remaining: CatalogResults = { ...pending, items: pending.items.slice(1) };
    const names = namesApi({ reviewCatalog: vi.fn(() => Promise.resolve(remaining)) });
    const api = organizeApi({ names });
    render(<OrganizeSection api={api} report={report} />);
    const panel = await sendForNames(names);

    const notebook = await screen.findByRole("listitem", { name: "Notebook" });
    fireEvent.click(within(notebook).getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(within(notebook).queryByTestId("organize-suggestion")).toBeNull());
    expect(names.reviewCatalog).toHaveBeenCalledWith(expect.objectContaining({ action: "dismiss", ids: [pending.items[0]?.id] }));
    expect(api.onReviewRule).not.toHaveBeenCalled();
    expect(within(panel).getByRole("status").textContent).toBe("Dismissed “Planning”. It won’t come back for this range.");
  });

  it("cancels a preview without sending and explains a disabled provider, an empty answer and a failed run", async () => {
    const names = namesApi();
    const { unmount } = render(<OrganizeSection api={organizeApi({ names })} report={report} />);
    let panel = await screen.findByTestId("organize-names");
    fireEvent.click(within(panel).getByRole("button", { name: "Suggest names" }));
    fireEvent.click(await within(panel).findByRole("button", { name: "Cancel" }));
    expect(within(panel).getByRole("status").textContent).toBe("Cancelled. Nothing was sent.");
    expect(names.generateCatalog).not.toHaveBeenCalled();
    unmount();

    const disabled = namesApi({ readCatalog: vi.fn(() => Promise.resolve({ ...empty, enabled: false })) });
    const second = render(<OrganizeSection api={organizeApi({ names: disabled })} report={report} />);
    panel = await screen.findByTestId("organize-names");
    expect(await within(panel).findByText("Enable a provider in Settings → AI & MCP to get names.")).toBeTruthy();
    expect(within(panel).queryByRole("button")).toBeNull();
    second.unmount();

    const quiet = namesApi({ generateCatalog: vi.fn(() => Promise.resolve(empty)) });
    const third = render(<OrganizeSection api={organizeApi({ names: quiet })} report={report} />);
    panel = await sendForNames(quiet);
    expect((await within(panel).findByRole("status")).textContent)
      .toBe("No new names this time. Existing and dismissed names don’t come back.");
    third.unmount();

    const failed = namesApi({
      generateCatalog: vi.fn(() => Promise.resolve({
        ...empty,
        error: { code: "provider-timeout", message: "The provider took too long.", guidance: "Try again.", providerId: "claude" },
      } as unknown as CatalogResults)),
    });
    render(<OrganizeSection api={organizeApi({ names: failed })} report={report} />);
    panel = await sendForNames(failed);
    expect((await within(panel).findByRole("alert")).textContent).toBe("The provider took too long. Try again.");
  });

  it("sends at once under a remembered approval and says nothing was saved when that send is cancelled", async () => {
    const remembered = { ...preview, rememberedApprovalActive: true };
    let release: (value: CatalogResults) => void = () => undefined;
    const names = namesApi({
      preview: vi.fn(() => Promise.resolve(remembered)),
      generateCatalog: vi.fn(() => new Promise<CatalogResults>((resolve) => { release = resolve; })),
    });
    render(<OrganizeSection api={organizeApi({ names })} report={report} />);
    const panel = await screen.findByTestId("organize-names");
    fireEvent.click(within(panel).getByRole("button", { name: "Suggest names" }));

    await waitFor(() => expect(names.generateCatalog).toHaveBeenCalledTimes(1));
    expect(names.generateCatalog).toHaveBeenCalledWith(
      expect.objectContaining({ approval: { previewId: preview.previewId, packetHash: preview.packetHash, remember: true } }),
      expect.any(AbortSignal),
    );
    expect(within(panel).getByRole("status").textContent).toBe("Asking for names…");
    expect(within(panel).getByRole("button", { name: "Send and get names" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(within(panel).getByRole("button", { name: "Cancel" }));
    expect(within(panel).getByRole("status").textContent).toBe("Cancelled. No names were saved.");
    await act(async () => {
      release(pending);
      await Promise.resolve();
    });
    expect(screen.queryByTestId("organize-suggestion")).toBeNull();
  });

  it("doesn't claim title word groups were left out when the packet sent one", async () => {
    const withTitles = {
      ...preview,
      packet: { ...preview.packet, groups: [{ handle: "g1", kind: "title" as const, label: "Orbit", unassigned: ["project" as const] }] },
    };
    const names = namesApi({ preview: vi.fn(() => Promise.resolve(withTitles)) });
    render(<OrganizeSection api={organizeApi({ names })} report={report} />);
    const panel = await screen.findByTestId("organize-names");
    fireEvent.click(within(panel).getByRole("button", { name: "Suggest names" }));
    await within(panel).findByRole("button", { name: "Send and get names" });
    expect(within(panel).queryByText(/Title word groups weren’t sent/)).toBeNull();
  });

  it("drops the preview and a request in flight when the report range changes", async () => {
    let release: (value: CatalogResults) => void = () => undefined;
    const names = namesApi({ generateCatalog: vi.fn(() => new Promise<CatalogResults>((resolve) => { release = resolve; })) });
    const { rerender } = render(<OrganizeSection api={organizeApi({ names })} report={report} />);
    const panel = await screen.findByTestId("organize-names");
    fireEvent.click(within(panel).getByRole("button", { name: "Suggest names" }));
    fireEvent.click(await within(panel).findByRole("button", { name: "Send and get names" }));
    await waitFor(() => expect(names.generateCatalog).toHaveBeenCalledTimes(1));

    const nextWeek = { ...report, range: { start: "2026-03-16T00:00:00.000Z", end: "2026-03-23T00:00:00.000Z" } } as ReportSummaryResponseV1;
    rerender(<OrganizeSection api={organizeApi({ names })} report={nextWeek} />);
    await waitFor(() => expect(names.readCatalog).toHaveBeenLastCalledWith(
      { deviceId: "workstation-alpha", start: nextWeek.range.start, end: nextWeek.range.end }, expect.any(AbortSignal)));
    await act(async () => {
      release(pending);
      await Promise.resolve();
    });
    const current = await screen.findByTestId("organize-names");
    expect(within(current).queryByRole("status")).toBeNull();
    expect(within(current).queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(screen.queryByTestId("organize-suggestion")).toBeNull();
  });

  it("keeps loading stored names when the filter changes during the first read", async () => {
    let finishRead: (value: CatalogResults) => void = () => undefined;
    const readCatalog = vi.fn<OrganizeNamesApi["readCatalog"]>(() => new Promise<CatalogResults>((resolve) => { finishRead = resolve; }));
    const names = namesApi({ readCatalog });
    const { rerender } = render(<OrganizeSection api={organizeApi({ names })} report={report} />);
    await screen.findByTestId("organize-names");
    const filtered = { ...report, filter: { projectId: "__unassigned__", categoryId: null } } as ReportSummaryResponseV1;
    rerender(<OrganizeSection api={organizeApi({ names })} report={filtered} />);
    await act(async () => {
      finishRead(empty);
      await Promise.resolve();
    });
    expect(readCatalog).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Suggest names" })).not.toBeNull();
  });

  it("keeps new names when a refresh that started earlier finishes later", async () => {
    let finishRefresh: (value: CatalogResults) => void = () => undefined;
    const readCatalog = vi.fn<OrganizeNamesApi["readCatalog"]>()
      .mockResolvedValueOnce(empty)
      .mockImplementationOnce(() => new Promise<CatalogResults>((resolve) => { finishRefresh = resolve; }));
    const names = namesApi({ readCatalog });
    const { rerender } = render(<OrganizeSection api={organizeApi({ names })} report={report} />);
    await screen.findByRole("button", { name: "Suggest names" });
    rerender(<OrganizeSection api={organizeApi({ names, refreshVersion: 1 })} report={report} />);
    await waitFor(() => expect(readCatalog).toHaveBeenCalledTimes(2));

    await sendForNames(names);
    await waitFor(() => expect(screen.getAllByTestId("organize-suggestion")).toHaveLength(2));
    await act(async () => {
      finishRefresh(empty);
      await Promise.resolve();
    });
    expect(screen.getAllByTestId("organize-suggestion")).toHaveLength(2);
  });

  it("leaves Organize unchanged where the AI routes aren't available", async () => {
    render(<OrganizeSection api={organizeApi()} report={report} />);
    await screen.findByTestId("organize-coverage");
    expect(screen.queryByTestId("organize-names")).toBeNull();
  });
});
