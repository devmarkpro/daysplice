## ADDED Requirements

### Requirement: Explore one report question at a time
Reports SHALL initially show day ribbons without mounting unrelated visualizations, support all existing section fragments and allow deliberate comparison of all sections.

#### Scenario: Choose a question or compare sections
- **WHEN** a person opens Reports and chooses Focus or All sections
- **THEN** the default contains only time insights, Focus replaces it with focus analysis, and All sections makes the full set of charts and tables available together

#### Scenario: Resume a specific question
- **WHEN** a person opens a section fragment, changes a filter and reloads
- **THEN** the selected section and filters survive without changing the active time calculation or losing keyboard access to its table
