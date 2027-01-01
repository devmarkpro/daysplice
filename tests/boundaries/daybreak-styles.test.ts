import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const clientRoot = path.resolve("src/client");
const shared = path.join(clientRoot, "ui");
const controls = fs.readdirSync(shared, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".module.css"));

// Check the shared layer, not the palette definitions or fixed design references.
describe("shared Daybreak controls", () => {
  it.each(controls)("uses semantic colors, spacing and typography in %s", (file) => {
    const css = fs.readFileSync(path.join(shared, file), "utf8");
    expect(css).not.toMatch(/#[\da-f]{3,8}\b|\b(?:rgb|hsl)a?\(/i);
    expect(css).not.toMatch(/\b(?:font-size|font-family|gap|padding(?:-[a-z]+)?)\s*:\s*\d+(?:px|rem)\b/);
  });

  it.each(["day-review/DayReview", "horizons/HorizonRollupFoundation", "reports/ReportsWorkspace"])(
    "composes the same segmented control in %s", (view) => {
      const css = fs.readFileSync(path.join(clientRoot, `${view}.module.css`), "utf8");
      expect(css).toMatch(/composes:\s*control from ["']\.\.\/ui\/SegmentedControl\.module\.css["']/);
      expect(css).not.toMatch(/\.modeSwitch\s+button\[aria-(?:pressed|selected)=/);
    },
  );
});
