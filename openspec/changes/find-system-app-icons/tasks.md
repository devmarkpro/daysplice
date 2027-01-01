## 1. Lookup

- [x] 1.1 Search `/System/Library/CoreServices` and `/System/Library/CoreServices/Applications` one level deep, with tests for the folder list and the non-recursive match.

## 2. Miss response

- [x] 2.1 Answer misses with `204 No Content` and the same headers, and update the route, browser and SEA checks.
- [ ] 2.2 Check in the browser that a known miss logs no console error and still shows the glyph.

## 3. Verification

- [ ] 3.1 Check Finder on real captures and record the behavior in `docs/DESIGN.md`.
