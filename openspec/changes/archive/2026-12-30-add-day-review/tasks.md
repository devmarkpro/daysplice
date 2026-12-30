# Tasks

## 1. Local foundation

- [x] 1.1 Set up strict TypeScript, React, Vite and Fastify with development and single-process production commands.
- [x] 1.2 Add Vitest, Playwright, type checks and build checks. Extend npm run check and document the commands.
- [x] 1.3 Define synthetic device, window and idle fixtures including midnight, overlaps and incomplete coverage.

## 2. Reconstruct the day

- [x] 2.1 Implement bucket discovery and validated range reads. Test truncation, edge clipping, authentication, missing watchers and connection failures with a fake upstream.
- [x] 2.2 Restrict the API to local reads and test hostile origins, invalid hosts, payload logging and cache headers.
- [x] 2.3 Implement clipping, idle filtering, grouping and totals. Verify the saved reporting zone survives browser timezone changes. Test every time scenario including 23-hour and 25-hour dates.

## 3. Review experience

- [x] 3.1 Build the device and date controls, time ruler, expandable cards with titles hidden by default, totals, gap labels, empty view and retry action.
- [x] 3.2 Add a labeled demo and verify with Playwright that it works by keyboard without contacting ActivityWatch.
- [x] 3.3 Exercise live mode against the fake upstream, verify read-only traffic and run the complete check suite.
