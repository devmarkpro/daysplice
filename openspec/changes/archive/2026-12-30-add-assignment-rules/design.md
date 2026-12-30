# Design: Deterministic assignment rules and match explanations

## Specification of Fields, Operators, Normalization, and Invalid-Input Handling

### Supported fields (ActivityWatch-inspired)
| Field | Evidence source | Example captured value | Missing behavior |
| --- | --- | --- | --- |
| `app` | `aw-watcher-window` `data.app` | `"Code Studio"`, `"Google Chrome"`, `"msedge.exe"` | Empty string never matches |
| `title` | `aw-watcher-window` `data.title` | `"Atlas - interval-partitioner.ts"`, `"Sprint Planning - Calendar"` | Empty string never matches |
| `site` | Optional `web.tab.current` normalized host (`#14`) | `"docs.example.test"`, `"localhost:8080"` | Absent (`undefined`) on non-browser, private/incognito, missing watcher, or non-web URL -> never matches |
| `url` | Optional `web.tab.current` sanitized `scheme://host/path` (`#14`) | `"https://docs.example.test/api/guide"` | Absent (`undefined`) -> never matches; never inferred from `title` |

### Bounded, predictable operators (zero backtracking regex)
| Operator | Applicable fields | Semantics | ActivityWatch-inspired example |
| --- | --- | --- | --- |
| `equals` | `app`, `title`, `site`, `url` | Exact normalized string equality | `app equals "Code Studio"` -> Category `Development` |
| `contains` | `app`, `title`, `site`, `url` | Linear substring match (`String.prototype.includes`) | `title contains "Atlas -"` -> Project `Atlas` |
| `starts-with` | `app`, `title`, `site`, `url` | Normalized prefix match | `url starts-with "https://docs.example.test/api/"` -> Category `Research` |
| `ends-with` | `app`, `title`, `site`, `url` | Normalized suffix match (inspects trailing bounded window on inputs exceeding 4,096 chars) | `title ends-with ".test.ts"` -> Category `Development` |
| `domain-matches` | `site`, `url` | Exact normalized hostname or dot-bounded subdomain match (ignoring optional `:port` on candidate host); never matches partial label suffixes (`notexample.test` fails `example.test`) | `site domain-matches "example.test"` matches `docs.example.test` & `example.test` |
| `glob` | `app`, `title`, `site`, `url` | Iterative two-pointer wildcard match (`*` = 0+ chars, `?` = 1 char) on the bounded normalized prefix (up to 4,096 chars), capped at 8 wildcards after collapsing consecutive `*`, worst-case O(\|text\| × \|pattern\|) with zero exponential regex backtracking | `title glob "Orbit - *Review*"` -> Project `Orbit`, Category `Code review` |

### Normalization and bounds
- Unicode NFC normalization (`normalize("NFC")`) on both patterns and candidate inputs.
- Trim leading/trailing whitespace on both patterns and candidate inputs; for `app` and `title`, collapse ASCII control/tab/newline runs (`\r`, `\n`, `\t`) to single spaces consistently on both patterns and candidate values.
- Case-insensitive by default (`caseSensitive: false`); `caseSensitive: true` is permitted on `app`, `title`, and `url`. `site` and `domain-matches` are always lowercased.
- `equals`, `contains`, `starts-with`, and `glob` evaluate the normalized prefix bounded at `MAX_RULE_INPUT_LENGTH = 4096` UTF-16 code units (surrogate-safe); `ends-with` evaluates the trailing 4,096-character window.
- Deterministic bounds preventing memory or CPU spikes on pathological inputs:
  - `MAX_RULESET_RULES = 200`
  - `MAX_CONDITIONS_PER_RULE = 10`
  - `MAX_RULE_NAME_LENGTH = 120`
  - `MAX_RULE_PATTERN_LENGTH = 256`
  - `MAX_RULE_INPUT_LENGTH = 4096` (UTF-16 surrogate-safe bounding)
  - `MAX_GLOB_WILDCARDS = 8` (after collapsing consecutive `*` to `*`)
  - `MAX_EXPLANATION_REASON_LENGTH = 512` (safely inside the 1,024-character wire cap)

### Invalid-input handling
`validateAssignmentRuleset(rules, catalog)` returns structured `{ valid, issues }` without throwing on user input:
- `empty-name` / `name-too-long`
- `duplicate-rule-id` (checked after trimming)
- `too-many-rules` (> 200)
- `empty-conditions` / `too-many-conditions` (> 10)
- `empty-pattern` / `pattern-too-long` (> 256)
- `invalid-operator-for-field` (`domain-matches` used on `app` or `title`)
- `url-query-or-fragment-forbidden` (`#` in any `url` condition value, or `?` in non-`glob` `url` operators, since captured URLs are stripped before matching while `?` acts as a single-character wildcard in `glob`)
- `invalid-domain-pattern` (malformed hostname or contains scheme/path/spaces/`?`/`#`/`@` in `domain-matches`)
- `too-many-glob-wildcards` (> 8 `*`/`?` wildcards in `glob` after collapsing consecutive `*`)
- `case-sensitive-unsupported` (`caseSensitive: true` on `site` or `domain-matches`)
- `missing-assignment-target` (both `projectId` and `categoryId` are `null`)
- `unknown-project` / `unknown-category` (ID not present in current catalog, when catalog is supplied)

## Independent Per-Field Precedence & Match Explanations
1. Sort rules deterministically by `(priority ASC, id ASC)`. Disabled rules (`enabled === false`) are skipped.
2. Precompile each enabled rule once (`compileAssignmentRuleset`) into normalized matchers so repeated evaluation over a dense week executes in microseconds with zero redundant allocations.
3. For each elementary confirmed-active slice `(app, title, site, url)`:
   - Evaluate enabled rules in order.
   - **Project**: first matching enabled rule with `rule.projectId !== null` wins (`projectSource: "rule"`, `projectRuleId: rule.id`, explanation lists winning rule + matched conditions). If none matches, `projectId: null`, `projectSource: "unassigned"`, reason `"No enabled rule matched"`.
   - **Category**: independently takes the first matching enabled rule with `rule.categoryId !== null`. A rule setting only `projectId` does NOT block a later rule from setting `categoryId`, and vice versa.
4. **Edited precedence**: `reconstructEditedTimeline` applies manual `SpanFieldOverride` independently per field FIRST (`source: "manual"`), preserving the underlying automatic rule result for the non-overridden field and noting any overridden rule in the manual explanation (`overriddenRuleId`, `overriddenRuleName`).
5. **Same-app card splitting**: `reconstructObservedTimeline` coalesces adjacent active slices only when `app`, `site`, `projectId`, `categoryId`, `projectRuleId`, and `categoryRuleId` all match. Same-app intervals split automatically when effective project or category changes.
6. **Privacy-safe explanations**: `MatchedConditionReason` records `{ field, operator, pattern, summary }` using only the rule's own pattern (never echoing raw private window titles or URLs into collapsed surfaces).

## Storage, Read-Only Preview, and Revision Safety
- SQLite migration v3 (`003_assignment_rules`) creates `assignment_rules` (with pre-migration verified backup via existing migration runner) storing ordered JSON conditions and target IDs.
- `RevisionSnapshot` adds optional `beforeRules` / `afterRules` so `replaceRules` (operation `"replace-rules"`) records one atomic revision and `undo` restores the previous ruleset while leaving saved entries, hidden spans, and manual field overrides intact.
- `POST /api/v1/edits/rules/preview` uses `getRepositoryForRead()` exclusively (never `getRepositoryForWrite()`), runs `previewAssignmentRuleset` in memory over the requested device and range, returns validation issues, `baseRevision`, aggregate counts, manual-override conflicts, per-rule match counts, and before/after examples, and guarantees zero disk writes or revision increments.
- `PUT /api/v1/edits/rules` validates against current catalog using `z.strictObject`, requires `expectedRevision` (`409 revision-conflict` on stale preview), and commits atomically (appending `"replace-rules"` to the pre-1.0 `editOperationV1Schema` revision log for unified undo).
