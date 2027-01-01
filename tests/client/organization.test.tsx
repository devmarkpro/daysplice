// @vitest-environment jsdom
import { chooseOrganization } from "./chooseOrganization.ts";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../../src/client/App.tsx";
import { toMinimalSourceAnchors } from "../../src/client/day-review/TimelineCardList.tsx";
import { UNASSIGNED_FILTER_VALUE } from "../../src/domain/index.ts";
import { createLiveClientTestHarness } from "../helpers/liveClientHarness.ts";

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  cleanup();
  window.history.replaceState(null, "", "/");
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn !== undefined) {
      await fn();
    }
  }
});

async function setupOrganizationApp() {
  const harness = await createLiveClientTestHarness({
    reportingTimeZone: "America/New_York",
  });
  cleanups.push(harness.close);
  return { client: harness.client, repo: harness.repo };
}

describe("Projects, reusable global categories, and captured field overrides UI (#13)", () => {
  it("manages projects & global categories without losing history, reuses Meeting across two projects & unassigned across Day and Week, isolates Edited field overrides from Observed, and persists filters", async () => {
    const { client, repo } = await setupOrganizationApp();

    const firstRender = render(
      <App
        client={client}
        initialMode="live"
        initialDate="2026-03-09"
        initialDeviceId="workstation-alpha"
        initialRangeView="day"
      />,
    );

    // Wait for Day view to load
    await screen.findByRole("button", { name: /Code Studio.*09:00/ });

    // 1. Open Projects & categories panel: verify no client/billing inputs exist, create Atlas & Orbit, rename/recolor/archive & restore
    fireEvent.click(screen.getByRole("button", { name: "Projects & categories" }));
    const orgPanel = await screen.findByTestId("organization-panel");
    expect(orgPanel.textContent).not.toMatch(/client|billing|invoice|rate/i);

    fireEvent.change(screen.getByLabelText("New project name"), { target: { value: "Atlas" } });
    fireEvent.click(screen.getByRole("button", { name: "Add project" }));
    await waitFor(() => {
      expect(within(screen.getByTestId("org-section-projects")).getByText("Atlas")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText("New project name"), { target: { value: "Orbit" } });
    const projColorPicker = within(screen.getByTestId("org-section-projects")).getByRole("group", {
      name: "Color for new project",
    });
    fireEvent.click(within(projColorPicker).getByRole("button", { name: "Indigo" }));
    fireEvent.click(screen.getByRole("button", { name: "Add project" }));
    await waitFor(() => {
      expect(within(screen.getByTestId("org-section-projects")).getByText("Orbit")).toBeInTheDocument();
    });

    // Close panel via Done
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Done" })).toBeEnabled();
    });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByTestId("organization-panel")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "New entry" })).toBeEnabled();
    });

    const atlasId = repo.listOrganization().projects.find((p) => p.name === "Atlas")?.id ?? "";
    const orbitId = repo.listOrganization().projects.find((p) => p.name === "Orbit")?.id ?? "";
    expect(atlasId).not.toBe("");
    expect(orbitId).not.toBe("");

    // 2. Create 3 manual entries sharing global Meeting category (cat-meeting):
    //    - Atlas + Meeting (in Day view via EntryEditorPanel)
    //    - Orbit + Meeting (in Week view via EntryEditorPanel)
    //    - Unassigned + Meeting (in Day view via quick-assign controls)
    fireEvent.click(screen.getByRole("button", { name: "New entry" }));
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "Atlas standup" } });
    fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "07:00" } });
    fireEvent.change(screen.getByLabelText("End time"), { target: { value: "07:15" } });
    const editorPanel = screen.getByTestId("entry-editor-panel");
    chooseOrganization(within(editorPanel).getByLabelText("Project"), atlasId);
    chooseOrganization(within(editorPanel).getByLabelText("Category"), "cat-meeting");
    fireEvent.click(screen.getByRole("button", { name: "Save entry" }));
    await waitFor(() => {
      expect(screen.queryByTestId("entry-editor-panel")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "New entry" })).toBeEnabled();
    });

    // Create Unassigned + Meeting (07:15-07:30)
    fireEvent.click(screen.getByRole("button", { name: "New entry" }));
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "Open townhall" } });
    fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "07:15" } });
    fireEvent.change(screen.getByLabelText("End time"), { target: { value: "07:30" } });
    chooseOrganization(within(screen.getByTestId("entry-editor-panel")).getByLabelText("Category"), "cat-meeting");
    fireEvent.click(screen.getByRole("button", { name: "Save entry" }));
    await waitFor(() => {
      expect(screen.queryByTestId("entry-editor-panel")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "New entry" })).toBeEnabled();
    });

    // 3. Assign a captured span field override on Code Studio 09:00-09:55 in Day view WITHOUT creating a manual entry!
    const manualTotalBefore = screen.getByTestId("edited-manual-total").textContent;
    expect(manualTotalBefore).toBe("30m");

    const codeCardBtn = screen.getByRole("button", { name: /Code Studio.*09:00/ });
    fireEvent.click(codeCardBtn);
    chooseOrganization(screen.getByLabelText(/Project for Code Studio 09:00/), orbitId);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "New entry" })).toBeEnabled();
    });
    chooseOrganization(screen.getByLabelText(/Category for Code Studio 09:00/), "cat-development");
    await waitFor(() => {
      expect(screen.getByTestId("sidebar-categories-card")).toHaveTextContent("Development");
      expect(screen.getByTestId("edited-manual-total")).toHaveTextContent("30m");
      expect(repo.listDeviceState("workstation-alpha").entries).toHaveLength(2);
      expect(repo.listDeviceState("workstation-alpha").fieldOverrides).toHaveLength(1);
    });

    // Verify Observed view does NOT show the manual field override!
    fireEvent.click(screen.getByRole("button", { name: "Observed" }));
    expect(screen.queryByTestId("org-override-badge")).not.toBeInTheDocument();
    expect(screen.getByTestId("sidebar-categories-card")).toHaveTextContent("Unassigned");
    expect(screen.getByTestId("sidebar-categories-card")).not.toHaveTextContent("Development");

    // Switch back to Edited -> override & category color are still present!
    fireEvent.click(screen.getByRole("button", { name: "Edited" }));
    expect(await screen.findByTestId("org-override-badge")).toBeInTheDocument();
    expect(screen.getByTestId("sidebar-categories-card")).toHaveTextContent("Development");

    // 4. Switch to Week view, create Orbit + Meeting on Tue, and verify inline Inspector assignment!
    fireEvent.click(screen.getByRole("button", { name: "Week" }));
    await screen.findByTestId("week-timeline-grid");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "New entry" })).toBeEnabled();
    });

    fireEvent.click(screen.getByRole("button", { name: "New entry" }));
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "Orbit kickoff" } });
    fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2026-03-10" } });
    fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "07:00" } });
    fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2026-03-10" } });
    fireEvent.change(screen.getByLabelText("End time"), { target: { value: "07:15" } });
    const weekEditor = screen.getByTestId("entry-editor-panel");
    chooseOrganization(within(weekEditor).getByLabelText("Project"), orbitId);
    chooseOrganization(within(weekEditor).getByLabelText("Category"), "cat-meeting");
    fireEvent.click(screen.getByRole("button", { name: "Save entry" }));
    await waitFor(() => {
      expect(screen.queryByTestId("entry-editor-panel")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Projects & categories" })).toBeEnabled();
    });

    // All three entries share the same global Meeting category ID across Atlas, Orbit, and Unassigned!
    const allEntries = repo.listDeviceState("workstation-alpha").entries;
    expect(allEntries).toHaveLength(3);
    expect(allEntries.every((e) => e.categoryId === "cat-meeting")).toBe(true);
    expect(allEntries.map((e) => e.projectId).sort()).toEqual([atlasId, orbitId, null].sort());

    // 5. Rename & archive Atlas -> historical entry on Monday shows "Atlas Core (Archived)"!
    fireEvent.click(screen.getByRole("button", { name: "Projects & categories" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit Atlas" }));
    fireEvent.change(screen.getByLabelText("Rename Atlas"), { target: { value: "Atlas Core" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Archive Atlas Core" })).toBeEnabled();
    });
    fireEvent.click(screen.getByRole("button", { name: "Archive Atlas Core" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Show archived projects \(1\)/ })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    // Verify archived historical block still shows "Atlas Core (Archived)" and Meeting!
    expect(
      screen.getByRole("button", { name: /Atlas standup.*Meeting.*Atlas Core \(Archived\)/ }),
    ).toBeInTheDocument();

    // 6. Filter by Meeting category -> matching active duration across Week is 45m, persisted in URL!
    chooseOrganization(screen.getByLabelText("Filter by category"), "cat-meeting");
    expect(screen.getByTestId("organization-filter-summary")).toHaveTextContent("45m");
    expect(window.location.search).toContain("category=cat-meeting");

    // Simulate reload (unmount + remount reading URL search params) -> filter persists cleanly!
    firstRender.unmount();
    render(
      <App
        client={client}
        initialMode="live"
        initialDate="2026-03-09"
        initialDeviceId="workstation-alpha"
        initialRangeView="week"
      />,
    );
    await screen.findByTestId("week-timeline-grid");
    expect(screen.getByLabelText("Filter by category")).toHaveAttribute("data-value", "cat-meeting");
    expect(screen.getByTestId("organization-filter-summary")).toHaveTextContent("45m");

    // Reset captured override to automatic from Week Inspector
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    const monCode = screen.getByRole("button", {
      name: /Mon, Mar 9 09:00 – 09:55, Code Studio.*Development.*Orbit/,
    });
    fireEvent.click(monCode);
    fireEvent.click(screen.getByRole("button", { name: "Reset to automatic" }));
    await waitFor(() => {
      expect(repo.listDeviceState("workstation-alpha").fieldOverrides).toHaveLength(0);
    });
  });

  it("preserves captured assignments in Move / adjust editor, keeps collapsed notes hidden in Week Edit/Split, bounds >64 anchors, handles OrganizationPanel Escape + focus restoration, reconciles stale filter on Undo, and restores archived categories", async () => {
    const { client, repo } = await setupOrganizationApp();
    const proj = repo.createProject({ name: "Atlas", color: "teal" }).project;
    expect(proj).toBeDefined();
    if (!proj) {
      return;
    }

    // Seed an entry with a secret note on Monday 07:00-07:30
    repo.createEntry({
      deviceId: "workstation-alpha",
      label: "Private sync",
      note: "CONFIDENTIAL-WEEK-NOTE-771",
      start: "2026-03-09T11:00:00.000Z",
      end: "2026-03-09T11:30:00.000Z",
      projectId: proj.id,
      categoryId: "cat-meeting",
    });
    // Override captured Code Studio 09:00-09:55 with Atlas + Development
    repo.setSpanFieldOverride({
      deviceId: "workstation-alpha",
      start: "2026-03-09T13:00:00.000Z",
      end: "2026-03-09T13:55:00.000Z",
      project: { mode: "manual", value: proj.id },
      category: { mode: "manual", value: "cat-development" },
    });

    // 1. Dense 65-source-event span bounds cleanly to 64 anchors preserving start & end events!
    const denseSources = Array.from({ length: 65 }, (_, idx) => ({
      eventId: `win:${String(idx + 1)}`,
      bucketId: "aw-watcher-window_workstation-alpha",
      app: "Code Studio",
      title: `Tab ${String(idx + 1)}`,
      start: new Date(Date.parse("2026-03-09T13:00:00.000Z") + idx * 1000).toISOString(),
      end: new Date(Date.parse("2026-03-09T13:00:00.000Z") + (idx + 1) * 1000).toISOString(),
      durationMs: 1000,
      originalStart: new Date(Date.parse("2026-03-09T13:00:00.000Z") + idx * 1000).toISOString(),
      originalEnd: new Date(Date.parse("2026-03-09T13:00:00.000Z") + (idx + 1) * 1000).toISOString(),
      continuesBefore: false,
      continuesAfter: false,
    }));
    const boundedAnchors = toMinimalSourceAnchors(denseSources);
    expect(boundedAnchors).toHaveLength(64);
    expect(boundedAnchors[0]?.eventId).toBe("win:1");
    expect(boundedAnchors[63]?.eventId).toBe("win:65");

    render(
      <App
        client={client}
        initialMode="live"
        initialDate="2026-03-09"
        initialDeviceId="workstation-alpha"
        initialRangeView="week"
      />,
    );
    await screen.findByTestId("week-timeline-grid");

    // 2. Week Edit AND Split MUST keep collapsed saved note absent from the DOM until revealed!
    const privateBlock = screen.getByRole("button", { name: /Private sync/ });
    fireEvent.click(privateBlock);
    expect(document.body.textContent).not.toContain("CONFIDENTIAL-WEEK-NOTE-771");

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(await screen.findByTestId("entry-editor-panel")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("CONFIDENTIAL-WEEK-NOTE-771");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByTestId("entry-editor-panel")).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Split" }));
    expect(await screen.findByTestId("entry-editor-panel")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("CONFIDENTIAL-WEEK-NOTE-771");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByTestId("entry-editor-panel")).not.toBeInTheDocument();
    });

    // 3. Move / adjust on categorized captured Code Studio 09:00-09:55 preserves Atlas + Development!
    const monCode = screen.getByRole("button", {
      name: /Mon, Mar 9 09:00 – 09:55, Code Studio.*Development.*Atlas/,
    });
    fireEvent.click(monCode);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const correctEditor = await screen.findByTestId("entry-editor-panel");
    expect(within(correctEditor).getByLabelText("Project")).toHaveAttribute("data-value", proj.id);
    expect(within(correctEditor).getByLabelText("Category")).toHaveAttribute("data-value", "cat-development");
    fireEvent.change(within(correctEditor).getByLabelText("Start date"), {
      target: { value: "2026-03-14" },
    });
    fireEvent.change(within(correctEditor).getByLabelText("End date"), {
      target: { value: "2026-03-14" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save entry" }));
    await waitFor(() => {
      const correction = repo
        .listDeviceState("workstation-alpha")
        .entries.find((e) => e.kind === "correction");
      expect(correction?.projectId).toBe(proj.id);
      expect(correction?.categoryId).toBe("cat-development");
      expect(screen.getByRole("button", { name: "Projects & categories" })).toBeEnabled();
    });

    // 4. Overnight captured continuation assignment from Week Inspector applies across BOTH days (Tue 23:55 - Wed 00:10)!
    const tueOvernight = screen.getByRole("button", {
      name: /Tue, Mar 10 23:55 – 24:00, Code Studio.*continues into next day/,
    });
    fireEvent.click(tueOvernight);
    chooseOrganization(screen.getByLabelText(/Category for Code Studio \(Tue, Mar 10 23:55/), "cat-research");
    await waitFor(() => {
      expect(
        screen.getByRole("button", {
          name: /Wed, Mar 11 00:00 – 00:10, Code Studio.*Research.*continues from previous day/,
        }),
      ).toBeInTheDocument();
    });

    // 5. OrganizationPanel: Escape in inline rename cancels rename WITHOUT closing panel; Escape on panel closes AND restores focus!
    //    Also test category recolor + archive + restore + stale filter reconciliation on Undo!
    const orgTrigger = screen.getByRole("button", { name: "Projects & categories" });
    fireEvent.click(orgTrigger);
    await screen.findByTestId("organization-panel");

    fireEvent.click(screen.getByRole("button", { name: "Edit Study" }));
    const renameStudy = screen.getByLabelText("Rename Study");
    fireEvent.keyDown(renameStudy, { key: "Escape" });
    // Inline rename closed, OrganizationPanel STILL open!
    expect(screen.queryByLabelText("Rename Study")).not.toBeInTheDocument();
    expect(screen.getByTestId("organization-panel")).toBeInTheDocument();

    // Recolor + archive + restore Study category
    fireEvent.click(screen.getByRole("button", { name: "Edit Study" }));
    const studyColorPicker = screen.getByRole("group", { name: "Color for Study" });
    fireEvent.click(within(studyColorPicker).getByRole("button", { name: "Mint" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(repo.listOrganization().categories.find((c) => c.id === "cat-study")?.color).toBe(
        "mint",
      );
      expect(screen.getByRole("button", { name: "Archive Study" })).toBeEnabled();
    });
    fireEvent.click(screen.getByRole("button", { name: "Archive Study" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Show archived categories \(1\)/ })).toBeEnabled();
    });
    fireEvent.click(screen.getByRole("button", { name: /Show archived categories \(1\)/ }));
    fireEvent.click(screen.getByRole("button", { name: "Restore Study" }));
    await waitFor(() => {
      expect(repo.listOrganization().categories.find((c) => c.id === "cat-study")?.archivedAt).toBeNull();
      expect(screen.getByLabelText("New project name")).toBeEnabled();
    });

    // Create a temporary project, close panel with Escape -> focus returns to Projects & categories button!
    fireEvent.change(screen.getByLabelText("New project name"), { target: { value: "TempProj" } });
    fireEvent.click(screen.getByRole("button", { name: "Add project" }));
    await waitFor(() => {
      expect(repo.listOrganization().projects.some((p) => p.name === "TempProj")).toBe(true);
      // The repository acknowledges the write before React clears the saved draft.
      expect(screen.getByLabelText("New project name")).toHaveValue("");
      expect(screen.getByRole("button", { name: "Done" })).toBeEnabled();
    });
    const tempId = repo.listOrganization().projects.find((p) => p.name === "TempProj")?.id ?? "";

    const panelSection = screen.getByTestId("organization-panel");
    fireEvent.keyDown(panelSection, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("organization-panel")).not.toBeInTheDocument();
      expect(document.activeElement).toBe(orgTrigger);
    });

    // Filter by TempProj -> Undo creation of TempProj -> stale filter reconciles cleanly back to All projects!
    chooseOrganization(screen.getByLabelText("Filter by project"), tempId);
    expect(screen.getByLabelText("Filter by project")).toHaveAttribute("data-value", tempId);
    expect(window.location.search).toContain(`project=${tempId}`);

    fireEvent.click(screen.getByRole("button", { name: "Undo last edit" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Filter by project")).toHaveAttribute("data-value", "");
      expect(window.location.search).not.toContain(`project=${tempId}`);
    });

    // Verify Unassigned project filter persists cleanly across Week -> Day switch!
    chooseOrganization(screen.getByLabelText("Filter by project"), UNASSIGNED_FILTER_VALUE);
    fireEvent.click(screen.getByRole("button", { name: "Day" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Filter by project")).toHaveAttribute("data-value", UNASSIGNED_FILTER_VALUE);
      expect(screen.getByTestId("organization-filter-summary")).toBeInTheDocument();
    });
  });
});

describe("shared colors in the catalog (#136)", () => {
  it("points out categories that share a color, fixes one in a click and undoes it", async () => {
    const { client, repo } = await setupOrganizationApp();
    render(
      <App
        client={client}
        initialMode="live"
        initialDate="2026-03-09"
        initialDeviceId="workstation-alpha"
        initialRangeView="day"
      />,
    );
    await screen.findByRole("button", { name: /Code Studio.*09:00/ });
    fireEvent.click(screen.getByRole("button", { name: "Projects & categories" }));
    const categories = within(await screen.findByTestId("organization-panel")).getByTestId("org-section-categories");
    const meetingColor = repo.listOrganization().categories.find((category) => category.id === "cat-meeting")?.color;
    expect(meetingColor).toBe("rose");

    // The swatch already used by Meeting says so, so a person can avoid it when picking by hand.
    const newColors = within(categories).getByRole("group", { name: "Color for new category" });
    const roseSwatch = within(newColors).getByRole("button", { name: /^Rose, used by / });
    expect(roseSwatch).toHaveAccessibleName(expect.stringContaining("Meeting"));
    expect(roseSwatch).toHaveAttribute("data-in-use", "true");

    fireEvent.change(screen.getByLabelText("New category name"), { target: { value: "Planning" } });
    fireEvent.click(roseSwatch);
    fireEvent.click(screen.getByRole("button", { name: "Add category" }));
    await waitFor(() => {
      expect(within(categories).getAllByTestId("categories-shared-color")).toHaveLength(2);
    });
    expect(within(categories).getByText("Same color as Meeting")).toBeInTheDocument();
    expect(within(categories).getByText("Same color as Planning")).toBeInTheDocument();

    expect(within(categories).getByRole("button", { name: /^Use \w+ for Meeting$/ })).toBeInTheDocument();
    const fix = within(categories).getByRole("button", { name: /^Use \w+ for Planning$/ });
    fireEvent.click(fix);
    await waitFor(() => {
      expect(within(categories).queryAllByTestId("categories-shared-color")).toHaveLength(0);
    });
    // The fix button is gone, so focus moves to the same row instead of the page.
    await waitFor(() => {
      expect(within(categories).getByRole("button", { name: "Edit Planning" })).toHaveFocus();
    });
    const recolored = repo.listOrganization().categories.find((category) => category.name === "Planning")?.color;
    expect(recolored).not.toBe("rose");
    expect(repo.listOrganization().categories.find((category) => category.id === "cat-meeting")?.color).toBe("rose");

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Done" })).toBeEnabled();
    });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo last edit" }));
    await waitFor(() => {
      expect(repo.listOrganization().categories.find((category) => category.name === "Planning")?.color).toBe("rose");
    });
  });

  it("ignores projects when marking categories and does not flag an item's own color while editing it", async () => {
    const { client } = await setupOrganizationApp();
    render(
      <App
        client={client}
        initialMode="live"
        initialDate="2026-03-09"
        initialDeviceId="workstation-alpha"
        initialRangeView="day"
      />,
    );
    await screen.findByRole("button", { name: /Code Studio.*09:00/ });
    fireEvent.click(screen.getByRole("button", { name: "Projects & categories" }));
    const panel = await screen.findByTestId("organization-panel");
    const projects = within(panel).getByTestId("org-section-projects");
    const categories = within(panel).getByTestId("org-section-categories");

    // A Rose project next to the Rose Meeting category is not a shared color.
    fireEvent.change(screen.getByLabelText("New project name"), { target: { value: "Atlas" } });
    fireEvent.click(within(within(projects).getByRole("group", { name: "Color for new project" })).getByRole("button", { name: "Rose" }));
    fireEvent.click(screen.getByRole("button", { name: "Add project" }));
    await waitFor(() => {
      expect(within(projects).getByText("Atlas")).toBeInTheDocument();
    });
    expect(within(panel).queryAllByTestId("categories-shared-color")).toHaveLength(0);
    expect(within(panel).queryAllByTestId("projects-shared-color")).toHaveLength(0);
    const categorySwatches = within(categories).getByRole("group", { name: "Color for new category" });
    expect(within(categorySwatches).getByRole("button", { name: /^Rose, used by Meeting$/ })).toBeInTheDocument();

    // While editing Meeting, its own Rose swatch is not "used by" anyone else.
    await waitFor(() => {
      expect(within(categories).getByRole("button", { name: "Edit Meeting" })).toBeEnabled();
    });
    fireEvent.click(within(categories).getByRole("button", { name: "Edit Meeting" }));
    const editSwatches = within(categories).getByRole("group", { name: "Color for Meeting" });
    const ownSwatch = within(editSwatches).getByRole("button", { name: "Rose" });
    expect(ownSwatch).toHaveAttribute("aria-pressed", "true");
    expect(ownSwatch).not.toHaveAttribute("data-in-use");
  });

  it("suggests an unused color for a new category", async () => {
    const { client, repo } = await setupOrganizationApp();
    render(
      <App
        client={client}
        initialMode="live"
        initialDate="2026-03-09"
        initialDeviceId="workstation-alpha"
        initialRangeView="day"
      />,
    );
    await screen.findByRole("button", { name: /Code Studio.*09:00/ });
    fireEvent.click(screen.getByRole("button", { name: "Projects & categories" }));
    const categories = within(await screen.findByTestId("organization-panel")).getByTestId("org-section-categories");

    const inUse = new Set(repo.listOrganization().categories.filter((c) => c.archivedAt === null).map((c) => c.color));
    fireEvent.change(screen.getByLabelText("New category name"), { target: { value: "Leadership" } });
    const suggested = within(within(categories).getByRole("group", { name: "Color for new category" }))
      .getAllByRole("button")
      .find((swatch) => swatch.getAttribute("aria-pressed") === "true");
    expect(suggested).toBeDefined();
    expect(suggested).not.toHaveAttribute("data-in-use");
    expect(inUse.size).toBeLessThan(9);
  });
});
