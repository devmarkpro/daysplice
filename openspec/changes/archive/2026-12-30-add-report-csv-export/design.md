# Design: Filtered report CSV export (#22)

## 1. Pure domain RFC 4180 serializer & formula-injection guard (`src/domain/reportCsv.ts`)

- **Rectangular spreadsheet schema (21 columns, CRLF `\r\n`, UTF-8 BOM `\uFEFF` by default)**:
  `record_type,basis,reporting_time_zone,range_start,range_end,coverage_state,device_id,filter_project,filter_category,local_date,interval_start,interval_end,duration_ms,duration_minutes,duration_formatted,activity,attribution_kind,via_app,project,category,interval_kind`
  - Every `interval` row carries the exact selected `basis`, `reporting_time_zone`, `range_start`, `range_end`, `coverage_state` (`"partial"` when truncated, `incompleteRanges.length > 0`, or `webIncompleteRanges.length > 0`, else `"complete"`), `device_id`, and human-readable `filter_project` / `filter_category` (`"All"`, `"Unassigned"`, or resolved organization label including `(Archived)`).
  - `duration_ms` is the exact integer reconciliation column (`SUM(duration_ms) === report.totals.filteredActiveMs` to the exact millisecond, verified at runtime before downloading); `duration_minutes` (2 decimals) and `duration_formatted` are display conveniences.
  - When `report.intervals` is empty, `serializeReportCsv` emits one explicit `record_type = "empty"` row carrying the exact `basis`, `reporting_time_zone`, `range_start`, `range_end`, `coverage_state`, `device_id`, `filter_project`, `filter_category`, `duration_ms = 0`, `duration_minutes = 0.00`, `duration_formatted = 0m`, and `activity = No matching intervals` so empty spreadsheets remain self-describing and still sum to `0`.
- **Formula-injection defense (`escapeCsvTextCell`)**:
  - Removes NUL bytes (`\0`).
  - Matches `/^[\s\u00A0\u200B\uFEFF]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20\t\r\n]/` on every text cell and prefixes `'`, neutralizing Excel/LibreOffice/Google Sheets formula triggers (including full-width equivalents and ASCII/Unicode whitespace-padded formulas).
  - Quotes any cell containing `,`, `"`, `;`, `\t`, `\r`, `\n`, or a formula guard prefix per RFC 4180 (doubling internal `"` to `""`, and quoting `;` to prevent EU-locale Excel column splitting on strings such as `x;=1+1`), preserving Unicode (accents, CJK, emoji) and multiline labels faithfully.
- **Privacy by construction**:
  - Accepts only `ReportSourceInterval[]` (which omits window titles, raw query/fragment URLs, and saved entry notes) and never exports private detail fields.
- **Sanitized filename (`buildReportCsvFilename`)**:
  - Produces `daysplice-report-<basis>-<startDate>-to-<endDate>.csv` (or `daysplice-report-<basis>-<startDate>.csv` for single-day ranges) using local dates in `reportingTimeZone` with strict ASCII slug sanitization.

## 2. Read-only UI download & status feedback (`ReportsWorkspace.tsx`)

- **Direct export of the displayed snapshot**: Clicking **`Export CSV`** in `ReportsWorkspace` serializes the currently rendered `ReportSummaryResponseV1` via `serializeReportCsv`, verifies `csv.totalDurationMs === report.totals.filteredActiveMs`, downloads via `Blob` + temporary `<a download>`, and defers `URL.revokeObjectURL` (`30s`) so Safari and Firefox finish reading the Blob cleanly. Works identically in Live and Demo modes with zero server writes (re-exporting after a completed edit or Undo refresh reflects the updated revision).
- **Accessible status & failure handling**: Binds the `role="status"` / `role="alert"` notice to the exported `report` reference so stale notices disappear automatically whenever range, basis, device, or filters change.
