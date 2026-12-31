# Agent setup

This repository works with six coding agents from one set of instructions. `AGENTS.md` has the rules and `.agents/skills/` has the workflows. Everything else in this table exists because one tool needs it.

| Tool | Reads instructions from | Reads skills from | Extra file in this repository |
| --- | --- | --- | --- |
| Antigravity CLI (`agy`) | `AGENTS.md` | `.agents/skills/` | None |
| Claude Code | `AGENTS.md` | `.claude/skills/` | Links in `.claude/skills/`, read denials in `.claude/settings.json` |
| Codex | `AGENTS.md` | `.agents/skills/` | None |
| OpenCode | `AGENTS.md` | `.agents/skills/` | Read denials in `opencode.json` |
| Pi | `AGENTS.md` | `.agents/skills/` | None |
| omp | `AGENTS.md` | `.agents/skills/` or `.claude/skills/` | `.omp/RULES.md` for subagents |

## Things to know

- Claude Code needs version 2.1.281 or later to read `AGENTS.md` in every setup. It stops reading it as soon as a `CLAUDE.md` or `CLAUDE.local.md` exists here, so don't add one without an `@AGENTS.md` import.
- Pi loads project skills only after you trust the project. Use `pi --approve` for a single run.
- Codex shows the model only the name of a skill, not its description. Pick a name that says what the skill does.
- omp does not pass `AGENTS.md` to its subagents. `.omp/RULES.md` tells them to read it.
- The read denials cover the local ActivityWatch folders, `data/` and `exports/`. They stop accidents. They are not a sandbox, because a shell command can still reach those files.

## Add or change a skill

Create `.agents/skills/<name>/SKILL.md` with the same `name` in its frontmatter, then link it for Claude Code:

```sh
ln -s ../../.agents/skills/<name> .claude/skills/<name>
```

`tests/boundaries/agent-setup.test.ts` fails when a link, a name or a path in `.coderabbit.yaml` is out of date.

## CodeRabbit skills

`coderabbit-review`, `coderabbit-autofix` and `coderabbit-config` come from [coderabbitai/skills](https://github.com/coderabbitai/skills) and are pinned in `skills-lock.json`. Don't edit them here, because the next update overwrites the change. To move to a newer release, replace the tag and review the diff:

```sh
npx skills@1.13.1 add coderabbitai/skills#v1.3.0 --project --agent claude-code codex \
  --skill coderabbit-review coderabbit-autofix coderabbit-config --yes
```

`coderabbit-secure` is left out because it manages Deep Scan through a hosted connection that this project doesn't use.

## UI/UX Pro Max skill

`ui-ux-pro-max` comes from [nextlevelbuilder/ui-ux-pro-max-skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) (MIT; see [the upstream license](licenses/ui-ux-pro-max.txt)) and is pinned in `skills-lock.json`. Don't edit it here, because the next update overwrites the change. Its search script uses `python3` (standard library only, no extra packages). Searches themselves make no network calls, though HTML files generated with `--preview` can include Google Fonts links (`fonts.googleapis.com` and `fonts.gstatic.com`).

We pin a commit after `v2.15.0` because `v2.15.0` hardcoded `${CLAUDE_PLUGIN_ROOT}/.claude/skills/...` in `SKILL.md`, whereas later commits resolve `scripts/search.py` relative to the skill directory so OpenCode, Claude Code and Codex all work from one copy. To update, replace the commit SHA or tag and review the diff:

```sh
npx skills@1.13.1 add nextlevelbuilder/ui-ux-pro-max-skill#c5bf3c9af7498dd38ffc0cf74b3c244208d42ea6 \
  --project --agent claude-code codex --skill ui-ux-pro-max --yes
```

The six sibling sub-skills in that repository (`banner-design`, `brand`, `design`, `design-system`, `slides`, `ui-styling`) are left out because they assume Tailwind/shadcn, marketing collateral, or `.cjs` token scripts that this project doesn't use.
