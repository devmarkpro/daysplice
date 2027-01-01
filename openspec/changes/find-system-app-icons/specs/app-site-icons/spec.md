## ADDED Requirements

### Requirement: Find macOS system app icons
On macOS the local app lookup SHALL also search `/System/Library/CoreServices` and `/System/Library/CoreServices/Applications`.
It SHALL list only the direct entries of each folder and never scan `/System` recursively.

#### Scenario: Finder
- **GIVEN** Finder is installed in `/System/Library/CoreServices`
- **WHEN** Day shows time in Finder
- **THEN** Finder's own icon appears instead of a letter tile

#### Scenario: A bundle in a nested folder
- **GIVEN** an app bundle inside a subfolder of a searched folder
- **WHEN** the lookup runs for its name
- **THEN** it is not found, and the lookup falls back as before

### Requirement: Quiet icon misses
The loopback icon endpoints SHALL answer a miss with `204 No Content` and the same `nosniff`, sandbox CSP and `no-store` headers as a hit.

#### Scenario: A tool without an icon
- **GIVEN** an app or site whose icon lookup failed
- **WHEN** a person opens a view that shows it
- **THEN** the browser console shows no error for that icon and the glyph appears
