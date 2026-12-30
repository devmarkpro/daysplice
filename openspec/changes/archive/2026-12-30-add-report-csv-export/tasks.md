# Tasks

## 1. Pure domain RFC 4180 CSV serializer & formula guard (#22)

- [x] 1.1 Implement pure `src/domain/reportCsv.ts` (`REPORT_CSV_COLUMNS`, `escapeCsvTextCell`, `buildReportCsvFilename`, `serializeReportCsv`) with OWASP formula-injection guards (including `;`, `\t`, full-width triggers, and Unicode whitespace), RFC 4180 escaping, UTF-8 BOM, empty-report metadata row, and exact duration reconciliation; export from `src/domain/index.ts`.
- [x] 1.2 Write thorough domain unit tests (`tests/domain/reportCsv.test.ts`, sharing `parseRfc4180Csv` in `tests/helpers/reportFixtures.ts`) verifying empty data, filtered row subset & exact `duration_ms` reconciliation, selected basis/timezone/range/filters, formula-injection vectors (`=`, `+`, `-`, `@`, `\t`, `\r`, `\n`, `;=`, Unicode whitespace, full-width `＝`), Unicode (accents, CJK, emoji), commas, double quotes, multiline labels, DST-crossing week filenames, partial coverage, and zero private titles/URLs/notes.

## 2. Reports workspace CSV download integration (#22)

- [x] 2.1 Add `Export CSV` action, runtime duration-reconciliation guard, deferred `URL.revokeObjectURL` Blob download, `webIncompleteRanges` partial-coverage awareness, and report-scoped `role="status"` / `role="alert"` feedback to `src/client/reports/ReportsWorkspace.tsx`.
- [x] 2.2 Add client UI tests (`tests/client/reportCsv.ui.test.tsx`) and Playwright real-download E2E tests (`e2e/reports-csv.spec.ts`) verifying actual downloaded CSV bytes, parsed row count & `duration_ms` sum, stale-notice clearing on filter/basis change, deferred URL revocation, empty filtered reports, formula-like/Unicode/comma/quote/multiline labels, and privacy.

## 3. Visual verification, docs, and review (#22)

- [x] 3.1 Update `docs/DESIGN.md`, pass `npm run check`, complete independent Air review + local CodeRabbit CLI review, resolve all findings, archive the OpenSpec change, and verify green CI + Sonar.
