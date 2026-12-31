import { createDayspliceClient, type ClientTransport } from "../../src/client/api/index.ts";
import { createApp } from "../../src/server/app.ts";
import {
  createUiSessionManager,
  type McpTokenConfigInput,
} from "../../src/server/auth/index.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import { createInMemoryTimelineRepository } from "../../src/server/storage/index.ts";
import { startFakeActivityWatch } from "./fakeActivityWatch.ts";

export async function createLiveClientTestHarness(options?: {
  readonly nowIso?: string;
  readonly reportingTimeZone?: string;
  readonly mcpTokens?: readonly McpTokenConfigInput[];
}) {
  const nowIso = options?.nowIso ?? "2026-03-09T18:00:00.000Z";
  const reportingTimeZone = options?.reportingTimeZone ?? "America/New_York";

  const fakeAw = await startFakeActivityWatch({ clipEventsToQueryRange: true });
  const uiSessions = createUiSessionManager({ now: () => new Date(nowIso) });
  const issued = uiSessions.issueSession();
  const repo = createInMemoryTimelineRepository({ now: () => new Date(nowIso) });

  const app = await createApp(
    resolveServerConfig({
      serveClient: false,
      reportingTimeZone,
      activityWatchUrl: fakeAw.url,
      now: () => new Date(nowIso),
      ...(options?.mcpTokens !== undefined ? { mcpTokens: options.mcpTokens } : {}),
    }),
    { timelineRepository: repo, uiSessionManager: uiSessions },
  );

  const transport: ClientTransport = {
    async request(req) {
      const injected = await app.inject({
        method: req.method,
        url: req.path,
        headers: {
          host: "127.0.0.1:43110",
          origin: "http://127.0.0.1:43110",
          cookie: `daysplice_ui_session=${issued.session.sessionId}`,
          ...(req.headers ?? {}),
          ...(req.body !== undefined ? { "content-type": "application/json" } : {}),
        },
        ...(req.body !== undefined ? { payload: JSON.stringify(req.body) } : {}),
      });
      return {
        status: injected.statusCode,
        body: injected.body.length > 0 ? JSON.parse(injected.body) : null,
      };
    },
  };

  return {
    app,
    client: createDayspliceClient(transport),
    repo,
    fakeAw,
    async close() {
      await app.close();
      await fakeAw.close();
    },
  };
}
