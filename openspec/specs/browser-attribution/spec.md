# browser-attribution Specification

## Purpose

Optionally attribute confirmed active foreground browser intervals on a device to sanitized websites using read-only ActivityWatch `web.tab.current` buckets across operating systems and browser profiles without double counting, while falling back cleanly to browser app attribution whenever web evidence is unavailable, private, or non-web.

## Requirements

### Requirement: Attribute active foreground browser intervals to websites without double counting
The service and domain engine SHALL optionally read device-scoped ActivityWatch `web.tab.current` buckets across supported browsers, operating systems, and profiles, intersect web events only with confirmed active time for a matching foreground browser on the same device, resolve overlapping tabs and duplicates deterministically, and replace the corresponding browser app attribution with the attributed website without changing total active time.

#### Scenario: Matching foreground browser replaces app attribution without double counting
- **WHEN** confirmed active time on a device includes foreground browser windows alongside matching-browser web watcher events (including overlapping tabs, duplicate events, and multi-profile buckets) as well as background tabs from another browser, non-browser apps, and idle periods
- **THEN** only confirmed active slices with a matching foreground browser and device are attributed to the winning website, overlapping tabs and duplicates never double-count total active milliseconds, background browser tabs and idle intervals are ignored, and attribution summaries replace the browser app duration with each attributed site for covered intervals

### Requirement: Fall back to browser app time and enforce URL data minimization
The adapter and domain engine SHALL strip URL credentials, query strings, and fragments by default before matching or preview, discard URLs from private/incognito sessions, never infer missing URLs from window titles, and fall back cleanly to browser app attribution whenever web watchers or valid web URLs are unavailable.

#### Scenario: Missing watchers, private sessions, non-web URLs, and query/fragment stripping
- **WHEN** web watcher buckets are missing, a browser tab event is marked incognito/private, a URL is missing or uses a non-web scheme (`about:`, `chrome:`, `file:`, extensions), or a web URL includes credentials, query strings, or fragments
- **THEN** private, missing, and non-web intervals fall back to the browser app name without inferring any URL from window titles, an active incognito tab suppresses stale overlapping non-private tabs without exposing its URL, all emitted URLs omit credentials, queries, and fragments, and sanitized URLs stay hidden in the UI until explicitly expanded
