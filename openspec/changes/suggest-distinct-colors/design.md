## Context

See proposal.md for the motivation.
`suggestOrganizationColor(name)` in `src/domain/organization.ts` hashes the trimmed, case-folded name into the nine-color palette.
The catalog (`OrganizationPanel`) and the shared picker (`OrganizationPicker`) both call it, and saved items keep their color after a rename.

## Goals / Non-Goals

**Goals**

- Give new items a color nobody else of the same kind uses, while the palette lasts.
- Keep suggestions predictable: the same name in the same catalog gets the same color.
- Make existing duplicates visible and quick to fix without recoloring anything automatically.

**Non-Goals**

- Growing the palette. Nine colors are tuned for contrast in both themes.
- Comparing projects with categories. They are colored in separate views (Color by project or category), so a project and a category may share a color.
- Changing colors sent by MCP proposals, which the person already reviews before approval.

## Decisions

### Start from the hash, then skip colors in use

The suggestion walks the palette from the hashed index and returns the first color with the lowest use count among active items of the same kind.
With an empty catalog this returns the same color as before, so existing tests and muscle memory still hold.
A least-used fallback keeps suggestions spread out once a catalog has more than nine items.
Archived items don't count, because they no longer show in filters or charts.

A random unused color was the alternative.
It would spread colors just as well, but the same name could get a different color on each render, which makes the picker jump while typing.

### Point out duplicates, never fix them silently

Each active item that shares its color with another active item of the same kind shows a text badge, for example "Same color as Meeting", so the cue doesn't rely on color alone.
When an unused color exists, a **Use Teal** button recolors that item in one step through the existing update and undo path.
Recoloring automatically would change charts the person may have learned, so the person decides.

### Mark swatches in use

Swatches already used by another active item get a small marker, and their accessible label names the item, for example "Rose, used by Meeting".
This helps when someone picks a color by hand.

## Risks / Trade-offs

- Risk: a catalog with more than nine items will still have shared colors.
- Mitigation: the least-used fallback keeps the overlap even, and the badge only offers a fix when an unused color exists.
