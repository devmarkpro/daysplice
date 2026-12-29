import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = process.cwd();
const skillsDir = path.join(repoRoot, ".agents/skills");
const claudeSkillsDir = path.join(repoRoot, ".claude/skills");
const skillNames = fs.readdirSync(skillsDir).sort();

const IGNORED_DIRECTORIES = new Set([".git", "node_modules", "dist", "coverage", "worktrees"]);

function listFiles(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (IGNORED_DIRECTORIES.has(entry.name)) {
      return [];
    }
    const fullPath = path.join(directory, entry.name);
    return entry.isDirectory() ? listFiles(fullPath) : [path.relative(repoRoot, fullPath)];
  });
}

function readFrontmatterField(markdown: string, field: string): string | undefined {
  const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(markdown)?.[1];
  return new RegExp(`^${field}: (.+)$`, "m").exec(frontmatter ?? "")?.[1];
}

describe("shared agent setup", () => {
  it.each(skillNames)("exposes the %s skill to every harness", (name) => {
    const markdown = fs.readFileSync(path.join(skillsDir, name, "SKILL.md"), "utf8");
    const description = readFrontmatterField(markdown, "description") ?? "";

    expect(readFrontmatterField(markdown, "name")).toBe(name);
    expect(description.length).toBeGreaterThan(0);
    expect(description.length).toBeLessThanOrEqual(1024);

    const claudeEntry = path.join(claudeSkillsDir, name);
    expect(fs.lstatSync(claudeEntry).isSymbolicLink()).toBe(true);
    expect(fs.realpathSync(claudeEntry)).toBe(fs.realpathSync(path.join(skillsDir, name)));
  });

  it("has no Claude Code skill that other harnesses cannot see", () => {
    expect(fs.readdirSync(claudeSkillsDir).sort()).toEqual(skillNames);
  });

  it("keeps AGENTS.md readable by Codex and Claude Code", () => {
    // Codex stops reading project instructions at 32 KiB by default.
    expect(fs.statSync(path.join(repoRoot, "AGENTS.md")).size).toBeLessThan(32 * 1024);

    // Claude Code ignores AGENTS.md when a CLAUDE.md exists, unless that file imports it.
    // Imports resolve from the file that contains them.
    for (const [candidate, requiredImport] of [
      ["CLAUDE.md", "@AGENTS.md"],
      [".claude/CLAUDE.md", "@../AGENTS.md"],
    ] as const) {
      const filePath = path.join(repoRoot, candidate);
      if (fs.existsSync(filePath)) {
        expect(fs.readFileSync(filePath, "utf8").split("\n")).toContain(requiredImport);
      }
    }
  });

  it("points every CodeRabbit path at files that exist", () => {
    const config = fs.readFileSync(path.join(repoRoot, ".coderabbit.yaml"), "utf8");
    const declared = config.match(/^\s*(?:- )?(?:path|files):/gm) ?? [];
    const globs = [...config.matchAll(/^\s*- (?:path|files): "(.+)"$/gm)].map(
      (match) => match[1] ?? "",
    );
    const files = listFiles(repoRoot);
    // Empty until the first OpenSpec change is archived.
    const mayBeEmpty = new Set(["openspec/specs/**/*.md"]);

    // Fails when an entry uses another YAML style, so no path goes unchecked.
    expect(globs.length).toBeGreaterThan(0);
    expect(globs).toHaveLength(declared.length);
    const stale = globs.filter(
      (glob) => !mayBeEmpty.has(glob) && !files.some((file) => path.matchesGlob(file, glob)),
    );
    expect(stale).toEqual([]);
  });
});
