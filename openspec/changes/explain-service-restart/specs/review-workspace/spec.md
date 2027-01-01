## ADDED Requirements

### Requirement: Recover a tab after the service restarts
When an authenticated request or session check answers `401` after the tab had a session, and a session check confirms it, the workspace SHALL show that Daysplice restarted with a **Reload** action.
Every failed request SHALL then explain the restart, and polling that needs the session SHALL stop.
**Reload** SHALL warn before it discards unsaved entry or settings changes.
Demo mode SHALL NOT change.

#### Scenario: Return to a tab after a restart
- **GIVEN** an open Day tab whose service restarted
- **WHEN** the person returns to the tab
- **THEN** a notice says Daysplice restarted, the active total still shows, and the tab stops requesting the session, agent proposals and the icon cache

#### Scenario: Save inside the entry editor
- **GIVEN** the entry editor is open after the service restarted
- **WHEN** the person saves
- **THEN** the editor says "Daysplice restarted. Reload this tab to continue." and keeps the draft

#### Scenario: Reload with unsaved changes
- **GIVEN** unsaved entry or settings changes
- **WHEN** the person chooses **Reload**
- **THEN** the notice says reloading discards them and offers **Reload anyway** and **Keep editing**

#### Scenario: A stale CSRF token
- **GIVEN** a tab with a valid session and a stale CSRF token
- **WHEN** a save answers `401` and the session check still succeeds
- **THEN** no notice appears and the existing retry saves the change
