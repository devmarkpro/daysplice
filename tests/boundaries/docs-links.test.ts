import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const checker = path.resolve("scripts/check-docs-links.mjs");
const temporaryRoots: string[] = [];

// Runs the checker against a throwaway tree so each case controls every Markdown file it sees.
function checkTree(files: Record<string, string>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-docs-links-"));
  temporaryRoots.push(root);
  for (const [relativePath, content] of Object.entries(files)) {
    const fullPath = path.join(root, relativePath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content);
  }
  const result = spawnSync(process.execPath, [checker], { cwd: root, encoding: "utf8" });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Each case is a tree whose links all resolve on GitHub, so the checker must accept it.
const validTrees: [name: string, files: Record<string, string>][] = [
  [
    "relative links to existing files and headings",
    {
      "README.md": "See [the guide](docs/guide.md#find-an-interval) and [below](#try-it).\n\n## Try it\n",
      "docs/guide.md": "# Guide\n\n## Find an interval\n",
    },
  ],
  [
    "underscores from code in a heading anchor",
    {
      "README.md": "See [the variable](#daysplice_aw_url) and [the draft note](#draft-entries).\n\n## `DAYSPLICE_AW_URL`\n\n## _Draft_ entries\n",
    },
  ],
  [
    "numbered repeated headings",
    { "README.md": "Jump to [the second setup](#setup-1).\n\n## Setup\n\n## Setup\n" },
  ],
  [
    "reserved suffixes for repeated headings",
    { "README.md": "Jump to [the third one](#setup-1-1).\n\n## Setup\n\n## Setup\n\n## Setup-1\n" },
  ],
  [
    "Setext headings and literal HTML anchors",
    { "README.md": "See [setup](#setup) and [details](#setup.details).\n\nSetup\n-----\n\n<a id=\"setup.details\"></a>\n" },
  ],
  [
    "links inside multi-backtick code spans and fences with trailing text",
    { "README.md": "Example: ``[x](missing-inline.md)``\n\n~~~md\n~~~ not a closing fence\n[y](missing-fenced.md)\n~~~\n" },
  ],
  [
    "links inside code and in archived OpenSpec changes",
    {
      "README.md": "Example: `[x](missing-inline.md)`\n\n```md\n[y](missing-fenced.md)\n```\n",
      "openspec/changes/archive/2026-01-01-old/proposal.md": "[z](missing-archived.md)\n",
    },
  ],
];

describe("documentation link check", () => {
  it.each(validTrees)("accepts %s", (_name, files) => {
    const result = checkTree(files);

    expect(result.output).toContain("Documentation links resolve.");
    expect(result.status).toBe(0);
  });

  it("reports a link to a missing file", () => {
    const result = checkTree({ "README.md": "See [the guide](docs/missing.md).\n" });

    expect(result.status).toBe(1);
    expect(result.output).toContain("README.md -> docs/missing.md (missing file docs/missing.md)");
  });

  it("reports a link to a missing heading", () => {
    const result = checkTree({
      "README.md": "See [the guide](docs/guide.md#old-heading).\n",
      "docs/guide.md": "# Guide\n\n## New heading\n",
    });

    expect(result.status).toBe(1);
    expect(result.output).toContain("missing anchor #old-heading in docs/guide.md");
  });

  it("reads angle-bracket destinations and reference definitions with a title", () => {
    const result = checkTree({
      "README.md": "See [the guide](<docs/guide.md>) and [the old page][old].\n\n[old]: docs/old.md \"Old page\"\n",
      "docs/guide.md": "# Guide\n",
    });

    expect(result.status).toBe(1);
    expect(result.output).toContain("README.md -> docs/old.md (missing file docs/old.md)");
    expect(result.output).not.toContain("docs/guide.md (missing");
  });
});
