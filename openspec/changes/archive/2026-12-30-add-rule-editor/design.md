# Design: Visual rule editor with live validation and dry-run preview

## Key Decisions

1. **Inline workspace panel matching `OrganizationPanel` conventions**
   - `Rules` button sits alongside `Projects & categories` in the main toolbar (`aria-expanded`, restoring keyboard focus on close or Escape). Opening `Rules` closes `Projects & categories` or `EntryEditorPanel` cleanly so only one inline editor panel occupies the slot above the timeline.
   - Dark-surface visual language reuses `--ds-surface-slate`, `--ds-bg-ink`, `--ds-edge-strong`, `--ds-divider-quiet`, `--ds-accent-apricot`, and `--ds-status-error`, keeping narrow 390px layouts single-column and horizontally scroll-free.

2. **Live pure validation and instant sample matcher**
   - Every draft edit runs `validateAssignmentRuleset(draftRules, { projects, categories })` synchronously in memory, attaching structured issues directly to the matching rule card and condition row so invalid domains, disallowed URL `?`/`#` characters, excessive glob wildcards, empty names/patterns, or missing assignment targets show inline feedback immediately.
   - A compact **Sample match tester** evaluates `evaluateAssignmentRules(draftRules, sampleInput)` on every edit, showing the winning rule and matched conditions for Project and Category independently before running a range dry-run.

3. **Accessible rule order controls**
   - Each rule exposes explicit **Move up** (`↑`) and **Move down** (`↓`) buttons with descriptive accessible labels (`Move "<name>" up to priority N` / `Move "<name>" down to priority N`) that re-index `priority` (`0..length-1`) deterministically without requiring drag-and-drop.

4. **Strict preview-before-apply and stale-preview protection**
   - The preview scope selector offers **Selected day**, **Selected week**, or **Custom dates** (computing a half-open `[start, end)` range in `reportingTimeZone`), paired with an explicit notice: *"Preview dates limit the dry-run sample only. Applying updates the live ruleset for all history and future activity. Undo restores the previous revision while preserving manual overrides."*
   - Clicking **Run dry-run preview** calls `POST /api/v1/edits/rules/preview`, which uses `getRepositoryForRead()` exclusively (zero persistence, zero revision increment).
   - The UI stores the serialized draft fingerprint (`previewedDraftKey`) alongside `preview.baseRevision`. Any subsequent edit to the draft invalidates freshness (`hasFreshPreview === false`) and disables **Apply ruleset to all history** until a fresh dry-run preview runs.
   - Clicking **Apply ruleset to all history** calls `PUT /api/v1/edits/rules` with `expectedRevision: preview.baseRevision`. If the server returns `409 revision-conflict` (another edit changed state after preview), the panel displays a clear stale-preview alert, clears `preview`, and requires a fresh dry-run preview before applying.

5. **Block-level explanation and resuming automatic assignment**
   - Expanded Day cards and the Week Selected Interval Inspector show `AssignmentExplanationDetails` (winning rule & pattern or manual override + overridden rule name) together with `Reset to automatic` and clear copy explaining how to resume automatic rule classification for overridden fields.
