## Why

Daysplice suggests a color for a new project or category from a hash of its name.
With nine colors, two names often land on the same one, and then the distribution ring, day ribbons and filters can't tell two categories apart.
Nothing in the catalog points this out, so people only notice when a chart looks wrong.
Issue #136 asks for distinct suggestions and an easy way to fix existing duplicates.

## What Changes

- Suggest the first color, starting from the name's hash, that no other active item of the same kind uses, or the least used color when all are taken.
- Use that suggestion in the catalog and in the inline **Create** option of the Project and Category pickers.
- Mark catalog items that share a color with another active item of the same kind, and offer a one-click change to an unused color.
- Mark swatches that are already in use and name the item that uses them.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `projects-and-categories`: color suggestions avoid colors in use, and the catalog points out shared colors.

## Impact

Client and domain only.
No contract, route or migration changes, and saved colors never change without the person choosing it.
MCP proposals keep the color the agent sends.
