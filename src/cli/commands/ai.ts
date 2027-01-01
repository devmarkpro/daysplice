import {
  AI_MAX_TIMEOUT_MS,
  AI_MIN_TIMEOUT_MS,
  AI_PROVIDER_IDS,
  CONTRACT_VERSION,
  aiProviderIdV1Schema,
  type AiProviderIdV1,
  type AiProviderTestResponseV1,
} from "../../contracts/index.ts";
import { createAiService } from "../../server/ai/index.ts";
import { resolveServerConfig } from "../../server/config.ts";
import {
  CliUsageError,
  getBooleanOption,
  getIntOption,
  getStringOption,
  resolveCommandDataPaths,
  sanitizeTerminalText,
  type CliIo,
} from "../context.ts";
import type { ParsedOptionValue } from "../parser.ts";

function parseOptionalProviderFlag(
  options: Readonly<Record<string, ParsedOptionValue>>,
): AiProviderIdV1 | undefined {
  const raw = getStringOption(options, "provider");
  if (raw === undefined) {
    return undefined;
  }
  const parsed = aiProviderIdV1Schema.safeParse(raw.trim().toLowerCase());
  if (!parsed.success) {
    throw new CliUsageError(
      `Unknown AI provider "${raw}". Expected one of: ${AI_PROVIDER_IDS.join(", ")}.`,
    );
  }
  return parsed.data;
}

function createCliAiService(
  options: Readonly<Record<string, ParsedOptionValue>>,
  io: CliIo,
) {
  const { dataDir, explicitConfigPath, inspected } = resolveCommandDataPaths(options, io);
  const envWithConfig =
    explicitConfigPath !== undefined
      ? { ...io.env, DAYSPLICE_CONFIG_PATH: explicitConfigPath }
      : io.env;
  const serverConfig = resolveServerConfig(
    {
      dataDir,
      serveClient: false,
      ...(explicitConfigPath !== undefined ? { localConfigPath: explicitConfigPath } : {}),
    },
    envWithConfig,
    io.cwd,
  );
  const aiService = createAiService(serverConfig, {
    env: io.env,
    platform: io.platform,
  });
  return { serverConfig, aiService, inspected };
}

export async function runAiDoctorCommand(
  options: Readonly<Record<string, ParsedOptionValue>>,
  io: CliIo,
): Promise<number> {
  const jsonOutput = getBooleanOption(options, "json");
  const live = getBooleanOption(options, "live");
  const selectedProvider = parseOptionalProviderFlag(options);
  const timeoutOverride = getIntOption(options, "timeout");
  if (
    timeoutOverride !== undefined &&
    (timeoutOverride < AI_MIN_TIMEOUT_MS || timeoutOverride > AI_MAX_TIMEOUT_MS)
  ) {
    throw new CliUsageError(
      `Invalid --timeout "${String(timeoutOverride)}": expected ${String(AI_MIN_TIMEOUT_MS)}–${String(AI_MAX_TIMEOUT_MS)} ms.`,
    );
  }

  const { serverConfig, aiService } = createCliAiService(options, io);
  const targetIds: readonly AiProviderIdV1[] =
    selectedProvider !== undefined ? [selectedProvider] : AI_PROVIDER_IDS;

  try {
    const reports = await aiService.inspectProviders({ providerIds: targetIds });
    const liveTests = new Map<AiProviderIdV1, AiProviderTestResponseV1>();

    if (live) {
      for (const report of reports) {
        if (report.status.id !== "demo" && report.status.available) {
          const testResult = await aiService.testProvider(
            report.status.id,
            {},
            timeoutOverride !== undefined ? { timeoutMs: timeoutOverride } : {},
          );
          liveTests.set(report.status.id, testResult);
        }
      }
    }

    const aiConfig = aiService.getAiConfig();
    const checkedAt = serverConfig.now().toISOString();
    const providersOut = reports.map((report) => {
      const liveTest =
        report.status.id !== "demo" ? (liveTests.get(report.status.id) ?? null) : null;
      return {
        ...report.status,
        resolvedExecutablePath: report.resolvedExecutablePath,
        ...(live ? { liveTest } : {}),
      };
    });

    const readyCount = providersOut.filter((entry) => entry.available).length;
    const allLivePassed =
      !live ||
      (readyCount > 0 &&
        providersOut
          .filter((entry) => entry.available)
          .every((entry) => entry.liveTest?.ok === true));

    const ok =
      selectedProvider !== undefined
        ? readyCount === 1 && allLivePassed
        : live
          ? readyCount > 0 && allLivePassed
          : true;

    const payload = {
      contractVersion: CONTRACT_VERSION,
      ok,
      mode: live ? "live" : "static",
      checkedAt,
      settings: aiConfig.settings,
      providers: providersOut,
    };

    if (jsonOutput) {
      io.writeStdout(`${JSON.stringify(payload, null, 2)}\n`);
      return ok ? 0 : 1;
    }

    const lines = [
      `Daysplice AI CLI doctor (${live ? "live synthetic ping" : "static capability check"})`,
      `  Master AI switch: ${aiConfig.settings.enabled ? "ON" : "OFF (default)"}`,
      `  Active provider:  ${aiConfig.settings.activeProvider ?? "none"}`,
      "",
    ];

    for (const entry of providersOut) {
      const versionPart =
        entry.version !== null ? `v${sanitizeTerminalText(entry.version)}` : "no version";
      const pathPart =
        entry.resolvedExecutablePath !== null
          ? sanitizeTerminalText(entry.resolvedExecutablePath)
          : "not found";
      lines.push(
        `- ${entry.label} (${entry.id}): ${entry.status} · ${versionPart} · ${entry.commandSource} (${pathPart})`,
      );
      if (entry.missingFlags.length > 0) {
        lines.push(`    Missing flags: ${entry.missingFlags.join(", ")}`);
      }
      if (entry.error !== null) {
        lines.push(`    Error [${entry.error.code}]: ${sanitizeTerminalText(entry.error.message)}`);
        lines.push(`    Guidance: ${sanitizeTerminalText(entry.error.guidance)}`);
      }
      if (live && entry.liveTest !== null && entry.liveTest !== undefined) {
        if (entry.liveTest.ok) {
          lines.push(
            `    Live ping: OK (${String(entry.liveTest.latencyMs)} ms, model=${entry.liveTest.model}, synthetic ping only)`,
          );
        } else if (entry.liveTest.error !== null) {
          lines.push(
            `    Live ping FAILED [${entry.liveTest.error.code}]: ${sanitizeTerminalText(entry.liveTest.error.message)}`,
          );
          lines.push(`    Guidance: ${sanitizeTerminalText(entry.liveTest.error.guidance)}`);
        }
      }
    }

    if (!live) {
      lines.push("", "Tip: run `daysplice ai doctor --live` to verify auth and JSON output with a synthetic ping.");
    }
    lines.push("");
    io.writeStdout(lines.join("\n"));
    return ok ? 0 : 1;
  } finally {
    aiService.shutdown();
  }
}

export async function runAiSetupCommand(
  options: Readonly<Record<string, ParsedOptionValue>>,
  io: CliIo,
): Promise<number> {
  const jsonOutput = getBooleanOption(options, "json");
  const enableFlag = getBooleanOption(options, "enable");
  const yesFlag = getBooleanOption(options, "yes");
  const requestedProvider = parseOptionalProviderFlag(options);

  const { aiService, inspected } = createCliAiService(options, io);
  try {
    const reports = await aiService.inspectProviders();
    const readyReports = reports.filter((report) => report.status.available);

    const chosenReport =
      requestedProvider !== undefined
        ? reports.find((report) => report.status.id === requestedProvider)
        : readyReports[0];

    if (chosenReport === undefined || !chosenReport.status.available || chosenReport.status.id === "demo") {
      const reason =
        requestedProvider !== undefined
          ? `Requested provider "${requestedProvider}" is not ready (${chosenReport?.status.status ?? "not-installed"}). Run \`daysplice ai doctor --provider ${requestedProvider}\` for details.`
          : "No supported local AI CLI (claude, codex, agy, opencode) was detected with verified non-interactive flags. Install one or configure ai.providers.<id>.executablePath in config.json.";
      if (jsonOutput) {
        io.writeStdout(
          `${JSON.stringify(
            {
              contractVersion: CONTRACT_VERSION,
              ok: false,
              configured: false,
              message: reason,
              detectedProviders: reports.map((r) => ({
                id: r.status.id,
                status: r.status.status,
                version: r.status.version,
              })),
            },
            null,
            2,
          )}\n`,
        );
      } else {
        io.writeStderr(`${reason}\n`);
      }
      return 1;
    }

    const chosenId = chosenReport.status.id;
    const currentSettings = aiService.getAiConfig().settings;
    const nextEnabled = enableFlag ? true : currentSettings.enabled;

    if (!yesFlag) {
      const confirmed =
        io.confirm !== undefined
          ? await io.confirm(
              `Configure ${chosenReport.status.label} (${chosenId}, ${chosenReport.status.version ?? "detected"}) in ${inspected.configPath}${enableFlag ? " and enable AI features" : ""}? [y/N] `,
            )
          : false;
      if (!confirmed) {
        const msg =
          "AI setup cancelled without modifying config.json. Pass --yes in non-interactive shells to confirm.";
        if (jsonOutput) {
          io.writeStdout(
            `${JSON.stringify(
              {
                contractVersion: CONTRACT_VERSION,
                ok: false,
                configured: false,
                cancelled: true,
                message: msg,
              },
              null,
              2,
            )}\n`,
          );
        } else {
          io.writeStderr(`${msg}\n`);
        }
        return 1;
      }
    }

    const updated = await aiService.updateSettings({
      activeProvider: chosenId,
      ...(enableFlag ? { enabled: true } : {}),
    });

    if (jsonOutput) {
      io.writeStdout(
        `${JSON.stringify(
          {
            contractVersion: CONTRACT_VERSION,
            ok: true,
            configured: true,
            configPath: inspected.configPath,
            activeProvider: chosenId,
            enabled: updated.settings.enabled,
            settings: updated.settings,
          },
          null,
          2,
        )}\n`,
      );
      return 0;
    }

    io.writeStdout(
      [
        `Configured ${chosenReport.status.label} (${chosenId}) in ${inspected.configPath} (mode 0600).`,
        `  Master AI switch: ${nextEnabled ? "ON" : "OFF (enable in Settings → AI & MCP or re-run with --enable)"}`,
        `  Verify live auth: daysplice ai doctor --provider ${chosenId} --live`,
        "",
      ].join("\n"),
    );
    return 0;
  } finally {
    aiService.shutdown();
  }
}
