## ADDED Requirements

### Requirement: Pass-through visits in focus analysis
Focus analysis SHALL treat a visit shorter than the pass-through threshold that links directly to the run it interrupts as part of that run.
Such a visit SHALL NOT count as a distraction or a context change and SHALL NOT end the run.
The threshold SHALL default to one second, accept 0 to 10 seconds, turn off at 0, and appear with the other focus thresholds.

#### Scenario: Flicker between two apps
- **GIVEN** 10 minutes in one app, half a second in a second app and 10 minutes in a third app, all linked
- **WHEN** a person views Focus with the default threshold
- **THEN** one context change is counted and no distraction

#### Scenario: Flicker back into the same app
- **GIVEN** 12 minutes in one app, half a second in another and 12 more minutes in the first, all linked
- **WHEN** a person views Focus with a deep focus threshold of 20 minutes
- **THEN** the first app forms one 24-minute deep focus run

#### Scenario: Threshold turned off
- **WHEN** a person sets the pass-through threshold to 0
- **THEN** every visit counts as it did before this change

### Requirement: Hatch only missing coverage
The focus and category heatmaps SHALL hatch a cell, and show it as Unknown, only when it holds at least one second of Unknown time other than one-millisecond watcher seams.
Tooltips and tables SHALL still show the exact Unknown time.

#### Scenario: A busy hour with watcher seams
- **GIVEN** an hour of active time with a dozen one-millisecond watcher seams and no other Unknown time
- **WHEN** a person views the focus heatmap
- **THEN** the cell shows its score colour without the hatch

#### Scenario: A real gap
- **GIVEN** an hour with a gap of one second or more in watcher coverage
- **WHEN** a person views the focus heatmap
- **THEN** the cell is hatched, and its tooltip shows the exact Unknown time
