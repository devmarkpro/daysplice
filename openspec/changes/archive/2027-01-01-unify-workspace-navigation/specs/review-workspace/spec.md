## ADDED Requirements

### Requirement: Keep tools separate from the review timeline
The workspace SHALL distinguish time ranges from tasks, preserve the current review when managing a catalog or rules and protect unsaved changes when dismissing those tools.

#### Scenario: Return from Reports to the last review range
- **WHEN** a person chooses a desktop range, opens Reports and chooses Review
- **THEN** the previous range opens with its selected filters and basis intact

#### Scenario: Cancel a tool with a draft
- **WHEN** a person tries to dismiss a changed rule or catalog draft
- **THEN** keeping the draft preserves the inputs and discarding it returns to the unchanged timeline without applying the draft

#### Scenario: Try another rule preview date
- **WHEN** a person runs a preview on another day or chooses custom dates in Rules
- **THEN** the dates are visible, the result identifies the sampled range and the underlying workspace date stays unchanged

#### Scenario: Check an approval across views
- **WHEN** a person opens approvals and changes the range
- **THEN** the approval controls stay available in a bounded region and the person can inspect the updated timeline
