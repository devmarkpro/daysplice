## ADDED Requirements

### Requirement: Pass-through visits in focus analysis
Focus analysis SHALL treat a group of linked visits that are each, and together, shorter than the pass-through threshold as part of the run they interrupt, including visits to apps that aren't scored.
Such a group SHALL NOT count as a distraction or a context change and SHALL NOT end the run.
A visit to a category tagged as Distraction SHALL still count whatever its length.

#### Scenario: Flicker between two apps
- **GIVEN** 10 minutes in one app, half a second in a second app and 10 minutes in a third app, all linked
- **WHEN** a person views Focus with the default threshold
- **THEN** one context change is counted and no distraction

#### Scenario: Flicker back into the same app
- **GIVEN** 12 minutes in one app, half a second in another and 12 more minutes in the first, all linked
- **WHEN** a person views Focus with a deep focus threshold of 20 minutes
- **THEN** the first app forms one 24-minute deep focus run

#### Scenario: Flicker through an unassigned app
- **GIVEN** 12 minutes in a Development app, half a second in an unassigned app and 12 more minutes in the Development app, all linked
- **WHEN** a person views Focus grouped by category with a deep focus threshold of 20 minutes
- **THEN** one 24-minute deep focus run is counted, and the unassigned half second isn't scored

#### Scenario: A long chain of short visits
- **GIVEN** four linked visits of 600 ms each to two other apps between two runs of one app
- **WHEN** a person views Focus with the default threshold
- **THEN** the visits count as brief visits, because together they last longer than the threshold

### Requirement: Window flicker threshold
The pass-through threshold SHALL default to one second, accept 0 to 10 seconds, turn off at 0, and appear with the other focus thresholds under **Labels, thresholds & examples**.

#### Scenario: Threshold turned off
- **WHEN** a person sets the pass-through threshold to 0
- **THEN** every visit counts as it did before this change, and the settings summary says flicker is counted

### Requirement: Hatch only missing coverage
The focus and category heatmaps SHALL hatch a cell only when it holds at least one second of Unknown time other than one-millisecond watcher seams, and the daily focus summary SHALL use the same rule for a partial day.
Cell status, tooltips, tables and totals SHALL still show the exact Unknown time.

#### Scenario: A busy hour with watcher seams
- **GIVEN** an hour of active time with a dozen one-millisecond watcher seams and no other Unknown time
- **WHEN** a person views the focus heatmap
- **THEN** the cell shows its score colour without the hatch

#### Scenario: A real gap
- **GIVEN** an hour with a gap of one second or more in watcher coverage
- **WHEN** a person views the focus heatmap
- **THEN** the cell is hatched, and its tooltip shows the exact Unknown time
