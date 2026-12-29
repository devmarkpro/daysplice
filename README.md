# Daysplice

**Shape your time.** Daysplice is a local-first web app for reviewing ActivityWatch history, editing your day and week, and exploring how your time divides across projects and categories.

[Roadmap](docs/ROADMAP.md) · [Design principles](docs/DESIGN.md) · [Technology decisions](docs/STACK.md) · [Issues](https://github.com/devmarkpro/daysplice/issues) · [Milestones](https://github.com/devmarkpro/daysplice/milestones)

## Project status

Foundation stage. The portable local web client and Fastify service skeleton is in place, exposing the built shell and `/api/v1/health` over loopback without contacting ActivityWatch. Timeline features, synthetic datasets and the full design showcase land in upcoming issues.

## Start here

Requires Node.js 26 LTS (`26.15.0`, pinned in `.nvmrc` and `.node-version`) and npm 11 (`11.21.3`).

```sh
npm ci
npx playwright install chromium
```

### Development

Run the Fastify local API (`127.0.0.1:43110`) and Vite client (`127.0.0.1:5173`, proxying `/api` only) together:

```sh
npm run dev
```

You can also run either side independently with `npm run dev:server` (which starts the API in `--no-serve-client` / `DAYSPLICE_SERVE_CLIENT=false` mode so no client build is required) and `npm run dev:client`.

### Production build and single-process loopback start

Build the Vite client (`dist/client`) and TypeScript server (`dist/server`), then serve both from one loopback process:

```sh
npm run build
npm start
```

Open `http://127.0.0.1:43110` or query `http://127.0.0.1:43110/api/v1/health`. Neither contacts ActivityWatch.

#### Configuration environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `DAYSPLICE_HOST` | `127.0.0.1` | Loopback bind host (`127.0.0.1`, `localhost`, or `::1` only). |
| `DAYSPLICE_PORT` | `43110` | Local service port (`0` selects an ephemeral port for standalone/single-process runs; `npm run dev` requires `1`–`65535`). |
| `DAYSPLICE_CLIENT_PORT` | `5173` | Vite dev server port during `npm run dev`. |
| `DAYSPLICE_DATA_DIR` | `./data` | Injectable local data directory path. |
| `DAYSPLICE_CLIENT_DIST_DIR` | `./dist/client` | Injectable built client directory served in single-process mode. |
| `DAYSPLICE_TIMEZONE` | Machine IANA timezone | Reporting timezone returned in service contracts. |
| `DAYSPLICE_AW_URL` | `http://127.0.0.1:5600` | Injectable ActivityWatch address (not contacted by the skeleton). |
| `DAYSPLICE_SERVE_CLIENT` | `true` | Set to `false` when running the API without static client serving. |
| `DAYSPLICE_LOG` | `false` | Enable Fastify request logging with sensitive headers redacted. |

### Verification commands

```sh
npm run check         # OpenSpec strict validation, typecheck, lint, Vitest, build, Playwright smoke test
npm run check:spec    # Validate OpenSpec specs and changes in strict mode
npm run typecheck     # Strict TypeScript checks across domain, contracts, client, server and tools
npm run lint          # ESLint + portable layer import/global boundary enforcement
npm run test          # Vitest unit, contract, boundary, client and service lifecycle tests
npm run test:e2e      # Playwright smoke test against the built single-process loopback server
npm run spec -- list  # Inspect active OpenSpec changes
```

Read [AGENTS.md](AGENTS.md) for the development workflow and [day review](openspec/changes/add-day-review/proposal.md) for the first proposed behavior.

## Working with coding agents

You can use Antigravity CLI, Claude Code, Codex, OpenCode, Pi or omp in this repository. They all read [AGENTS.md](AGENTS.md) and the same skills, so switching between them doesn't change the rules. [Agent setup](.agents/README.md) lists what each tool loads and how to add a skill.

Ask your agent to use the `review-daysplice-change` skill before you open a pull request. It runs the checks above and a local [CodeRabbit](https://docs.coderabbit.ai/cli) review, which needs the CodeRabbit CLI and a free account. CodeRabbit receives the diff, so keep real activity data out of it.

## Product direction

| Reference | What to borrow |
| --- | --- |
| [Dayflow](https://github.com/JerryZLiu/Dayflow) | A readable day of activity cards. Start with app and window events, without taking screenshots. |
| [Timing](https://timingapp.com/help/quick-start) and [reports](https://timingapp.com/help/reports) | Turn a timeline selection into a project entry. Let users choose the source of report totals. |
| [Memtime](https://www.memtime.com/how-it-works) | Keep private activity alongside the timesheet and offer different levels of detail. |
| [Toggl Track](https://support.toggl.com/en-us/article/the-timeline-feature-1txzwm1/) | Create an entry from captured activity in a calendar view. |
| [ActivityWatch](https://docs.activitywatch.net/en/latest/features/user-interface.html) | Reuse existing capture and device history. Focus this UI on reviewing and correcting the day. |
