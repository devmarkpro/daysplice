# Contributing to Daysplice

This page is for people changing the code. If you just want to run Daysplice, read the [README](README.md) instead.

Read [AGENTS.md](AGENTS.md) before your first pull request. It holds the rules that apply to humans and coding agents alike: data hygiene, privacy boundaries, test requirements and the OpenSpec workflow. This page covers the mechanics.

## Requirements

Node.js 26 LTS (`26.15.0`, pinned in `.nvmrc` and `.node-version`) and npm 11 (`11.21.3`).

```sh
npm ci
npx playwright install chromium
```

## Development

Run the Fastify local API (`127.0.0.1:43110`) and the Vite client (`127.0.0.1:5173`, proxying `/api` only) together:

```sh
npm run dev
```

Either side can run alone. `npm run dev:server` starts the API in `--no-serve-client` mode so no client build is needed; `npm run dev:client` starts Vite alone, which is enough for the design gallery.

## Build and run

`npm run build` produces the Vite client (`dist/client`), the TypeScript server (`dist/server`), the standalone stdio MCP server (`dist/mcp`) and the `daysplice` CLI (`dist/cli`).

```sh
npm run build
npm start
```

`npm start` serves the web UI and the `/api/v1/*` routes from one loopback process.

Other targets:

| Command | Output |
| --- | --- |
| `npm run build:bundle` | `dist/client` plus a single minified `dist/bundle/daysplice.cjs` and a minimal runtime `package.json`, for container packaging |
| `npm run build:docker` | The minimal multi-stage Alpine image `daysplice:local`, non-root UID `10001`, no npm or `node_modules`, about 62 MB compressed |
| `npm run build:sea` | A self-contained zero-Node executable, `dist/sea/daysplice`, with the client embedded in memory |
| `npm run mcp` | The standalone read-only stdio MCP server from `dist/mcp` |

`npm run verify:docker` and `npm run verify:sea` exercise those artifacts end to end. They need the matching build first.

## Checks

`npm run check` runs everything CI runs:

1. `check:spec` validates OpenSpec in strict mode.
2. `check:docs` fails on a broken relative link or anchor in any Markdown file.
3. `typecheck` covers domain, contracts, client, server, MCP, CLI and tools.
4. `lint` enforces the portable layer boundaries.
5. `test` runs Vitest unit, contract, boundary and service tests.
6. `build` compiles every target.
7. `test:e2e` runs Playwright against the built loopback server.

Run it before you hand off a change, and report which parts you ran and any gaps. Never report a check you did not run.

Individual pieces:

```sh
npm run check:spec    # OpenSpec strict validation
npm run check:docs    # documentation links and anchors
npm run typecheck     # all seven TypeScript projects
npm run lint          # ESLint, including import boundaries
npm run test          # Vitest
npm run test:e2e      # Playwright
npm run spec -- list  # active OpenSpec changes
```

## Continuous integration

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs the same steps inside the pinned Playwright container, on pushes to `main`, on pull requests and on manual dispatch. It never contacts a live ActivityWatch server.

See [Testing](docs/engineering/testing.md) for the container digest, the visual baseline, how to reproduce the Linux run locally and where failure artifacts go.

## OpenSpec

Behavior changes are proposed before they are implemented.

1. Read the shipped specs under `openspec/specs/` and the active change under `openspec/changes/`.
2. Propose the user outcome, the scenarios, the design trade-offs and the testable tasks.
3. Map each scenario to a test that would fail without the change, and mark tasks complete only when the code and test exist.
4. Link the issue and the change in the pull request. Keep unrelated changes separate.
5. After verification, archive the completed change and review the resulting spec diff.

The repository pins the OpenSpec CLI. Use `npm run spec -- <command>` rather than a global install.

## Commands and their documentation

When a command, an environment variable or a boundary changes, update the file that owns it:

| Change | Update |
| --- | --- |
| A user-visible control or flow | `docs/guide/` |
| An environment variable, `config.json` key or data path | `docs/reference/configuration.md` |
| A CLI command or option | `docs/reference/cli.md` |
| An MCP tool, scope or bound | `docs/reference/mcp.md` |
| An AI feature or provider rule | `docs/reference/ai.md` |
| A container or publishing step | `docs/reference/docker.md` |
| A design principle, theme or shared control | `docs/DESIGN.md` |
| A per-feature interaction decision | `docs/engineering/ui-features.md` or `docs/engineering/reports-ui.md` |
| A milestone, or what a shipped capability promises | `docs/ROADMAP.md` and the spec under `openspec/specs/` |
| A layer boundary, invariant or test rule | `AGENTS.md` and `.coderabbit.yaml` |

Keep one owner per fact. Do not repeat a table in two files.

## Pull requests

- One change per pull request, linked to its issue.
- Follow the [`review-daysplice-change`](.agents/skills/review-daysplice-change/SKILL.md) skill before you open it. It walks the issue, the scenarios, `npm run check` and a local CodeRabbit review.
- CodeRabbit does not review automatically while this repository has fewer than ten stars. Comment `@coderabbitai review` to start one.
- The author owns the diff. Review replies are written in your own words, not generated and pasted.

## Working with coding agents

Antigravity CLI, Claude Code, Codex, OpenCode, Pi and omp all read [AGENTS.md](AGENTS.md) and the same skills in `.agents/skills/`, so switching tools does not change the rules. [Agent setup](.agents/README.md) lists what each tool loads and how to add a skill.

Two things to keep in mind when an agent helps:

- CodeRabbit receives the diff. Keep real activity data out of it, and out of agent prompts.
- An agent is not a substitute for running the checks yourself.
