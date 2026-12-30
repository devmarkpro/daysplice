# Change: Export the filtered report as CSV (#22)

## Why

Issue #22 asks Daysplice to let people take the current filtered report into a spreadsheet (Excel, Google Sheets, LibreOffice Calc) without exposing private window titles, full query URLs, or saved entry notes, while keeping duration totals reconciled with the report and defending spreadsheets against CSV formula injection.

## What Changes

- **Pure domain CSV exporter (`src/domain/reportCsv.ts`)**:
  - `escapeCsvTextCell`: guards arbitrary text against spreadsheet formula interpretation by prefixing leading `=`, `+`, `-`, `@`, `\t`, `\r`, `\n` (including after leading ASCII whitespace) with `'`, strips NUL characters, and applies strict RFC 4180 quoting (`"` doubled to `""` whenever commas, quotes, CR/LF, or formula guards appear).
  - `serializeReportCsv`: exports a rectangular 21-column RFC 4180 CSV (`\r\n` CRLF, optional UTF-8 BOM `\uFEFF` for clean Unicode import in Excel) directly from the current filtered report:
    - Includes `record_type` (`"interval"` or `"empty"`), `basis` (`"edited"` / `"observed"`), `reporting_time_zone`, `range_start`, `range_end`, `coverage_state` (`"complete"` / `"partial"`), `device_id`, `filter_project`, `filter_category`, plus interval fields (`local_date`, `interval_start`, `interval_end`, `duration_ms`, `duration_minutes`, `duration_formatted`, `activity`, `attribution_kind`, `via_app`, `project`, `category`, `interval_kind`).
    - Exports **only** the filtered `report.intervals` so summing `duration_ms` reconciles to exact `report.totals.filteredActiveMs` (and emits one explicit `record_type = "empty"` metadata row with `duration_ms = 0` when empty so selected basis, timezone, range, and filters remain explicit in empty exports).
    - Omits private window titles, full URLs (query/fragment/path), and saved entry notes completely by construction.
    - Generates a deterministic, sanitized filename (`daysplice-report-<basis>-<startDate>-to-<endDate>.csv`).
- **UI integration (`src/client/reports/ReportsWorkspace.tsx`)**:
  - Adds a keyboard-accessible **`Export CSV`** button to the Reports toolbar (works identically in Live and Demo mode against the currently displayed report) that triggers a UTF-8 CSV download and announces row count, reconciled duration, filename, and privacy/partial-coverage notes via a `role="status"` notice.
- **Tests & docs**: Add comprehensive unit tests (`tests/domain/reportCsv.test.ts` including a strict RFC 4180 parser verifying empty data, Unicode, commas, quotes, multiline labels, formula injection payloads, filter reconciliation, and privacy), UI tests (`tests/client/reportCsv.ui.test.tsx`), Playwright real-download E2E tests (`e2e/reports-csv.spec.ts`), and update `docs/DESIGN.md`.

## Impact

- Affected specs: `openspec/specs/reports/spec.md` (adds Filtered Report CSV Export requirement & scenarios).
- Affected code: `src/domain/reportCsv.ts`, `src/domain/index.ts`, `src/client/reports/ReportsWorkspace.tsx`, `docs/DESIGN.md`, and unit/UI/E2E tests.
- Zero breaking changes to existing API contracts or storage.
