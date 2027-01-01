import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const clientRoot = path.resolve("src/client");
const styles = fs.readdirSync(clientRoot, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".module.css"))
  .map((file) => ({
    name: file.split(path.sep).join("/"),
    css: fs.readFileSync(path.join(clientRoot, file), "utf8"),
  }));
const controls = styles.filter(({ name }) => name.startsWith("ui/") || name === "design/ControlGallery.module.css");

// Check the shared layer, not the palette definitions or fixed design references.
describe("shared Daybreak controls", () => {
  it.each(controls)("uses semantic colors, spacing and typography in $name", ({ css }) => {
    expect(css).not.toMatch(/#[\da-f]{3,8}\b|\b(?:rgb|hsl)a?\(/i);
    expect(css).not.toMatch(/\b(?:font-size|font-family|gap|padding(?:-[a-z]+)?)\s*:\s*\d+(?:px|rem)\b/);
  });

  const switches = styles.filter(({ css }) => /\.modeSwitch\b/.test(css));
  it("keeps the review, horizon, report, settings, and AI switches in the shared set", () => {
    expect(switches.map(({ name }) => name)).toEqual(expect.arrayContaining([
      "day-review/DayReview.module.css", "horizons/HorizonRollupFoundation.module.css",
      "reports/ReportsWorkspace.module.css", "settings/SettingsView.module.css",
      "ai/AiProvidersSection.module.css",
    ]));
  });
  it.each(switches)("composes the same segmented control in $name", ({ css }) => {
    expect(css).toMatch(/\.modeSwitch\s*\{\s*composes:\s*control from ["'](?:\.\.\/)+ui\/SegmentedControl\.module\.css["']/);
    expect(css).not.toMatch(/\.modeSwitch\s+button\[aria-(?:pressed|selected)=/);
  });
});
