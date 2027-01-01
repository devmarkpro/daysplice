## ADDED Requirements

### Requirement: Browse short captures without an unbounded list
Day Sessions and Week Overview SHALL keep quick switches collapsed until requested and page the underlying evidence without changing the recorded time or the scope of a batch action.

#### Scenario: Review a burst on a phone
- **WHEN** a person opens a session with 480 consecutive quarter-second captures
- **THEN** the summary shows the count, tools, time bounds and active duration, and expansion shows at most eight individual switches with exact times and millisecond durations

#### Scenario: Reach a particular capture
- **WHEN** the person uses a page number or keyboard navigation to reach a later page in a burst or an ordinary long session
- **THEN** the range and count follow the page, the original capture remains available for inspection and only Edited offers editing

#### Scenario: Keep the original evidence and selection
- **WHEN** the person changes pages or closes the disclosure in Day or Week
- **THEN** totals and the batch scope remain unchanged, private titles stay hidden and all captures are still reachable
