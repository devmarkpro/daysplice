## ADDED Requirements

### Requirement: Keep a busy day's Intervals responsive
On a day with 400 intervals or more, **Intervals** SHALL show its first rows at once and mount the rest in steps that leave room for input, until every row is in the page.
The selected row and a row the Day strip jumps to SHALL be in the page before the list lands on them, and returning to a saved scroll position SHALL mount every row first.
Once a row has laid out, it SHALL skip layout and paint while off screen, except a row that is hovered, focused, expanded or being dragged.

#### Scenario: Open a busy day
- **GIVEN** a day with 5,000 captures
- **WHEN** a person switches to **Intervals**
- **THEN** the first rows show before the rest mount, ticking a checkbox responds while the list fills in, and every row is in the page once it is done

#### Scenario: Jump far down a busy day
- **GIVEN** **Intervals** on a day with 5,000 captures that is still filling in
- **WHEN** a person clicks the strip near the end of the day
- **THEN** the list lands on the interval under the pointer with the landing outline

#### Scenario: Keep focus rings and pickers whole
- **GIVEN** **Intervals** on a busy day
- **WHEN** a person tabs to a row and expands it to change its project
- **THEN** the focus ring and the project picker draw outside the row without being clipped
