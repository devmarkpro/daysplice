## Context

See proposal.md for the motivation.
Organize computes groups with `organizeUnassignedTime` from Edited spans in the report range, with the report filters.
Every AI feature shares one path: a packet preview built by `buildAiPacket` inside the disclosure projection, a signed receipt the person approves, `runApproved` to rebuild and verify the packet before sending, structured output checked by a schema and a grounding function, and one retry with a fixed hint.
Assignment suggestions store rows in `ai_suggestions` keyed by device and day, and hide a row whose fingerprint changed.

## Decisions

### A new feature ID

`name-catalog` gets its own entry in the disclosure policy, so a person can allow window titles for naming without allowing them for briefs, and the preview and history name it.
Reusing `classify-rules` was the alternative, but its packet and checks are built around choosing existing items.

### Groups built inside the disclosure projection

The packet for `name-catalog` has no sessions or facts.
It carries up to eight `groups`, each with a handle such as `g1`, its kind, a label, up to three sample titles and the fields it is missing, plus the active catalog when the policy shares projects or categories.
Which groups qualify comes from the same `organizeUnassignedTime` call Organize makes, over the filtered spans, so the packet names only groups the person can see.
Their labels and sample titles then come from the spans that survive exclusions and private browsing, after cleaning every title the policy allows and blanking the rest.
A label is sent only when its field is allowed and it survives that cleaning unchanged: app names for an app, site domains for a website (as its registrable domain, like session tools, one group per domain) and window titles for a title word.
A group whose label can't be sent is left out, and the local rule condition, key and raw label stay outside the packet.
Ranking conveys size, so no durations are sent.
Sharing groups through sessions was the alternative, but sessions are time-based and would send far more than the names need.

### What counts as a valid name

A name is 2 to 60 characters, passes the same cleaning as titles unchanged and may only use a number that appears in its group's label or titles.
The grounding check rejects, and retries once, an unknown group handle, a field the group isn't missing, a second suggestion for the same group and field, a rationale that fails the shared text rules and a name that matches a catalog item in the packet.
Names that match a local item the packet didn't share, such as an archived project, are dropped when saving instead, because the model couldn't know about them and a retry would only punish it.

### Range scope and dismissals

A suggestion belongs to a device and the report range.
The filter only chooses which groups are sent, and the generate request must match the filter the person previewed.
The fingerprint covers the device, the range, the group key, the field and the normalized name, but not the policy revision or the filter, so a dismissed name stays dismissed after the data settings or filters change.
Rows use the `catalog` kind in `ai_suggestions` with the range's first local date as the day and the full scope in the JSON, so no migration is needed.
The service returns a row while it is pending and no local item has its name, keeping the newest row for each group and field.
Organize shows it on its group's card while that group is listed and still missing the field.

### Accept creates the item, then the rule builder takes over

Accept is one request: the service checks the suggestion again, creates the project or category with `suggestOrganizationColor` against the active colors, records the revision with suggestion provenance and marks the row accepted, all in one transaction.
The response carries the new item, and Organize opens the rule builder with the group's condition and that item, plus the other field if the person already chose one.
Creating the item in the client and then marking the row was the alternative, but a failure between the two would leave a pending suggestion for a name that now exists.

### One interface in Organize

A **Name new projects and categories** panel sits between the coverage meter and the groups.
**Suggest names** builds the preview, and **Send and get names** sends it.
A remembered approval sends right after the preview is built, as in Daily brief.
The two buttons keep their places through every step, so a late click on **Cancel** never lands on **Send and get names**.
Cancel before sending says nothing was sent, and cancel during the request says no names were saved, because the service records a cancelled run without rows.
When Organize lists title word groups but the packet has none and no size limit explains it, the panel says that sharing cleaned window titles in Data settings would include them.
Suggestions appear on their group's card with **Create and review rule**, **Dismiss** and the rationale, so the person reads them next to the samples and the rule.
They use the soft accent and the sparkle, like the inline session title, and stay off the coverage meter and the share bars.
Without an enabled provider the panel says where to enable one, and the demo answers with synthetic names and no provider.

## Risks

- A model may suggest the same name for an app and a title word. Accepting the first creates the item, and the second then disappears because the name exists, which is the honest result.
- A long range can surface more than eight groups, and only the top eight are named. The preview shows how many groups go out.
