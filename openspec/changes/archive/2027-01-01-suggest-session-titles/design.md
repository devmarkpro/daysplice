# Review one session at a time

Use a local index of complete, unlabeled Day groups. Match them to included packet handles by start, end and kind before requesting titles.
Keep local IDs outside the model input and validate the returned handles and prose against the exact approved packet.

Each suggestion has its own fingerprint of the target bounds, captured evidence and block identity. Accepting a different suggestion must not invalidate it.
Check each fingerprint against a fresh read and recheck the revision inside the write transaction. Apply only current targets, with a single before and after snapshot for Undo.

Migration 008 adds suggestions and an optional source link to revision history. Store the one-line summary as a private artifact. Dismissal and generation do not change activity revisions.
Keep a single review state for the inline actions and the batch list, with stable IDs for drafts and checkboxes. Use the same projection and acceptance plan in Demo.
