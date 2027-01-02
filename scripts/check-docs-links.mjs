#!/usr/bin/env node
// Fails when a relative link or anchor in a tracked Markdown file does not resolve.
//
// Documentation is split across CONTRIBUTING.md, docs/guide, docs/reference,
// docs/engineering and AGENTS.md. Moving a page is cheap; leaving a broken link
// behind is not, so this check runs in CI next to the type and lint checks.
//
// Parsing uses a CommonMark parser and GitHub's own slugger, so code spans, fences,
// Setext headings, reference definitions and repeated headings behave as on GitHub.

import fs from "node:fs";
import path from "node:path";
import GithubSlugger from "github-slugger";
import { fromMarkdown } from "mdast-util-from-markdown";
import { toString } from "mdast-util-to-string";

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

const HTML_ANCHOR = /<a\s[^>]*\b(?:id|name)="([^"]+)"/g;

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
    // Shared skills are linked into .claude/skills. statSync follows the link, so
    // a linked directory is scanned instead of being treated as a file.
    if (fs.statSync(fullPath).isDirectory()) {
      return listMarkdownFiles(fullPath);
    }
    return relativePath.endsWith(".md") ? [relativePath] : [];
  });
}

function walk(node, visit) {
  visit(node);
  for (const child of node.children ?? []) {
    walk(child, visit);
  }
}

// Heading anchors come from the rendered heading text, exactly as GitHub builds
// them, and explicit HTML ids keep their literal value.
function collectAnchors(markdown) {
  const anchors = new Set();
  const slugger = new GithubSlugger();
  walk(fromMarkdown(markdown), (node) => {
    if (node.type === "heading") {
      anchors.add(slugger.slug(toString(node)));
    } else if (node.type === "html") {
      for (const match of node.value.matchAll(HTML_ANCHOR)) {
        anchors.add(match[1]);
      }
    }
  });
  return anchors;
}

// Inline links, images and reference definitions. Code is never parsed as a link,
// so examples inside code spans and fences are skipped automatically.
function collectLinks(markdown) {
  const links = [];
  walk(fromMarkdown(markdown), (node) => {
    if ((node.type === "link" || node.type === "image" || node.type === "definition") && node.url) {
      links.push(node.url);
    }
  });
  return links;
}

// The parser percent-encodes destinations, so a path with a space reads as %20.
function decode(value, decoder) {
  try {
    return decoder(value);
  } catch {
    return value;
  }
}

function check() {
  const anchorCache = new Map();
  const problems = [];
  const files = listMarkdownFiles(repoRoot);

  const anchorsFor = (relativePath) => {
    if (!anchorCache.has(relativePath)) {
      const absolutePath = path.join(repoRoot, relativePath);
      const isMarkdownFile = relativePath.endsWith(".md") && fs.statSync(absolutePath).isFile();
      anchorCache.set(relativePath, isMarkdownFile ? collectAnchors(fs.readFileSync(absolutePath, "utf8")) : undefined);
    }
    return anchorCache.get(relativePath);
  };

  for (const file of files) {
    const markdown = fs.readFileSync(path.join(repoRoot, file), "utf8");
    for (const link of collectLinks(markdown)) {
      if (EXTERNAL.test(link)) {
        continue;
      }
      const hashIndex = link.indexOf("#");
      const target = decode(hashIndex === -1 ? link : link.slice(0, hashIndex), decodeURI);
      const anchor = hashIndex === -1 ? "" : decode(link.slice(hashIndex + 1), decodeURIComponent);
      const targetFile = target === "" ? file : path.posix.relative(repoRoot, path.posix.join(path.posix.dirname(file), target));

      if (!fs.existsSync(path.join(repoRoot, targetFile))) {
        problems.push(`${file} -> ${link} (missing file ${targetFile})`);
        continue;
      }
      if (anchor === "") {
        continue;
      }
      const anchors = anchorsFor(targetFile);
      // GitHub resolves a heading fragment regardless of case.
      if (anchors && !anchors.has(anchor) && !anchors.has(anchor.toLowerCase())) {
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
