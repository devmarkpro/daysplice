#!/usr/bin/env node
// Fails when a relative link or anchor in a tracked Markdown file does not resolve.
//
// Documentation is split across CONTRIBUTING.md, docs/guide, docs/reference,
// docs/engineering and AGENTS.md. Moving a page is cheap; leaving a broken link
// behind is not, so this check runs in CI next to the type and lint checks.

import fs from "node:fs";
import path from "node:path";

const repoRoot = process.cwd();

const IGNORED_DIRECTORIES = new Set([
  ".git",
  "node_modules",
  "dist",
  "coverage",
  "test-results",
  "playwright-report",
  "data",
  "exports",
  "worktrees",
]);

// Archived changes are history. Their links described the repository as it was
// on the day they shipped, so they are not repaired retroactively.
const IGNORED_DIRECTORY_PREFIXES = ["openspec/changes/archive"];

// Relative links only. External URLs are not fetched from CI.
const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

function listMarkdownFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (IGNORED_DIRECTORIES.has(entry.name)) {
      return [];
    }
    const fullPath = path.join(directory, entry.name);
    const relativePath = path.relative(repoRoot, fullPath).split(path.sep).join("/");
    if (IGNORED_DIRECTORY_PREFIXES.some((prefix) => relativePath === prefix || relativePath.startsWith(`${prefix}/`))) {
      return [];
    }
    // Shared skills are linked into .claude/skills, so the a real directory check
    // follows links instead of reporting the link target as a file.
    if (fs.statSync(fullPath).isDirectory()) {
      return listMarkdownFiles(fullPath);
    }
    return relativePath.endsWith(".md") ? [relativePath] : [];
  });
}

// GitHub slugger: lowercase, drop punctuation, spaces become hyphens.
export function slugifyHeading(text) {
  return text
    .trim()
    .toLowerCase()
    .replace(/[`*_~]/g, "")
    .replace(/[^\p{L}\p{N}\- ]/gu, "")
    .replace(/ /g, "-");
}

// Fenced blocks contain examples, not links. Track the fence state per line so
// the scan stays linear and also handles an unclosed block at the end of a file.
function stripFencedCode(markdown) {
  const kept = [];
  let openFence = null;
  for (const line of markdown.split("\n")) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (openFence === null) {
      if (marker) {
        openFence = marker[1];
        continue;
      }
      kept.push(line);
    } else if (marker && marker[1][0] === openFence[0] && marker[1].length >= openFence.length) {
      openFence = null;
    }
  }
  return kept.join("\n");
}

// Inline code is stripped from link scanning only. Headings keep it, because
// GitHub includes the code text in the anchor it generates.
function stripCode(markdown) {
  return stripFencedCode(markdown).replace(/`[^`\n]*`/g, "");
}

// Reads the text of an ATX heading, or undefined when the line is not one.
function parseHeading(line) {
  let index = 0;
  while (index < 3 && line[index] === " ") {
    index += 1;
  }
  let hashes = 0;
  while (line[index] === "#") {
    index += 1;
    hashes += 1;
  }
  if (hashes === 0 || hashes > 6) {
    return undefined;
  }
  if (line[index] !== " " && line[index] !== "\t") {
    return undefined;
  }
  // A closing sequence of hashes is not part of the text. Trim it by index so a
  // heading made of hashes cannot backtrack a repeated group.
  let text = line.slice(index).trim();
  let end = text.length;
  while (end > 0 && text[end - 1] === "#") {
    end -= 1;
  }
  if (end < text.length) {
    const beforeHashes = text.slice(0, end);
    const trimmed = beforeHashes.trimEnd();
    // Closing hashes only count when whitespace separates them from the text.
    if (trimmed.length < beforeHashes.length) {
      text = trimmed;
    }
  }
  return text;
}

function collectAnchors(markdown) {
  const anchors = new Set();
  for (const line of stripFencedCode(markdown).split("\n")) {
    const heading = parseHeading(line);
    if (heading !== undefined) {
      anchors.add(slugifyHeading(heading));
    }
    // HTML anchors are used by generated pages and explicit targets.
    for (const match of line.matchAll(/<a\s+(?:name|id)="([^"]+)"/g)) {
      anchors.add(slugifyHeading(match[1]));
    }
  }
  return anchors;
}

// Returns the index of the ")" that ends a link destination, or -1. Parentheses
// inside the destination are balanced, and a title is left to the caller.
function findDestinationEnd(text, start) {
  let depth = 0;
  for (let index = start; index < text.length; index += 1) {
    const character = text[index];
    if (character === "\n") {
      return -1;
    }
    if (character === "(") {
      depth += 1;
      continue;
    }
    if (character === ")") {
      if (depth === 0) {
        return index;
      }
      depth -= 1;
      continue;
    }
    if ((character === " " || character === "\t") && depth === 0) {
      // What follows is an optional title, so the destination ends here.
      return index;
    }
  }
  return -1;
}

function collectLinks(markdown) {
  const links = [];
  const text = stripCode(markdown);
  let index = text.indexOf("](");
  while (index !== -1) {
    const end = findDestinationEnd(text, index + 2);
    const raw = text.slice(index + 2, end === -1 ? index + 2 : end).trim();
    if (raw.length > 0) {
      links.push(raw);
    }
    index = text.indexOf("](", end === -1 ? index + 2 : end + 1);
  }
  // Reference-style definitions, e.g. [label]: ../docs/thing.md
  for (const match of text.matchAll(/^ {0,3}\[[^\]]+\]:\s*(\S+)$/gm)) {
    links.push(match[1]);
  }
  return links;
}

function check() {
  const anchorCache = new Map();
  const problems = [];
  const files = listMarkdownFiles(repoRoot);

  const anchorsFor = (relativePath) => {
    if (!anchorCache.has(relativePath)) {
      const absolutePath = path.join(repoRoot, relativePath);
      anchorCache.set(
        relativePath,
        fs.existsSync(absolutePath) ? collectAnchors(fs.readFileSync(absolutePath, "utf8")) : undefined,
      );
    }
    return anchorCache.get(relativePath);
  };

  for (const file of files) {
    const markdown = fs.readFileSync(path.join(repoRoot, file), "utf8");
    for (const link of collectLinks(markdown)) {
      if (EXTERNAL.test(link)) {
        continue;
      }
      const [target, anchor] = link.split("#");
      const targetFile = target === "" ? file : path.posix.relative(repoRoot, path.posix.join(path.posix.dirname(file), target));

      if (!fs.existsSync(path.join(repoRoot, targetFile))) {
        problems.push(`${file} -> ${link} (missing file ${targetFile})`);
        continue;
      }
      if (!anchor) {
        continue;
      }
      const anchors = anchorsFor(targetFile);
      if (anchors && !anchors.has(anchor.toLowerCase())) {
        problems.push(`${file} -> ${link} (missing anchor #${anchor} in ${targetFile})`);
      }
    }
  }

  return problems;
}

const problems = check();

if (problems.length > 0) {
  console.error(`Found ${problems.length} broken documentation link${problems.length === 1 ? "" : "s"}:`);
  for (const problem of problems) {
    console.error(`  ${problem}`);
  }
  process.exit(1);
}

console.log("Documentation links resolve.");
