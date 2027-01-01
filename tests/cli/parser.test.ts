import { describe, expect, it } from "vitest";
import {
  assertCliLoopbackUrl,
  buildOpenBrowserCommand,
  CLI_COMMAND_TREE,
  formatCliHelp,
  formatCliVersion,
  formatHostForUrl,
  GLOBAL_OPTIONS,
  parseCliArgv,
  sanitizeTerminalText,
} from "../../src/cli/index.ts";

describe("CLI registry parser, help formatter, and safe browser/loopback helpers (#54)", () => {
  it("shows root help on bare invocation, subcommand help on --help and group commands, and version on -V/--version", () => {
    expect(parseCliArgv([], CLI_COMMAND_TREE, GLOBAL_OPTIONS)).toEqual({
      kind: "help",
      commandPath: [],
    });
    expect(parseCliArgv(["-h"], CLI_COMMAND_TREE, GLOBAL_OPTIONS)).toEqual({
      kind: "help",
      commandPath: [],
    });
    expect(parseCliArgv(["serve", "--help"], CLI_COMMAND_TREE, GLOBAL_OPTIONS)).toEqual({
      kind: "help",
      commandPath: ["serve"],
    });
    expect(parseCliArgv(["config"], CLI_COMMAND_TREE, GLOBAL_OPTIONS)).toEqual({
      kind: "help",
      commandPath: ["config"],
    });
    expect(parseCliArgv(["-V"], CLI_COMMAND_TREE, GLOBAL_OPTIONS)).toEqual({
      kind: "version",
    });
    expect(parseCliArgv(["serve", "--version"], CLI_COMMAND_TREE, GLOBAL_OPTIONS)).toEqual({
      kind: "version",
    });

    const rootHelp = formatCliHelp([], CLI_COMMAND_TREE, GLOBAL_OPTIONS, "0.1.0");
    expect(rootHelp).toContain("daysplice <command> [options]");
    expect(rootHelp).toContain("serve");
    expect(rootHelp).toContain("status");
    expect(rootHelp).toContain("config");
    expect(formatCliVersion("0.1.0")).toBe("daysplice v0.1.0 (contract v1.0)\n");
  });

  it("parses short, long, inline --flag=value, boolean, integer, and global options with bound handlerIds", () => {
    const parsedServe = parseCliArgv(
      [
        "--data-dir",
        "/tmp/custom",
        "serve",
        "-p",
        "43120",
        "--host=127.0.0.1",
        "--open",
        "--demo",
        "--quiet",
      ],
      CLI_COMMAND_TREE,
      GLOBAL_OPTIONS,
    );
    expect(parsedServe).toEqual({
      kind: "command",
      handlerId: "serve",
      commandPath: ["serve"],
      options: {
        "data-dir": "/tmp/custom",
        port: 43120,
        host: "127.0.0.1",
        open: true,
        demo: true,
        quiet: true,
      },
      positionals: [],
    });

    const parsedConfig = parseCliArgv(["config", "show", "--json"], CLI_COMMAND_TREE, GLOBAL_OPTIONS);
    expect(parsedConfig).toEqual({
      kind: "command",
      handlerId: "config.show",
      commandPath: ["config", "show"],
      options: { json: true },
      positionals: [],
    });

    expect(
      parseCliArgv(["config", "get", "icons.fetchOnline", "--json"], CLI_COMMAND_TREE, GLOBAL_OPTIONS),
    ).toEqual({
      kind: "command",
      handlerId: "config.get",
      commandPath: ["config", "get"],
      options: { json: true },
      positionals: ["icons.fetchOnline"],
    });

    expect(
      parseCliArgv(["config", "set", "icons.source", "duckduckgo"], CLI_COMMAND_TREE, GLOBAL_OPTIONS),
    ).toEqual({
      kind: "command",
      handlerId: "config.set",
      commandPath: ["config", "set"],
      options: {},
      positionals: ["icons.source", "duckduckgo"],
    });

    expect(
      parseCliArgv(["config", "unset", "reportingTimeZone"], CLI_COMMAND_TREE, GLOBAL_OPTIONS),
    ).toEqual({
      kind: "command",
      handlerId: "config.unset",
      commandPath: ["config", "unset"],
      options: {},
      positionals: ["reportingTimeZone"],
    });

    // Reject missing <value> or disallowed secret key at parse time
    expect(parseCliArgv(["config", "set", "icons.fetchOnline"], CLI_COMMAND_TREE, GLOBAL_OPTIONS)).toMatchObject({
      kind: "error",
    });
    expect(parseCliArgv(["config", "get", "activityWatchApiKey"], CLI_COMMAND_TREE, GLOBAL_OPTIONS)).toMatchObject({
      kind: "error",
    });
  });

  it("rejects unknown commands, unknown flags, empty string values, missing values, boolean values, out-of-range ints, and extra positionals", () => {
    expect(parseCliArgv(["nonexistent"], CLI_COMMAND_TREE, GLOBAL_OPTIONS)).toMatchObject({
      kind: "error",
    });
    expect(parseCliArgv(["serve", "--bogus"], CLI_COMMAND_TREE, GLOBAL_OPTIONS)).toMatchObject({
      kind: "error",
    });
    expect(parseCliArgv(["serve", "--port"], CLI_COMMAND_TREE, GLOBAL_OPTIONS)).toMatchObject({
      kind: "error",
    });
    expect(parseCliArgv(["serve", "--port=-1"], CLI_COMMAND_TREE, GLOBAL_OPTIONS)).toMatchObject({
      kind: "error",
    });
    expect(parseCliArgv(["serve", "--port", "-1"], CLI_COMMAND_TREE, GLOBAL_OPTIONS)).toMatchObject({
      kind: "error",
    });
    expect(parseCliArgv(["serve", "--open=true"], CLI_COMMAND_TREE, GLOBAL_OPTIONS)).toMatchObject({
      kind: "error",
    });
    expect(parseCliArgv(["serve", "--port", "70000"], CLI_COMMAND_TREE, GLOBAL_OPTIONS)).toMatchObject({
      kind: "error",
    });
    expect(parseCliArgv(["serve", "--port", "abc"], CLI_COMMAND_TREE, GLOBAL_OPTIONS)).toMatchObject({
      kind: "error",
    });
    expect(parseCliArgv(["serve", "--host="], CLI_COMMAND_TREE, GLOBAL_OPTIONS)).toMatchObject({
      kind: "error",
    });
    expect(parseCliArgv(["config", "show", "--data-dir", "   "], CLI_COMMAND_TREE, GLOBAL_OPTIONS)).toMatchObject({
      kind: "error",
    });
    expect(parseCliArgv(["status", "extra-arg"], CLI_COMMAND_TREE, GLOBAL_OPTIONS)).toMatchObject({
      kind: "error",
    });
    expect(parseCliArgv(["status", "--", "--extra"], CLI_COMMAND_TREE, GLOBAL_OPTIONS)).toMatchObject({
      kind: "error",
    });
  });

  it("enforces loopback-only URLs, absolute Windows browser path, redacted URL parse errors, IPv6 host formatting, and terminal sanitization", () => {
    expect(buildOpenBrowserCommand("http://127.0.0.1:43110/demo", "darwin")).toEqual({
      command: "open",
      args: ["http://127.0.0.1:43110/demo"],
    });
    expect(buildOpenBrowserCommand("http://localhost:43110/", "linux")).toEqual({
      command: "xdg-open",
      args: ["http://localhost:43110/"],
    });
    expect(
      buildOpenBrowserCommand("http://127.0.0.1:43110/", "win32", {
        SystemRoot: "D:\\Windows",
      }),
    ).toEqual({
      command: "D:\\Windows\\System32\\rundll32.exe",
      args: ["url.dll,FileProtocolHandler", "http://127.0.0.1:43110/"],
    });
    expect(buildOpenBrowserCommand("http://127.0.0.1:43110/", "win32", {})).toEqual({
      command: "C:\\Windows\\System32\\rundll32.exe",
      args: ["url.dll,FileProtocolHandler", "http://127.0.0.1:43110/"],
    });
    expect(() => buildOpenBrowserCommand("https://example.com/", "darwin")).toThrow(/non-loopback/);
    expect(() => assertCliLoopbackUrl("http://192.168.1.10:43110")).toThrow(/loopback host/);
    expect(() => assertCliLoopbackUrl("http://user:pass@127.0.0.1:43110")).toThrow(/credentials/);
    expect(assertCliLoopbackUrl("http://127.0.0.1:43110/")).toBe("http://127.0.0.1:43110");
    expect(assertCliLoopbackUrl("http://[::1]:43110/")).toBe("http://[::1]:43110");

    // Malformed URL with embedded password must NOT echo the raw secret in the error message
    let badUrlErr = "";
    try {
      assertCliLoopbackUrl("http://user:top-secret-pw@127.0.0.1:badport");
    } catch (error: unknown) {
      badUrlErr = error instanceof Error ? error.message : String(error);
    }
    expect(badUrlErr).toContain("Invalid Daysplice service URL");
    expect(badUrlErr).not.toContain("top-secret-pw");

    expect(formatHostForUrl("127.0.0.1")).toBe("127.0.0.1");
    expect(formatHostForUrl("::1")).toBe("[::1]");
    expect(formatHostForUrl("[::1]")).toBe("[::1]");
    expect(sanitizeTerminalText("1.0\x1b[31mFAKE\x07")).toBe("1.0[31mFAKE");
  });
});
