# activity-graph Specification

## Purpose

The activity graph shows how apps and sites connect through direct switches in a report range, so a person can find the tools they move between, the groups they work in and the tools they use on their own.

## Requirements

### Requirement: Graph section built from the report snapshot
Reports SHALL offer a Graph section that draws apps and sites as nodes sized by active time and joins two tools that had at least one direct switch.
It SHALL use the report's range, device, basis and filters and make no additional service request.

#### Scenario: Open the graph for a week
- **WHEN** a person opens Reports for a week in Edited and chooses Graph
- **THEN** each app or website with filtered active time appears as a node whose size grows with its active time, and each pair of tools with a direct switch is joined by one link

#### Scenario: Node time reconciles with the report
- **WHEN** the graph is built for a filtered range that includes manual entries without a tool
- **THEN** the tool node durations plus the unattributed duration equal the filtered active total, and the section states how much manual time has no tool node

#### Scenario: Filters and basis apply
- **WHEN** a person switches to Observed or filters by a project
- **THEN** the graph rebuilds from the same report summary as the other sections without a separate request

### Requirement: Switches follow the shared continuity rules
The graph SHALL count a switch only between two directly linked captures of different known tools, using the same link rules as day ribbons and Focus.

#### Scenario: Count a direct switch
- **GIVEN** Editor from 09:00 to 09:10 and Terminal from 09:10 to 09:12 on the same device
- **WHEN** the graph is built
- **THEN** it records one switch from Editor to Terminal and no switch from Terminal to Editor

#### Scenario: Breaks end a link
- **GIVEN** Editor and Terminal separated by idle time, unknown coverage, a hidden span, a filtered-out capture or a manual entry without a tool
- **WHEN** the graph is built
- **THEN** no switch joins Editor and Terminal

#### Scenario: Watcher seams and browser flicker
- **GIVEN** Editor ends one millisecond before Terminal starts, and later a sub-second bare browser capture sits between Terminal and that browser's own website
- **WHEN** the graph is built
- **THEN** Editor to Terminal counts as a switch, and the website is linked to Terminal without a browser node in between

#### Scenario: Midnight and daylight saving
- **GIVEN** a capture that crosses local midnight, and a switch at 02:30 on a date when clocks change
- **WHEN** the graph is built
- **THEN** the split capture is not a switch and the switch across the clock change counts once

### Requirement: Projects and categories as optional nodes
The graph SHALL let a person show projects and categories as their own nodes, linked to tools by assigned time, with a distinct shape for each kind of node.

#### Scenario: Show projects and categories
- **WHEN** a person turns on Projects and Categories
- **THEN** tools stay circles, projects appear as squares and categories as diamonds, each linked to its tools by a dashed link whose width grows with the assigned time, and unassigned time creates no link

### Requirement: Color tools consistently
The graph SHALL color tool nodes by category, project or tool with the same colors as the rest of the app, and SHALL explain the rule in a legend.

#### Scenario: Color by category
- **WHEN** a tool spends most of its time in Development and some in Research
- **THEN** its node uses the Development color, the legend says tools take the color with most of their time, and the tooltip and inspector list both categories with their durations

#### Scenario: Unclassified report
- **WHEN** all filtered time is unassigned
- **THEN** the graph starts colored by tool instead of showing every node in the unassigned color

### Requirement: Inspect a tool, a pair or a group
Selecting a node, a link or a group SHALL open an inspector with its totals and supporting intervals and SHALL highlight the selection in the graph.

#### Scenario: Select a tool
- **WHEN** a person selects Terminal from the graph, the search field or the tools table
- **THEN** the inspector shows its active time and share, switches in and out, connected tools ranked by switches, its category and project mix, and its supporting intervals with Open in Day view

#### Scenario: Select a pair
- **WHEN** a person selects the link between Editor and Terminal
- **THEN** the inspector shows the switches in each direction, quick visits between them and the intervals on both sides of those switches

#### Scenario: Return from Day
- **WHEN** a person opens a supporting interval in Day and chooses Back to report
- **THEN** the Graph section returns with the same selection, local graph, layers and limits

### Requirement: Local graph around the selection
The graph SHALL offer a local graph that keeps only the nodes within one, two or three steps of the selected node.

#### Scenario: Explore a neighborhood
- **WHEN** a person selects a tool and turns on the local graph at two steps
- **THEN** only that tool, its neighbors and their neighbors remain, and turning it off restores the previous graph without changing filters or the selection

### Requirement: Traceable graph insights
The section SHALL list insights that cite values shown in the graph and tables, and each insight SHALL select its subject.
Insights SHALL describe switches neutrally and never call a switch a distraction.

#### Scenario: Insight values match the tables
- **WHEN** the insights list the most connected tools, the most frequent switch pairs, quick visits, groups, tools used on their own and unassigned tools beside classified work
- **THEN** every number in them matches the tools and switches tables, and choosing one selects that tool, pair or group

#### Scenario: Count a quick visit
- **GIVEN** the brief switch threshold is three minutes and Editor is followed directly by Chat for two minutes and then Editor again
- **WHEN** the graph is built
- **THEN** it records one quick visit from Editor to Chat, and a four-minute Chat run records none

#### Scenario: Find groups of tools used together
- **GIVEN** two sets of tools that switch often within each set and once between them
- **WHEN** the graph is built twice from the same report
- **THEN** both runs return the same two groups with the same members

#### Scenario: Unassigned tool beside classified work
- **GIVEN** a website without a category whose switches are mostly with Development tools
- **WHEN** the graph is built
- **THEN** the insights name the website, the Development category and the share of its switches

### Requirement: Explicit display limits
The graph SHALL let a person limit visible tools and weak links and SHALL state how many tools, links and how much time the limits leave out.

#### Scenario: Limit a dense week
- **WHEN** a week has 120 tools and the person keeps the default of 50 tools and raises the minimum to three switches
- **THEN** the graph shows the 50 tools with the most time and links with at least three switches, states the hidden tool count, hidden time and hidden link count, and keeps a selected tool, project or category visible

#### Scenario: Hide tools without a visible link
- **WHEN** a person hides tools without a visible link after raising the minimum switch count
- **THEN** tools with no remaining link leave the graph but stay in the tools table and insights, and a selected tool stays visible

### Requirement: Accessible and stable exploration
Every graph task SHALL work from the keyboard without dragging or hovering, and the same data SHALL produce the same layout.

#### Scenario: Keyboard only
- **WHEN** a person uses only the keyboard
- **THEN** they can search for a tool, select tools and pairs from the tables, reach every project and category of a selected tool, open the local graph, zoom, fit the view and open supporting intervals

#### Scenario: Scroll past the graph
- **WHEN** a person scrolls over the graph without a modifier key
- **THEN** the page scrolls, while Ctrl or Command with the scroll wheel, a trackpad pinch or the zoom buttons change the zoom

#### Scenario: Stable layout
- **WHEN** the same report is opened twice
- **THEN** every node appears at the same position

#### Scenario: Empty, partial and unavailable states
- **WHEN** a range has no app or website activity, has activity without switches, has incomplete coverage, or the canvas is unavailable
- **THEN** the section says which of these applies, and the tables and insights stay available whenever there is activity
