## ADDED Requirements

### Requirement: Review a busy day on a phone
The workspace SHALL show the selected active total before Day activity, keep the full breakdown reachable and provide secondary controls without permanently displacing the timeline on phones.

#### Scenario: Read a fragmented day
- **WHEN** a person opens a fragmented day at 390 by 844 CSS pixels with default settings and no alerts
- **THEN** the first session starts within the first 320 CSS pixels, the page scrolls without a nested Day scroller and the total leads to the selected breakdown

#### Scenario: Change context from a phone
- **WHEN** a person changes basis, filters the day and opens a longer range from the phone controls
- **THEN** the total follows the selected basis, active filters stay apparent and the destination preserves the filters and basis

#### Scenario: Recognize selected options across views
- **WHEN** a person uses a keyboard to switch options in Day, Reports and a longer range with a saved accent
- **THEN** the selected option uses the same accent treatment in each view and keyboard focus is independently visible
