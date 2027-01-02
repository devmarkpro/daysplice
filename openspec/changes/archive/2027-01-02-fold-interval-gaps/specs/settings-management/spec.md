## ADDED Requirements

### Requirement: Set how short a gap folds in Intervals
The app settings SHALL include `review.foldGapsUnderSeconds`, a whole number from 0 to 60 that defaults to 1, where 0 folds nothing.
The Settings view, `PATCH /api/v1/settings` and `daysplice config get`, `set` and `unset` SHALL read and change it, a value outside the range SHALL be refused with a clear message, and Demo SHALL keep a change in memory.

#### Scenario: Change the limit in Settings
- **GIVEN** the default of 1 second
- **WHEN** a person sets **Fold Unknown gaps shorter than** to 10 seconds in Settings and opens **Intervals**
- **THEN** the setting is saved to `config.json` and Unknown gaps without window data under 10 seconds are folded

#### Scenario: Change the limit from the CLI
- **WHEN** a person runs `daysplice config set review.foldGapsUnderSeconds 0` and then `daysplice config get review.foldGapsUnderSeconds --json`
- **THEN** the value reads 0, and **Intervals** folds nothing

#### Scenario: Refuse a value outside the range
- **WHEN** a person sets the limit to 61 or to 2.5
- **THEN** the change is refused with a message naming the range of whole seconds from 0 to 60, and the saved value stays the same
