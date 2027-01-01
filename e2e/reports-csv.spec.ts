import { chooseOrganization } from "./organization-picker.ts";
import fs from "node:fs";
import { expect, test } from "@playwright/test";
import { createStandardWebBuckets, startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { parseRfc4180Csv } from "../tests/helpers/reportFixtures.ts";
import {
  assertZeroOverflowAtWidths,
  putRulesetWithSession,
  startBuiltLoopbackServer,
} from "./server.ts";

test("filtered report CSV export end-to-end: real browser download, basis/zone/range metadata, filter scoping, exact duration reconciliation, formula guard, Unicode/comma/quote/multiline escaping, privacy, and empty export (#22)", async ({
  page,
}) => {
  const fakeAw = await startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: createStandardWebBuckets("work-mac"),
    eventsByBucket: {
      "aw-watcher-window_work-mac": [
        { id: 1, timestamp: "2026-03-09T09:00:00.000Z", duration: 1800, data: { app: "Google Chrome", title: "SECRET_BROWSER_TITLE" } },
        { id: 2, timestamp: "2026-03-09T10:00:00.000Z", duration: 3600, data: { app: "Code Studio", title: "Excluded code title" } },
      ],
      "aw-watcher-afk_work-mac": [
        { id: 10, timestamp: "2026-03-09T09:00:00.000Z", duration: 1800, data: { status: "not-afk" } },
        { id: 11, timestamp: "2026-03-09T10:00:00.000Z", duration: 3600, data: { status: "not-afk" } },
      ],
      "aw-watcher-web-chrome_work-mac": [
        { id: 20, timestamp: "2026-03-09T09:00:00.000Z", duration: 1800, data: { url: "https://docs.example.test/secret/doc?token=SUPER_SECRET#hash" } },
      ],
    },
  });

  try {
    const server = await startBuiltLoopbackServer({
      activityWatchUrl: fakeAw.url,
      reportingTimeZone: "UTC",
    });

    try {
      await page.goto(`${server.baseUrl}/?date=2026-03-09&device=work-mac`);
      await expect(page.getByTestId("observed-active-total")).toHaveText("1h 30m");

      // Create Unicode/comma/quote project + rules + formula/multiline manual entry with private note
      const sessionRes = await page.request.get(`${server.baseUrl}/api/v1/session`);
      const { csrfToken } = (await sessionRes.json()) as { readonly csrfToken: string };
      const projRes = await page.request.post(`${server.baseUrl}/api/v1/edits/projects`, {
        headers: { Origin: server.baseUrl, "x-daysplice-csrf": csrfToken },
        data: { name: `Café "Alpha", 東京`, color: "teal" },
      });
      expect(projRes.status()).toBe(201);
      const projJson = (await projRes.json()) as {
        readonly revision: number;
        readonly project: { readonly id: string; readonly name: string };
      };
      const projId = projJson.project.id;

      await putRulesetWithSession(
        page,
        server.baseUrl,
        [
          {
            id: "csv-site",
            name: "Site",
            enabled: true,
            priority: 0,
            matchMode: "all",
            conditions: [{ field: "site", operator: "equals", value: "docs.example.test" }],
            projectId: projId,
            categoryId: "cat-research",
          },
        ],
        projJson.revision,
      );

      const entryRes = await page.request.post(`${server.baseUrl}/api/v1/edits/entries`, {
        headers: { Origin: server.baseUrl, "x-daysplice-csrf": csrfToken },
        data: {
          deviceId: "work-mac",
          start: "2026-03-09T11:00:00.000Z",
          end: "2026-03-09T11:15:00.000Z",
          label: `=SUM(1+1), "Sync"\nLine 2 🚀`,
          note: "CONFIDENTIAL_NOTE_HIDDEN",
          projectId: projId,
          categoryId: "cat-meeting",
        },
      });
      expect(entryRes.status()).toBe(201);

      // Navigate to Reports and filter strictly to the Unicode project (45m = 30m site + 15m manual; 1h Code Studio excluded!)
      await page.getByRole("button", { name: "Reports", exact: true }).click();
      await chooseOrganization(page.getByLabel("Filter by project"), projJson.project.name);
      await expect(page.getByTestId("report-filtered-active-total")).toHaveText("45m");

      // 1) Download filtered CSV and inspect real bytes on disk!
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Export CSV" }).click(),
      ]);
      expect(download.suggestedFilename()).toBe("daysplice-report-edited-2026-03-09-to-2026-03-15.csv");
      const downloadPath = await download.path();
      expect(downloadPath).not.toBeNull();
      const rawCsv = fs.readFileSync(downloadPath ?? "", "utf8");

      // Parse actual downloaded CSV rows: verify exact row count (2) & exact numeric duration_ms sum (2700000 = 45m)!
      expect(rawCsv.startsWith("\uFEFF")).toBe(true);
      const parsedRows = parseRfc4180Csv(rawCsv);
      expect(parsedRows).toHaveLength(3); // header + 2 filtered interval rows
      const header = parsedRows[0] ?? [];
      const durCol = header.indexOf("duration_ms");
      const actCol = header.indexOf("activity");
      const dataRows = parsedRows.slice(1);
      expect(dataRows.reduce((acc, r) => acc + Number(r[durCol]), 0)).toBe(2_700_000);
      expect(dataRows.map((r) => r[actCol])).toEqual([
        "docs.example.test",
        `'=SUM(1+1), "Sync"\nLine 2 🚀`,
      ]);
      expect(rawCsv).toContain("edited,UTC,2026-03-09T00:00:00.000Z,2026-03-16T00:00:00.000Z");
      expect(rawCsv).toContain(`"Café ""Alpha"", 東京"`);
      expect(rawCsv).toContain("docs.example.test,site,Google Chrome");
      // Excluded interval & private details NEVER appear in the CSV
      expect(rawCsv).not.toContain("Code Studio");
      expect(rawCsv).not.toContain("SECRET_BROWSER_TITLE");
      expect(rawCsv).not.toContain("SUPER_SECRET");
      expect(rawCsv).not.toContain("CONFIDENTIAL_NOTE_HIDDEN");
      await expect(page.getByTestId("report-csv-notice")).toContainText("Exported 2 filtered rows (45m)");

      // 2) Filter to Study category (0 matching rows) -> stale notice clears, download empty CSV preserving metadata + 0 duration!
      await chooseOrganization(page.getByLabel("Filter by category"), "Study");
      await expect(page.getByTestId("report-filtered-active-total")).toHaveText("0m");
      await expect(page.getByTestId("report-csv-notice")).toHaveCount(0);

      const [emptyDownload] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Export CSV" }).click(),
      ]);
      const emptyPath = await emptyDownload.path();
      const emptyCsv = fs.readFileSync(emptyPath ?? "", "utf8");
      const parsedEmpty = parseRfc4180Csv(emptyCsv);
      expect(parsedEmpty).toHaveLength(2);
      expect(parsedEmpty[1]?.[0]).toBe("empty");
      expect(Number(parsedEmpty[1]?.[durCol])).toBe(0);
      expect(emptyCsv).toContain("empty,edited,UTC,2026-03-09T00:00:00.000Z,2026-03-16T00:00:00.000Z");
      await expect(page.getByTestId("report-csv-notice")).toContainText("Exported empty filtered report");

      // 3) Check responsive toolbar with Export CSV at 1440 / 1024 / 390px
      await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
    } finally {
      expect(await server.stop()).toBe(0);
    }
  } finally {
    await fakeAw.close();
  }
});
