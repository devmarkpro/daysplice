# Testing and continuous integration

`npm run check` is the whole pipeline. This page explains what each part covers, how to reproduce the pinned Linux run, and where to look when it fails.

## What each check covers

| Command | Covers | Fails when |
| --- | --- | --- |
| `npm run check:spec` | OpenSpec specs and changes, strict mode | A scenario is malformed or a change is incomplete |
| `npm run check:docs` | Relative links and anchors in every Markdown file | A rewritten or moved page leaves a dead link |
| `npm run typecheck` | Seven projects: domain, contracts, client, server, MCP, CLI, tools | A type error, including in code the build would skip |
| `npm run lint` | ESLint, including import and global boundaries | A layer imports something it must not, or a forbidden global appears |
| `npm run test` | Vitest: unit, contract, boundary and service lifecycle | A calculation, contract fixture or boundary rule regresses |
| `npm run build` | Every build target | Compilation fails |
| `npm run test:e2e` | Playwright against the built loopback server | The app does not render, a flow breaks, or a visual baseline drifts |

The boundary tests are worth knowing about individually:

- `tests/boundaries/` proves the layer rules that ESLint declares, so a rule and its test fail together.
- Contract fixtures under `fixtures/contracts/` are validated by the same Zod schemas the service uses, which is what keeps an alternative runtime able to verify a response.

## Test data rules

Every test, screenshot and AI prompt uses invented data from `fixtures/`. No test may reach a live ActivityWatch server or a real database.

That means:

- Prefer the fake upstream for adapter tests.
- Keep dates explicit. A test that depends on the current date or the machine timezone will pass on your laptop and fail in CI.
- Interval changes need cases for adjacent intervals, overlaps, idle gaps, midnight and both DST transitions. The 23-hour and 25-hour days are where calendars usually break.

## Continuous integration

[`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) runs the pipeline on pushes to `main`, on pull requests and on manual dispatch, without a live ActivityWatch server (`DAYSPLICE_AW_URL=http://127.0.0.1:1`).

- Runner: `ubuntu-24.04`
- Container: `mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199`, the Linux image with Chromium and Noble fonts preinstalled
- Toolchain: Node `26.15.0` from `.node-version`, `@playwright/test` `1.66.1`
- Browser defaults in [`playwright.config.ts`](../../playwright.config.ts): headless Chromium, `en-US`, `UTC`, dark color scheme, `1440x900`, `deviceScaleFactor: 1`, animations disabled for screenshot assertions

Keep the container digest aligned with the `@playwright/test` version in `package.json` when you upgrade.

CI also builds and verifies the standalone zero-Node executable, so a break in SEA packaging surfaces there rather than at release time.

## The visual baseline

CI sets `DAYSPLICE_VISUAL=1`, which compares six fixed `/design` images and the working Day images. Native runs skip pixel comparisons, because fonts differ between systems.

See [Compare and update reference images](../DESIGN.md#compare-and-update-reference-images) for the rules on changing a reference image.

## Reproducing the Linux run locally

To get the same Chromium build, fonts and CPU architecture as CI without overwriting your host `node_modules`:

```sh
docker run --rm --platform linux/amd64 --ipc=host --init -e DAYSPLICE_VISUAL=1 \
  -v "$PWD":/work -v /work/node_modules -w /work \
  -e TZ=UTC -e DAYSPLICE_AW_URL=http://127.0.0.1:1 -e DAYSPLICE_TIMEZONE=UTC \
  mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199 \
  bash -lc "npm ci --ignore-scripts && npm run check"
```

The container bundles Node `26.15.1`, which satisfies `engines`; CI overlays Node `26.15.0` from `.node-version`.

On a Linux host, mount a user-owned temporary directory for `/work/node_modules` and pass `--user`, so `npm ci` can write dependencies and generated files keep your ownership instead of becoming `root`'s:

```sh
tmp_modules=$(mktemp -d)
docker run --rm --platform linux/amd64 --ipc=host --init -e DAYSPLICE_VISUAL=1 \
  --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -v "$PWD":/work -v "$tmp_modules":/work/node_modules -w /work \
  -e TZ=UTC -e DAYSPLICE_AW_URL=http://127.0.0.1:1 -e DAYSPLICE_TIMEZONE=UTC \
  mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199 \
  bash -lc "npm ci --ignore-scripts && npm run check"
rm -rf "$tmp_modules"
```

## When a check fails

Playwright keeps traces and failure screenshots in `test-results/` and writes an HTML report to `playwright-report/`. Both are gitignored.

- **Locally**, open the report with `npx playwright show-report`, or a single trace with `npx playwright show-trace test-results/<test-dir>/trace.zip`.
- **In CI**, a failed run uploads both directories as `playwright-failure-artifacts-<run_id>-<run_attempt>`, kept for 14 days. Download it from the run summary, then run `npx playwright show-report <unzipped-dir>/playwright-report` or `npx playwright show-trace <unzipped-dir>/test-results/<test-dir>/trace.zip`.

A visual comparison fails on a missing image as well as a changed one, and leaves the reference untouched until someone updates it deliberately.
