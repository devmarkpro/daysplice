## ADDED Requirements

### Requirement: Explore sequence, focus rhythm and period change
Reports SHALL show ordered day ribbons, a focus rhythm summary and an optional previous-period comparison using the selected basis, device, time zone and filters, with keyboard-accessible tables and interval details.

#### Scenario: Inspect the sequence within an hour
- **WHEN** a person changes the ribbon color key and inspects a local day
- **THEN** individual active intervals retain their positions, idle and unknown remain distinct, and the person can open the matching interval in Day

#### Scenario: Read the focus rhythm
- **WHEN** a person examines the same clock bin across days
- **THEN** only scored bins contribute to the median, quartiles and sample count, gaps remain disconnected and the selected day can be compared to those samples

#### Scenario: Compare like periods
- **WHEN** a person requests a comparison
- **THEN** the previous equal number of local calendar days uses a separate bounded read and shows changes in recorded time without inventing a percentage from a zero baseline

#### Scenario: No comparable history
- **WHEN** the previous range is missing, fails to load or exceeds the read limit
- **THEN** the current report remains usable and the comparison explains why it is unavailable
