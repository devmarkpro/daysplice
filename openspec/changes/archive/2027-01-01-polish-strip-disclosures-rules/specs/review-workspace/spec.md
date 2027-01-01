## ADDED Requirements

### Requirement: Label the Day strip at clock times
The Day strip SHALL label at most eight positions at clean local clock times, such as whole hours on a full day, with each label at its true position.
Its jump targets SHALL still cover the whole strip.

#### Scenario: A long day
- **GIVEN** activity from 00:00 to 17:21 local time
- **WHEN** a person opens Day
- **THEN** the strip reads 00:00, 03:00, 06:00, 09:00, 12:00 and 15:00, and a capture at 02:32 sits 152 minutes into the strip

#### Scenario: Offsets and daylight saving
- **WHEN** a day starts at 09:47 in a zone with a half-hour offset, or crosses a spring-forward, fall-back or 30-minute change
- **THEN** the labels still read whole clock times at their true positions, and a repeated hour shows which occurrence it is

### Requirement: One disclosure control
Every expandable section SHALL use one disclosure control with a chevron that turns when open, a visible focus ring and a touch-size target, and the control SHALL appear in the development controls gallery.

#### Scenario: Open and close a disclosure
- **WHEN** a person opens **Narrative review** or **Suggest assignments and rules** with a pointer or the keyboard
- **THEN** the chevron turns to show it is open, focus stays visible, and the browser's own triangle is not shown

### Requirement: Start rule previews on a useful day
Opening Rules SHALL start the preview on the reviewed day when it has activity, and otherwise on the latest day with activity in the loaded range.

#### Scenario: A week that starts on an empty day
- **GIVEN** Reports for a week whose Monday has no activity and whose Friday is the latest day with activity
- **WHEN** a person opens Rules
- **THEN** the preview date is that Friday, and changing it still previews any date

### Requirement: Center icons in buttons
A button that shows an icon beside its label SHALL center the icon vertically on the label and keep a visible gap between them.

#### Scenario: Daily brief button
- **WHEN** a person opens Day with the **Daily brief & standup** button visible
- **THEN** its icon is centered on the label within one pixel and separated from it by at least 6 px
