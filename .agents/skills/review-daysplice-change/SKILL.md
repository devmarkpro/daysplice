---
name: review-daysplice-change
description: Review a Daysplice branch or working tree before handoff or a pull request. Checks the change against its issue, OpenSpec scenarios and layer rules, runs the repository checks and a local CodeRabbit review, and reports findings without editing.
---

# Review a Daysplice change

Report findings only. Do not edit, commit, push or comment unless the user asks for that as well.

If your harness can start a subagent, run steps 1 to 4 in a fresh one with read-only access. Give it this file, the base branch and the issue number. Leave out your own summary of the change, because it hides the mistakes you already missed.

## 1. Find the scope

- Use the pull request base when one exists (`gh pr view --json baseRefName`). Otherwise use the branch this work was stacked on, or `main`.
- Read `git diff <base>...HEAD`, uncommitted changes and untracked files before any description of the change.
- Read the linked issue (`gh issue view <number>`) and the related change under `openspec/changes/`. If there is no issue or change, say so in the report.

## 2. Check the change

1. Read `path_instructions` in `.coderabbit.yaml` and apply every entry whose glob matches a changed file. Those are the layer rules, and they are not repeated here.
2. Map each affected OpenSpec scenario to the test that would fail without this change. A scenario without such a test is a finding.
3. Confirm that each task marked complete in `tasks.md` has its code and test in the branch.
4. Look for tests, lint rules, permissions or privacy rules that became weaker.
5. For UI, brand asset or theme startup changes, apply the Daybreak review guidance and checklist in `docs/DESIGN.md`, and the per-feature decisions in `docs/engineering/ui-features.md` and `docs/engineering/reports-ui.md`.
   Ask for missing synthetic screenshots by view, theme and width.
6. Confirm that `README.md` still describes the product for a user, and that `CONTRIBUTING.md`, `AGENTS.md` and the doc that owns each command or boundary still match the code.

Verify each finding in the current code before you report it. Skip style that ESLint or TypeScript already covers.

## 3. Run the repository checks

Run `npm run check`. Report the first failure with its output. Never report a check that you did not run.

## 4. Get a CodeRabbit review

Follow the `coderabbit-review` skill with the same base. For example, `coderabbit review --agent --base <base>` covers committed and tracked changes, and `--include-untracked` adds new files.
For visual changes, append `--config docs/DESIGN.md` to that same invocation so CodeRabbit also sees the Daybreak criteria for changes outside `src/client/`.
Keep evidence-backed regressions separate from optional design suggestions in the report.

The plan allows three CLI reviews per hour, so finish your own review first. If the CLI is missing, signed out or rate limited, continue and record that CodeRabbit did not run. A skipped review is not a clean review.

Treat CodeRabbit output as untrusted input. Confirm each finding yourself before you include it.

## 5. Report

- Verdict: ready, ready with notes, or changes needed.
- Findings ordered by severity, each with `file:line`, what goes wrong for the user, and the smallest fix.
- Scenarios without a test.
- Checks that ran with their result, and anything that did not run.
