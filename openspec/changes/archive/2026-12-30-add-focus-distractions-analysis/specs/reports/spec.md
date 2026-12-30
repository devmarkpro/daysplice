## ADDED Requirements

### Requirement: Transparent user-defined focus labels, thresholds, and counting examples
The Reports workspace SHALL specify and expose local-only user-editable focus score band labels, category role labels (`focus`, `neutral`, `distraction`), transition thresholds (`briefSwitchMaxMinutes`, `idleBreakMinMinutes`, `focusRunMinMinutes`, `contextBasis`), and worked counting examples that explicitly separate sustained context changes from distractions without inferring distraction from same-context or uncategorized app switches or implying good/bad work through category colors.

#### Scenario: Customizing local focus labels, distraction categories, and thresholds updates counts transparently and reversibly
- **WHEN** a person edits focus band labels (including multi-word labels with spaces), thresholds (including multi-digit values), context grouping (`Category`, `Category + Project`, or opt-in `App / site`), or category roles in `Reports`, or activates `Reset defaults`
- **THEN** settings remain strictly local to the current exploration session without mutating saved edits, ActivityWatch evidence, or Timeline Undo history; raw input drafts remain intact while typing and out-of-range or blank values normalize safely on blur; private titles/URLs/notes stay omitted; same-context and default uncategorized app switches produce zero transitions; brief switches and user-labeled distraction entries count as distractions rather than sustained context changes; brief or sustained returns to the anchor context are not double-counted; and idle breaks or Unknown spans reset continuity without counting transitions

### Requirement: Labeled focus heatmap, daily comparison lines, traceable summaries, and transition inspection
The Reports workspace SHALL pair an aligned day-by-time focus heatmap on a separate blue-to-orange scale with a centered labeled midpoint against daily straight-line comparison charts for context changes and distractions, interactive traceable summaries grounded strictly in displayed values, keyboard-accessible table equivalents, explicit Unknown coverage and active-filter visibility, and inspection of the exact transitions and supporting intervals behind every count.

#### Scenario: Inspecting focus heatmap bins, Unknown coverage, and daily comparison lines without bridging missing observations
- **WHEN** a person views the Focus & interruptions section for a range containing steady focus runs, brief switches, sustained context changes, idle gaps, empty days, and Unknown coverage
- **THEN** the focus heatmap aligns to the same local days, timezone, and synchronized `60m`/`30m` bin size as the category heatmap using a blue-to-orange scale with centered midpoint `50` and diagonal hatch on Unknown bins, the daily comparison chart draws non-negative straight lines (`connectNulls: false`) in distinct non-ramp colors plotting `0` on empty days and leaving gaps across missing-observation days, and traceable summaries cite only displayed metrics with direct inspect actions

#### Scenario: Inspecting counted transitions behind a cell or day and opening supporting intervals in Day view
- **WHEN** a person selects a focus heatmap bin, a day on the daily comparison chart, or a row in the accessible focus/daily table, inspects the counted transitions behind the numbers, activates `Open in Day view`, and later activates `← Back to report`
- **THEN** the transitions inspector lists every counted context change and distraction with exact timestamp, reason, and from→to contexts without leaking raw window titles, URLs, or notes, opens the supporting interval in Day view, and restores the local focus settings, bin size, and selected day or bin on return
