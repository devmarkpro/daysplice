## ADDED Requirements

### Requirement: Privacy-safe, formula-guarded CSV export of the filtered report
The Reports workspace SHALL export the currently filtered report as an RFC 4180 UTF-8 CSV including selected basis, reporting timezone, range, coverage state, and active filters, exporting only filtered rows whose durations reconcile exactly with the report, guarding arbitrary text against spreadsheet formula interpretation, and omitting private window titles, full URLs, and saved entry notes by default.

#### Scenario: Exporting filtered rows with exact duration reconciliation, formula guards, and privacy
- **WHEN** a person activates `Export CSV` on a filtered report containing categorized apps, foreground websites, manual entries with notes, formula-like labels (`=`, `+`, `-`, `@`, leading whitespace/tab), Unicode text, commas, double quotes, and multiline labels
- **THEN** the downloaded UTF-8 CSV includes the selected basis, reporting timezone, range, and active filters, exports only the filtered intervals whose `duration_ms` column sums to exact `filteredActiveMs`, prefixes dangerous formula triggers with `'`, escapes commas/quotes/newlines per RFC 4180, preserves Unicode accurately, and omits private window titles, query/fragment URLs, and saved entry notes

#### Scenario: Exporting an empty filtered report preserves metadata and zero duration
- **WHEN** a person activates `Export CSV` when zero intervals match the active report range or filters
- **THEN** the downloaded CSV remains valid RFC 4180 with the header row and an explicit `empty` metadata row containing the selected basis, reporting timezone, range, active filters, and `0` duration while showing accessible status feedback
