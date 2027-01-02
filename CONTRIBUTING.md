# Contributing to Daysplice

This page is for people changing the code.
If you only want to run Daysplice, the [README](README.md) and the [user guide](docs/guide/README.md) are enough.

[AGENTS.md](AGENTS.md) holds the rules that apply to people and coding agents alike: data hygiene, privacy boundaries, layer rules, test requirements and the OpenSpec workflow.
Read it before your first pull request.
This page covers the mechanics.

## Requirements

Daysplice needs Node.js 26 LTS (`26.15.0`, pinned in `.nvmrc` and `.node-version`) and npm 11 (`11.21.3`).

```sh
npm ci
npx playwright install chromium
```

## Development

Run the Fastify API on `127.0.0.1:43110` and the Vite client on `127.0.0.1:5173` together.
Vite proxies only `/api` to the service.

```sh
npm run dev
```

Either side can run alone.
`npm run dev:server` starts the API with `--no-serve-client`, so it does not need a client build.
`npm run dev:client` starts Vite alone, which is enough for the design gallery at `/design/controls`.

## Build and run

`npm run build` produces the Vite client (`dist/client`), the service (`dist/server`), the stdio MCP server (`dist/mcp`) and the CLI (`dist/cli`).
`npm start` then serves the web UI and the API from one loopback process.

```sh
npm run build
npm start
```

The CLI is not on your `PATH` in a checkout, so call the built file directly:

```sh
./dist/cli/cli/main.js serve --open
./dist/cli/cli/main.js status --json
```

The other build targets package Daysplice for distribution:

| Command | Output |
| --- | --- |
| `npm run build:bundle` | `dist/client` plus one minified `dist/bundle/daysplice.cjs` and a minimal runtime `package.json`, for the container |
| `npm run build:docker` | The Alpine image `daysplice:local`, running as UID `10001` with no npm or `node_modules` |
| `npm run build:sea` | A self-contained executable in `dist/sea/` that runs without Node.js, with the client embedded |

`npm run verify:docker` and `npm run verify:sea` test those artifacts end to end.
Each needs its build first.

## Checks

`npm run check` is the gate.
It runs these steps in order and stops at the first failure:

1. `check:spec` validates every OpenSpec spec and change in strict mode.
2. `check:docs` fails on a broken relative link or heading anchor in any Markdown file.
3. `typecheck` covers all seven TypeScript projects.
4. `lint` runs ESLint, including the layer import boundaries.
5. `test` runs the Vitest unit, contract, boundary and service tests.
6. `build` compiles every target.
7. `test:e2e` runs Playwright against the built loopback server.

Each step also runs on its own, for example `npm run lint`.
`npm run spec -- list` shows the active OpenSpec changes.

Run the gate before you hand off a change, and report which parts ran and any gaps.

## Continuous integration

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs the same steps inside the pinned Playwright container on pushes to `main`, on pull requests and on manual dispatch.
It also builds and verifies the standalone executable, which `npm run check` does not.
CI never contacts a live ActivityWatch server.

[Testing](docs/engineering/testing.md) covers the container digest, the visual baseline, how to reproduce the Linux run locally and where failure artifacts go.

## Behavior changes

A change to what the app does starts as an OpenSpec change under `openspec/changes/`, and the shipped behavior lives in `openspec/specs/`.
The workflow is in [AGENTS.md](AGENTS.md#openspec-workflow).
The repository pins the OpenSpec CLI, so use `npm run spec -- <command>` rather than a global install.

## Pull requests

Keep one change per pull request and link its issue and OpenSpec change.
Before you open it, follow the [`review-daysplice-change`](.agents/skills/review-daysplice-change/SKILL.md) skill.
It walks through the issue, the scenarios, `npm run check` and a local CodeRabbit review.
CodeRabbit receives the diff, so keep real activity data out of it.

## Working with coding agents

Antigravity CLI, Claude Code, Codex, OpenCode, Pi and omp all read [AGENTS.md](AGENTS.md) and the same skills in `.agents/skills/`, so switching tools does not change the rules.
[Agent setup](.agents/README.md) lists what each tool loads and how to add a skill.

## Where each fact is documented

Every fact has one owner.
When a command, a setting or a boundary changes, update its owner and link to it from anywhere else.

| Change | Owner |
| --- | --- |
| A user-visible control or flow | [`docs/guide/`](docs/guide/README.md) |
| An environment variable, `config.json` key or data path | [`docs/reference/configuration.md`](docs/reference/configuration.md) |
| A CLI command or option | [`docs/reference/cli.md`](docs/reference/cli.md) |
| An HTTP route | [`docs/reference/http-api.md`](docs/reference/http-api.md) |
| An MCP tool, scope or limit | [`docs/reference/mcp.md`](docs/reference/mcp.md) |
| An AI feature or provider rule | [`docs/reference/ai.md`](docs/reference/ai.md) |
| A container or publishing step | [`docs/reference/docker.md`](docs/reference/docker.md) |
| A design principle, the theme or a shared control | [`docs/DESIGN.md`](docs/DESIGN.md) |
| A decision about one screen | [`docs/engineering/ui-features.md`](docs/engineering/ui-features.md) or [`docs/engineering/reports-ui.md`](docs/engineering/reports-ui.md) |
| A test rule, the CI setup or the visual baseline | [`docs/engineering/testing.md`](docs/engineering/testing.md) |
| A technology choice or portability boundary | [`docs/engineering/stack.md`](docs/engineering/stack.md) and [`docs/engineering/desktop-portability.md`](docs/engineering/desktop-portability.md) |
| A milestone or product direction | [`docs/ROADMAP.md`](docs/ROADMAP.md) |
| What a shipped capability promises | The spec under `openspec/specs/` |
| A rule for contributors and agents | [`AGENTS.md`](AGENTS.md), and `.coderabbit.yaml` when reviewers should enforce it |
