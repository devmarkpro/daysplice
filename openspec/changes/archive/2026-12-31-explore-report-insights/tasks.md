## 1. Calculations

- [x] 1.1 Test day positions through DST, filtered coverage and exact durations.
- [x] 1.2 Verify medians, gaps, sample counts and prior-period boundaries.

## 2. Workspace

- [x] 2.1 Verify ribbon navigation, rhythm details and tabular alternatives.
- [x] 2.2 Verify comparison reads, missing history, drill-down and mobile layout.
- [x] 2.3 Run repository checks and inspect the synthetic demo.

## Verification

`tests/domain/reportInsights.test.ts` checks repeated hours, adjacent switches, quartiles, missing scores, calendar bounds, duration deltas and cumulative time.
`e2e/report-insights.spec.ts` checks the sequence and focus scenarios with keyboard navigation, both comparison outcomes, restored selections, isolated demo mode and failed reads.
`e2e/review-workspace.spec.ts` verifies the Insights jump and both theme redraws.
The synthetic desktop examples are in `docs/images/report-insights.webp`.
