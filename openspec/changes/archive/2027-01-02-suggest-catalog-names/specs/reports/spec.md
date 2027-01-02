## ADDED Requirements

### Requirement: Name Organize groups with AI
Organize SHALL offer AI names for its top groups, show each suggestion with its rationale on the group it names and offer **Create and review rule** and **Dismiss**.
Accepting SHALL open the rule builder with the group's rule and the new item, so the dry run still comes before any assignment.
Organize SHALL explain when no provider is enabled or title word groups were left out, and the demo SHALL show synthetic suggestions without a provider.

#### Scenario: Accept a name and review its rule
- **GIVEN** a suggested category for an app group in Organize
- **WHEN** the person accepts it
- **THEN** the rule builder opens with that app's rule assigning the new category and the report range as the dry run

#### Scenario: No provider
- **GIVEN** no AI provider is enabled in live mode
- **WHEN** the person opens Organize
- **THEN** the AI panel says to enable a provider in Settings and sends nothing

#### Scenario: Title word groups left out
- **GIVEN** Organize lists title word groups and the Data settings don't share cleaned window titles
- **WHEN** the person previews the request
- **THEN** the panel says title word groups weren't sent and where to share cleaned titles
