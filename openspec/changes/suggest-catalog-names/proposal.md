## Why

AI assignment suggestions can only choose from projects and categories that already exist.
With a nearly empty catalog a run comes back with nothing to assign, because there is nothing to assign to.
Organize (#139) already finds the largest unassigned groups, so it is the natural place to ask for names.
Issue #140 collects this.

## What Changes

- From Organize, a person can ask the local AI CLI to name new projects and categories for the top unassigned groups.
- The request uses a new `name-catalog` feature in the existing disclosure policy and preview, so the person sees and approves exactly what is sent.
  Group labels and sample titles are included only when the Data settings allow app names, site domains or window titles.
- Each suggestion cites the group it came from. Daysplice rejects groups it didn't send, fields that aren't missing, repeated suggestions, names that copy a shared catalog item and unverified figures, and it drops names that match any local project or category.
- Accepting a suggestion creates the project or category with a distinct color as one revision with suggestion provenance, then opens the rule builder with that group's rule prefilled, so nothing is assigned without the dry run.
- Dismissed suggestions stay dismissed for that device, range and filter, even after the data settings change.
- The demo shows synthetic suggestions without a provider.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `ai-assignments`: suggest new project and category names for Organize groups.
- `reports`: Organize offers the AI names next to each group and opens the prefilled rule on accept.

## Impact

Contracts gain the `name-catalog` feature, optional `groups` in the AI packet, an optional report filter on the packet preview request and `src/contracts/aiCatalog.ts` for the read, generate and review routes under `/api/v1/ai/catalog`.
`src/domain/aiPacket.ts` builds the groups inside the existing disclosure projection, and `src/domain/aiCatalog.ts` checks the output.
`src/shared/catalogSuggestions.ts` turns output into stored rows and current results for both Fastify and Demo.
Storage reuses `ai_suggestions` with a `catalog` kind, so no migration is needed.
A new prompt `catalog.v1` and one more fixed validation hint join the provider runtime.
