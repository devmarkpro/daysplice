import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = process.cwd();

describe("Docker packaging and multi-registry publishing guardrails", () => {
  const nodeVersion = fs.readFileSync(path.join(repoRoot, ".node-version"), "utf8").trim();
  const dockerfile = fs.readFileSync(path.join(repoRoot, "Dockerfile"), "utf8");
  const dockerignore = fs.readFileSync(path.join(repoRoot, ".dockerignore"), "utf8");
  const composeYaml = fs.readFileSync(path.join(repoRoot, "compose.yaml"), "utf8");
  const workflow = fs.readFileSync(
    path.join(repoRoot, ".github/workflows/publish-docker.yml"),
    "utf8",
  );

  it("pins Dockerfile base images by SHA-256 digest matching .node-version and runs non-root", () => {
    expect(dockerfile).toMatch(
      new RegExp(`NODE_IMAGE=node:${nodeVersion.replaceAll(".", "\\.")}-alpine@sha256:[0-9a-f]{64}`),
    );
    expect(dockerfile).toMatch(/ALPINE_IMAGE=alpine:3\.\d+@sha256:[0-9a-f]{64}/);
    expect(dockerfile).toContain("USER 10001:10001");
    expect(dockerfile).toContain("DAYSPLICE_CONTAINER_MODE=true");
    expect(dockerfile).toContain("libstdc++.so.6");
    expect(dockerfile).toContain("libgcc_s.so.1");
    expect(dockerfile).toContain("libatomic.so.1");
    expect(dockerfile).toContain("/api/v1/health");
    expect(dockerfile).toContain("VOLUME [\"/data\"]");
    // Runtime stage must not invoke apk add (keeps image offline-reproducible and minimal)
    expect(dockerfile).not.toMatch(/\bapk\s+add\b/);
  });

  it("excludes personal data, secrets, and build artifacts in .dockerignore", () => {
    for (const required of [
      ".git",
      "node_modules",
      "dist",
      "data",
      "exports",
      "*.sqlite*",
      "*.db*",
      ".env*",
      "*.token",
      "*.key",
      "*.pem",
    ]) {
      expect(dockerignore, `.dockerignore must exclude "${required}"`).toContain(required);
    }
  });

  it("binds compose.yaml strictly to loopback 127.0.0.1 with hardened container flags", () => {
    expect(composeYaml).toContain('"127.0.0.1:43110:43110"');
    expect(composeYaml).not.toMatch(/-\s*"?43110:43110"?/);
    expect(composeYaml).toContain("read_only: true");
    expect(composeYaml).toContain("no-new-privileges:true");
    expect(composeYaml).toContain("host.docker.internal:host-gateway");
  });

  it("pins every GitHub Action in publish-docker.yml to a 40-char commit SHA and enforces tagging and registry rules", () => {
    const usesLines = [...workflow.matchAll(/^\s*(?:-\s+)?uses:\s*([^\s#]+)/gm)].map(
      (m) => m[1] ?? "",
    );
    expect(usesLines.length).toBeGreaterThanOrEqual(8);
    for (const ref of usesLines) {
      expect(ref, `Action "${ref}" must be pinned to a 40-char commit SHA`).toMatch(
        /@[0-9a-f]{40}$/,
      );
    }

    expect(workflow).toContain("workflow_call:");
    expect(workflow).toContain("should_push:");
    expect(workflow).toContain("github.event_name != 'pull_request' && needs.verify.outputs.should_push == 'true'");
    expect(workflow).toContain("platforms: linux/amd64,linux/arm64");
    expect(workflow).toContain("ghcr.io");
    expect(workflow).toContain("docker.io/");
    expect(workflow).toContain("tag.slice(1) !== pkg.version");
    expect(workflow).not.toMatch(/publish:[\s\S]*github\.event_name\s*==\s*'pull_request'/);
    expect(workflow).toContain("type=raw,value=nightly,enable=${{ steps.meta_inputs.outputs.is_main == 'true' }}");
    expect(workflow).toContain("type=sha,prefix=sha-,format=short,enable=${{ steps.meta_inputs.outputs.is_main == 'true' }}");
    expect(workflow).toContain("type=semver,pattern={{version}},enable=${{ steps.meta_inputs.outputs.is_main != 'true' }}");
    expect(workflow).toContain("type=semver,pattern={{major}}.{{minor}},enable=${{ steps.meta_inputs.outputs.is_stable_tag == 'true' }}");
    expect(workflow).toContain("type=raw,value=latest,enable=${{ steps.meta_inputs.outputs.is_stable_tag == 'true' }}");
    expect(workflow).toContain("scripts/verify-docker.mjs");
    expect(workflow).toContain("sbom: true");
    expect(workflow).toContain("provenance: mode=max");
  });
});
