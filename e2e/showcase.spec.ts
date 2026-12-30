import { expect, test, type Page } from "@playwright/test";
import { startBuiltLoopbackServer } from "./server.ts";

let server: Awaited<ReturnType<typeof startBuiltLoopbackServer>>;
test.beforeAll(async () => { server = await startBuiltLoopbackServer(); });
test.afterAll(async () => { expect(await server.stop()).toBe(0); });

let unexpected: string[];
test.beforeEach(async ({ page }) => {
  unexpected = [];
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin === server.baseUrl && (url.pathname === "/design" || url.pathname.startsWith("/assets/"))) {
      await route.continue();
    } else {
      unexpected.push(url.pathname);
      await route.abort();
    }
  });
  page.on("pageerror", error => unexpected.push(error.message));
  await page.goto(server.baseUrl + "/design");
  await expect(page.getByText("Synthetic data")).toBeVisible();
});
test.afterEach(() => { expect(unexpected).toEqual([]); });

function controls(page: Page) {
  return {
    state: page.getByRole("combobox", { name: "Example state" }),
    filter: page.getByRole("combobox", { name: "Category filter" }),
    timeline: page.getByRole("region", { name: "Timeline", exact: true }),
    details: page.getByRole("region", { name: "Selected interval" }),
    day: page.getByRole("button", { name: "Day", exact: true }),
    week: page.getByRole("button", { name: "Week", exact: true }),
    planning: page.getByRole("button", { name: /Weekly planning/ }),
    atlas: page.getByRole("button", { name: /Atlas timeline/ }),
  };
}

test("open a clean example and reload without API traffic or window titles", async ({ page }) => {
  const { atlas, planning } = controls(page);
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await expect(page.getByRole("heading", { name: "Monday, March 9, 2026" })).toBeVisible();
    await expect(page.getByText("Studio Workstation")).toBeVisible();
    await expect(page.getByText("America/New_York")).toBeVisible();
    await expect(atlas).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("body")).not.toContainText(/Private note|interval-partitioner|\(synthetic\)/);
    await planning.click();
  }
});

test("inspect a dense day across views", async ({ page }) => {
  const { planning, details, day, week } = controls(page);
  await planning.click();
  const color = await planning.getByText("Meeting").evaluate(el => getComputedStyle(el).color);
  for (const view of [day, week, day]) {
    await view.click();
    await expect(planning).toHaveAttribute("aria-pressed", "true");
    await expect(details).toContainText("08:30 – 09:00");
    await expect(details).toContainText("30m");
    await expect(page.getByText("6h 20m", { exact: true })).toBeVisible();
    await expect(planning.getByText("Meeting")).toHaveCSS("color", color);
    const legend = page.getByRole("table", { name: "Observed time by category" });
    await expect(legend.getByRole("button", { name: "Meeting" }).locator("span")).toHaveCSS("background-color", color);
  }
});

test("identify gaps in partial coverage across views", async ({ page }) => {
  const { state, day, week, timeline, details } = controls(page);
  await state.selectOption("Partial coverage");
  for (const view of [day, week]) {
    await view.click();
    await expect(details).toContainText("Unassigned");
    await expect(page.getByText("6h 20m", { exact: true })).toBeVisible();
    const idle = timeline.getByRole("group", { name: "Monday 13:15 – 13:25, Idle" });
    const unknown = timeline.getByRole("group", { name: "Monday 13:25 – 13:30, Unknown" });
    await expect(idle.getByText("Idle")).toBeVisible();
    await expect(unknown).toHaveCSS("background-image", /repeating-linear-gradient/);
    await expect(unknown.getByText("Unknown")).toBeVisible();
    await expect(timeline.getByRole("button", { name: /Notebook, Unassigned/ })).toBeVisible();
  }
});

test("inspect midnight and sparse activity", async ({ page }) => {
  const { state, week, day, details } = controls(page);
  await state.selectOption("Midnight");
  await expect(details).toContainText("continues Wednesday");
  await expect(details.getByText("23:55 – 24:00")).toBeVisible();
  await expect(details.getByText("5m")).toBeVisible();
  await page.getByRole("button", { name: "Next day" }).click();
  await expect(details).toContainText("from Tuesday");
  await expect(details.getByText("00:00 – 00:10")).toBeVisible();
  await expect(details.getByText("10m")).toBeVisible();
  await state.selectOption("Sparse");
  for (const view of [week, day]) {
    await view.click();
    await expect(page.getByRole("complementary")).toContainText("Sat, Mar 14");
    await expect(page.getByRole("complementary")).toContainText("45m");
    await expect(details).toContainText("Weekend reading");
  }
});

test("select a block and filter by category with the keyboard", async ({ page }) => {
  const { timeline, planning, atlas, filter, week, details } = controls(page);
  await timeline.focus();
  await page.keyboard.press("Tab");
  await expect(planning).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(atlas).toBeFocused();
  await expect(atlas).toHaveCSS("outline-style", "solid");
  await expect(planning).toHaveCSS("border-top-width", "2px");
  await expect(planning.locator(":scope > span[aria-hidden=true]")).toHaveCount(2);
  await expect(details).toContainText("Resize handles are a preview");
  await filter.focus();
  await page.keyboard.press("d");
  await expect(filter).toHaveValue("development");
  await expect(atlas).toContainText("✓");
  await week.press("Space");
  await expect(filter).toHaveValue("development");
  await expect(planning).toHaveAttribute("aria-pressed", "true");
  await filter.press("a");
  await expect(filter).toHaveValue("");
  await expect(timeline).not.toContainText("✓");
});

test("compare loading, empty and offline and retry locally", async ({ page }) => {
  const { state, atlas } = controls(page);
  const status = page.getByRole("status");
  await state.selectOption("Loading");
  await expect(status).toContainText("Loading activity");
  await state.selectOption("Empty");
  await expect(status).toContainText("No events for Sunday, March 15");
  await state.selectOption("Offline");
  await expect(status).toContainText("Couldn’t connect");
  await page.getByRole("button", { name: "Retry" }).press("Enter");
  await expect(atlas).toHaveAttribute("aria-pressed", "true");
});

for (const width of [1440, 1024, 390, 720, 512, 195]) {
  test(`navigate a narrow layout at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const { day, week, timeline, filter, atlas } = controls(page);
    for (const view of [day, week]) {
      await view.click();
      await expect(filter).toBeInViewport();
      await expect(atlas).toBeInViewport();
      const long = timeline.getByText(/Keyboard accessibility across/);
      expect(await long.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
    const label = timeline.getByText("09:00", { exact: true });
    const before = await label.boundingBox();
    await timeline.evaluate(el => { el.scrollLeft = el.scrollWidth; });
    expect((await label.boundingBox())?.x).toBe(before?.x);
    await expect(timeline.getByRole("button", { name: /Sunday/ })).toBeInViewport();
  });
}

test("returning to each view preserves its scroll position until the selection changes", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const { timeline, day, week, state } = controls(page);
  const position = () => timeline.evaluate(el => [el.scrollLeft, el.scrollTop]);
  await timeline.evaluate(el => el.scrollTo(0, 420));
  await week.click();
  await timeline.evaluate(el => el.scrollTo(150, 500));
  await day.click();
  expect(await position()).toEqual([0, 420]);
  await week.click();
  expect(await position()).toEqual([150, 500]);
  await state.selectOption("Midnight");
  await day.click();
  await expect(timeline.getByRole("button", { name: /continues Wednesday/ })).toBeInViewport();
});

test("tabbing reveals partially visible dates in Week", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 450 });
  const { week, timeline } = controls(page);
  await week.click();
  await timeline.focus();
  for (const date of ["Monday", "Tuesday", "Wednesday"]) {
    await page.keyboard.press("Tab");
    const header = timeline.getByRole("button", { name: new RegExp(`^${date}, March`) });
    await expect(header).toBeFocused();
    await expect(header).toBeInViewport({ ratio: 1 });
  }
});

test("inspect contrast and motion with and without a category filter", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { timeline, planning, atlas, filter } = controls(page);
  await planning.press("Enter");
  await page.keyboard.press("Tab");
  await expect(atlas).toBeFocused();
  await expect(atlas).toHaveCSS("transition-duration", "0s");
  for (const value of ["", "development"]) {
    if (value) await filter.selectOption(value);
    const problems = await timeline.evaluate(root => {
      function luminance(rgb: string) {
        const [r, g, b] = Array.from(rgb.matchAll(/\d+/g), match => {
          const v = Number(match[0]) / 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * Number(r) + 0.7152 * Number(g) + 0.0722 * Number(b);
      }
      const failures: string[] = [];
      function check(fg: string, bg: string, minimum: number) {
        const a = luminance(fg);
        const b = luminance(bg);
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        if (!(ratio >= minimum)) failures.push(`${fg} on ${bg} = ${ratio}`);
      }
      const ink = getComputedStyle(root).backgroundColor;
      for (const block of root.querySelectorAll("button, [data-kind]")) {
        const style = getComputedStyle(block);
        const fill = style.backgroundColor === "rgba(0, 0, 0, 0)" ? ink : style.backgroundColor;
        check(style.borderTopColor, fill, 3);
        check(style.borderTopColor, ink, 3);
        if (block.matches(":focus-visible")) check(style.outlineColor, ink, 3);
        for (const text of block.querySelectorAll("strong, span")) {
          check(getComputedStyle(text).color, fill, 4.5);
        }
      }
      return failures;
    });
    expect(problems).toEqual([]);
  }
});

for (const width of [1440, 1024, 390]) {
  for (const mode of ["Day", "Week"] as const) {
    test(`reference ${mode} at ${width}px`, async ({ page }) => {
      test.skip(process.env["DAYSPLICE_VISUAL"] !== "1", "Run in the pinned linux/amd64 container (docs/DESIGN.md)");
      expect([process.platform, process.arch]).toEqual(["linux", "x64"]);
      await page.setViewportSize({ width, height: 900 });
      if (mode === "Week") await controls(page).week.click();
      await page.mouse.move(0, 0);
      await expect(controls(page).atlas).toHaveAttribute("aria-pressed", "true");
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveScreenshot(`${mode.toLowerCase()}-${width}.png`, { fullPage: true });
    });
  }
}
