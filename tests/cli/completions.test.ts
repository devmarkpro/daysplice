import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CLI_COMMAND_TREE,
  generateCompletionScript,
  GLOBAL_OPTIONS,
  runCli,
  SUPPORTED_COMPLETION_SHELLS,
  type CliCommandSpec,
  type CliIo,
  type CliOptionSpec,
  type CompletionShell,
} from "../../src/cli/index.ts";
import { CONFIG_SETTING_KEYS, MCP_ALL_SCOPES } from "../../src/contracts/index.ts";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-cli-comp-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function createBufferedIo(): {
  readonly io: Partial<CliIo>;
  readonly getStdout: () => string;
  readonly getStderr: () => string;
} {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    io: {
      writeStdout: (text) => stdout.push(text),
      writeStderr: (text) => stderr.push(text),
      env: {},
    },
    getStdout: () => stdout.join(""),
    getStderr: () => stderr.join(""),
  };
}

function collectRegistryTokens(
  root: CliCommandSpec,
  globalOptions: readonly CliOptionSpec[],
): {
  readonly commandNames: readonly string[];
  readonly options: readonly CliOptionSpec[];
  readonly enumValues: readonly string[];
} {
  const commandNames = new Set<string>();
  const optionMap = new Map<string, CliOptionSpec>();
  const enumValues = new Set<string>();

  for (const opt of globalOptions) {
    optionMap.set(opt.long, opt);
    for (const val of opt.enumValues ?? []) {
      enumValues.add(val);
    }
  }

  const visit = (node: CliCommandSpec, isRoot: boolean): void => {
    if (!isRoot) {
      commandNames.add(node.name);
    }
    for (const opt of node.options) {
      optionMap.set(opt.long, opt);
      for (const val of opt.enumValues ?? []) {
        enumValues.add(val);
      }
    }
    for (const pos of node.positionals ?? []) {
      for (const val of pos.enumValues ?? []) {
        enumValues.add(val);
      }
    }
    for (const sub of node.subcommands ?? []) {
      visit(sub, false);
    }
  };
  visit(root, true);

  return {
    commandNames: [...commandNames],
    options: [...optionMap.values()],
    enumValues: [...enumValues],
  };
}

function findShellExecutable(shell: CompletionShell): string | null {
  const locator = process.platform === "win32" ? "where" : "which";
  const result = spawnSync(locator, [shell], { encoding: "utf8" });
  if (result.status !== 0) {
    return null;
  }
  const firstLine = result.stdout.trim().split(/\r?\n/)[0]?.trim();
  return firstLine !== undefined && firstLine.length > 0 ? firstLine : null;
}

describe("CLI shell completions generated from CLI_COMMAND_TREE (#56)", () => {
  it("runs daysplice completion <zsh|bash|fish>, prints setup help, and exits 2 on invalid args or --json", async () => {
    for (const shell of SUPPORTED_COMPLETION_SHELLS) {
      const cap = createBufferedIo();
      expect(await runCli(["completion", shell], cap.io)).toBe(0);
      expect(cap.getStderr()).toBe("");
      expect(cap.getStdout()).toBe(generateCompletionScript(shell));
    }

    const helpCap = createBufferedIo();
    expect(await runCli(["completion", "--help"], helpCap.io)).toBe(0);
    expect(helpCap.getStdout()).toContain("~/.zsh/completions/_daysplice");
    expect(helpCap.getStdout()).toContain("bash-completion");
    expect(helpCap.getStdout()).toContain("daysplice.fish");

    for (const badArgs of [
      ["completion"],
      ["completion", "powershell"],
      ["completion", "zsh", "--json"],
      ["completion", "bash", "extra"],
    ]) {
      const cap = createBufferedIo();
      expect(await runCli(badArgs, cap.io)).toBe(2);
      expect(cap.getStderr()).toContain("Error:");
    }
  });

  it("deterministically covers every registered command, nested subcommand, short/long option, enum value, and path hint in zsh, bash, and fish", () => {
    const tokens = collectRegistryTokens(CLI_COMMAND_TREE, GLOBAL_OPTIONS);
    expect(tokens.commandNames).toEqual(
      expect.arrayContaining([
        "config",
        "show",
        "get",
        "set",
        "unset",
        "icons",
        "status",
        "refresh",
        "clear",
      ]),
    );
    expect(tokens.enumValues).toEqual(
      expect.arrayContaining([...MCP_ALL_SCOPES, ...CONFIG_SETTING_KEYS, "zsh", "bash", "fish"]),
    );

    for (const shell of SUPPORTED_COMPLETION_SHELLS) {
      const scriptA = generateCompletionScript(shell);
      const scriptB = generateCompletionScript(shell);
      expect(scriptA).toBe(scriptB);
      expect(scriptA.endsWith("\n")).toBe(true);

      for (const cmd of tokens.commandNames) {
        expect(scriptA, `${shell} missing command ${cmd}`).toContain(cmd);
      }

      for (const opt of tokens.options) {
        if (shell === "fish") {
          expect(scriptA, `fish missing -l ${opt.long}`).toContain(`-l ${opt.long}`);
          if (opt.short !== undefined) {
            expect(scriptA, `fish missing -s ${opt.short}`).toContain(`-s ${opt.short}`);
          }
        } else {
          expect(scriptA, `${shell} missing --${opt.long}`).toContain(`--${opt.long}`);
          if (opt.short !== undefined) {
            expect(scriptA, `${shell} missing -${opt.short}`).toContain(`-${opt.short}`);
          }
        }
      }

      for (const val of tokens.enumValues) {
        expect(scriptA, `${shell} missing enum value ${val}`).toContain(val);
      }
    }

    // Verify shell-specific completion constructs
    const zsh = generateCompletionScript("zsh");
    expect(zsh).toContain("#compdef daysplice");
    expect(zsh).toContain("_daysplice_opt_scopes()");
    expect(zsh).toContain("_sequence -s , compadd -a vals");
    expect(zsh).toContain("--data-dir=[");
    expect(zsh).toContain("_files -/");
    expect(zsh).toContain("_files'");

    const bash = generateCompletionScript("bash");
    expect(bash).toContain("complete -F _daysplice_completions daysplice");
    expect(bash).toContain("compopt -o filenames");
    expect(bash).toContain("compgen -d");
    expect(bash).toContain("compgen -f");
    expect(bash).toContain("_daysplice_ltrim_colon");
    expect(bash).toContain("_daysplice_complete_csv");

    const fish = generateCompletionScript("fish");
    expect(fish).toContain("complete -c daysplice -f");
    expect(fish).toContain("__fish_complete_directories");
    expect(fish).toContain(" -F ");
    expect(fish).toContain("__daysplice_complete_csv");
  });

  it("handles custom/minimal trees, escapes descriptions safely, and rejects unsafe registry identifiers", () => {
    const customTree: CliCommandSpec = {
      name: "daysplice",
      summary: "Custom root",
      description: "Custom root description",
      options: [],
      subcommands: [
        {
          name: "entries",
          summary: "Manage user's entries [v2]: fast & safe",
          description: "Manage entries",
          options: [],
          subcommands: [
            {
              name: "list",
              summary: "List entries' intervals (day/week)",
              description: "List entries",
              options: [
                {
                  long: "basis",
                  short: "b",
                  type: "string",
                  enumValues: ["edited", "observed"],
                  description: "Select 'edited' or 'observed' [default: edited]",
                },
                {
                  long: "export-dir",
                  type: "string",
                  pathHint: "dir",
                  description: "Directory for user's CSV exports",
                },
              ],
            },
          ],
        },
      ],
    };

    // Minimal empty leaf tree (no value flags, no global options) must still produce valid syntax
    const minimalTree: CliCommandSpec = {
      name: "daysplice",
      summary: "Minimal",
      description: "Minimal",
      options: [],
    };

    const tempDir = createTempDir();
    for (const shell of SUPPORTED_COMPLETION_SHELLS) {
      const script = generateCompletionScript(shell, customTree, GLOBAL_OPTIONS);
      expect(script).toContain("entries");
      expect(script).toContain("list");
      expect(script).toContain("edited");
      expect(script).toContain("observed");
      expect(script).toContain(shell === "fish" ? "-l export-dir" : "--export-dir");

      const minimalScript = generateCompletionScript(shell, minimalTree, []);
      const exe = findShellExecutable(shell);
      if (exe !== null) {
        for (const [label, content] of [
          ["custom", script],
          ["minimal", minimalScript],
        ] as const) {
          const scriptPath = path.join(tempDir, `${label}.${shell}`);
          fs.writeFileSync(scriptPath, content, "utf8");
          expect(() => execFileSync(exe, ["-n", scriptPath], { stdio: "pipe" })).not.toThrow();
        }
      }
    }

    // Hostile registry identifiers or enum values must be rejected to prevent shell injection
    const hostileCmdTree: CliCommandSpec = {
      name: "daysplice",
      summary: "Bad",
      description: "Bad",
      options: [],
      subcommands: [
        {
          name: "bad$(whoami)",
          summary: "Injected",
          description: "Injected",
          options: [],
        },
      ],
    };
    const hostileEnumTree: CliCommandSpec = {
      name: "daysplice",
      summary: "Bad enum",
      description: "Bad enum",
      options: [
        {
          long: "mode",
          type: "string",
          enumValues: ["ok", "$(id)"],
          description: "Mode",
        },
      ],
    };
    for (const shell of SUPPORTED_COMPLETION_SHELLS) {
      expect(() => generateCompletionScript(shell, hostileCmdTree, [])).toThrow(/Unsafe CLI registry/);
      expect(() => generateCompletionScript(shell, hostileEnumTree, [])).toThrow(/Unsafe CLI registry/);
    }
  });

  it("passes native syntax checks and behavioral runtime completion checks in installed shells (bash, zsh, fish)", () => {
    const tempDir = createTempDir();
    let checkedSyntaxCount = 0;

    for (const shell of SUPPORTED_COMPLETION_SHELLS) {
      const exe = findShellExecutable(shell);
      if (exe === null) {
        continue;
      }
      checkedSyntaxCount += 1;
      const scriptPath = path.join(tempDir, `daysplice.${shell}`);
      fs.writeFileSync(scriptPath, generateCompletionScript(shell), "utf8");
      const syntax = spawnSync(exe, ["-n", scriptPath], { encoding: "utf8" });
      expect(syntax.status, `${shell} -n failed: ${syntax.stderr}`).toBe(0);
    }

    if (process.platform !== "win32") {
      expect(checkedSyntaxCount).toBeGreaterThanOrEqual(1);
    }

    // Real Bash runtime behavioral checks (simulating Readline COMP_WORDBREAKS with `:` and `=`)
    const bashExe = findShellExecutable("bash");
    if (bashExe !== null) {
      const bashScript = path.join(tempDir, "daysplice.bash");
      fs.writeFileSync(bashScript, generateCompletionScript("bash"), "utf8");

      const probe = spawnSync(
        bashExe,
        [
          "-c",
          [
            `source "${bashScript}"`,
            "COMP_WORDBREAKS=' \"><=;|&(:'",
            // 1. Global flag before nested subcommand
            'COMP_WORDS=(daysplice --data-dir /tmp mcp "")',
            "COMP_CWORD=4",
            "_daysplice_completions",
            'printf "nested=%s\\n" "${COMPREPLY[*]}"',
            // 2. Colon-split scope completion (`--scopes read:dev<TAB>`) trims `read:` prefix for Readline
            "COMP_WORDS=(daysplice mcp token create --scopes read : dev)",
            "COMP_CWORD=7",
            "_daysplice_completions",
            'printf "colon=%s\\n" "${COMPREPLY[*]}"',
            // 3. Inline `--scopes=read:devices,read:t<TAB>` with `=` and `:` wordbreaks
            "COMP_WORDS=(daysplice mcp token create --scopes = read : devices,read : t)",
            "COMP_CWORD=10",
            "_daysplice_completions",
            'printf "inline_csv=%s\\n" "${COMPREPLY[*]}"',
            // 4. Filled positional argument does not repeat `zsh bash fish`
            'COMP_WORDS=(daysplice completion zsh "")',
            "COMP_CWORD=3",
            "_daysplice_completions",
            'printf "pos_done=%s\\n" "${COMPREPLY[*]}"',
          ].join("\n"),
        ],
        { encoding: "utf8" },
      );
      expect(probe.status, probe.stderr).toBe(0);
      expect(probe.stdout).toContain("nested=setup serve token");
      expect(probe.stdout).toContain("colon=devices");
      expect(probe.stdout).toContain("inline_csv=timeline titles");
      expect(probe.stdout).toContain("pos_done=\n");
    }

    // Real Fish runtime behavioral checks when fish is installed
    const fishExe = findShellExecutable("fish");
    if (fishExe !== null) {
      const fishScript = path.join(tempDir, "daysplice.fish");
      fs.writeFileSync(fishScript, generateCompletionScript("fish"), "utf8");

      const probe = spawnSync(
        fishExe,
        [
          "-c",
          [
            `source "${fishScript}"`,
            "printf 'nested=%s\\n' (string join ',' -- (complete -C'daysplice --data-dir /tmp mcp ' | string replace -r '\\t.*' ''))",
            "printf 'space_csv=%s\\n' (string join ';' -- (complete -C'daysplice mcp token create --scopes read:devices,read:t' | string replace -r '\\t.*' ''))",
            "printf 'inline_csv=%s\\n' (string join ';' -- (complete -C'daysplice mcp token create --scopes=read:devices,read:t' | string replace -r '\\t.*' ''))",
            "printf 'pos_done=%s\\n' (string join ',' -- (complete -C'daysplice completion zsh ' | string replace -r '\\t.*' ''))",
          ].join("\n"),
        ],
        { encoding: "utf8" },
      );
      expect(probe.status, probe.stderr).toBe(0);
      expect(probe.stdout).toContain("nested=serve,setup,token");
      expect(probe.stdout).toContain("space_csv=read:devices,read:timeline;read:devices,read:titles");
      expect(probe.stdout).toContain(
        "inline_csv=--scopes=read:devices,read:timeline;--scopes=read:devices,read:titles",
      );
      expect(probe.stdout).toContain("pos_done=\n");
    }

    // Real Zsh function loading check when zsh is installed
    const zshExe = findShellExecutable("zsh");
    if (zshExe !== null) {
      const zshScript = path.join(tempDir, "daysplice.zsh");
      fs.writeFileSync(zshScript, generateCompletionScript("zsh"), "utf8");

      const probe = spawnSync(
        zshExe,
        [
          "-fc",
          [
            "compdef() { :; }",
            `source "${zshScript}"`,
            "whence -f _daysplice >/dev/null",
            "whence -f _daysplice_mcp_token_create >/dev/null",
            "whence -f _daysplice_opt_scopes >/dev/null",
            "print ok",
          ].join("\n"),
        ],
        { encoding: "utf8" },
      );
      expect(probe.status, probe.stderr).toBe(0);
      expect(probe.stdout.trim()).toBe("ok");
    }
  });
});
