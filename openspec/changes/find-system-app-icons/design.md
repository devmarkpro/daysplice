## Context

See proposal.md for the motivation.
`createLocalAppIconExtractor` in `src/server/icons/localApps.ts` lists a fixed set of folders and matches `.app` entries by their normalized name.
`sendResolvedIcon` in `src/server/routes/icons.ts` answers every result other than a hit with `404`.
`<ToolIcon>` loads the loopback URL in an `<img>` and shows its glyph when the image fails.

## Decisions

### Two more folders, still one level deep

Finder, Dock, Spotlight, Control Center and Notification Center live directly in `/System/Library/CoreServices`, and Archive Utility and Keychain Access in its `Applications` folder.
The last two helpers' bundles are named without a space, such as `ControlCenter.app`, so they get aliases like the ones that already exist for Chrome and Visual Studio Code.
Adding both folders keeps the lookup a single directory listing per folder, with no recursive scan of `/System`.
Helpers inside frameworks, such as the password prompt, are not covered, because finding them needs a recursive scan or a hand-kept list of paths.
Many of them ship no `.icns` file anyway.

### `204 No Content` for a miss

Chromium logs `Failed to load resource` for an image that answers `404`, but not for one that answers `204`.
Both fire the image's `error` event, so `<ToolIcon>` falls back to its glyph in the same way.
`204` also says what happened: the request was valid and there is no icon to send.

A client-side list of known misses was the alternative.
It still needs the first request on every page load, and it would have to stay in step with the server's miss cache.
