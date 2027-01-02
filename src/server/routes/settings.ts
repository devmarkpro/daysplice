import type { FastifyInstance, FastifyReply } from "fastify";
import {
  CONTRACT_VERSION,
  getPatchSettingsValidationMessage,
  parseApiErrorResponseV1,
  parseSettingsResponseV1,
  patchSettingsRequestV1Schema,
  SETTINGS_ENDPOINT_PATH,
  type SettingsResponseV1,
  type SettingsServiceSummaryV1,
} from "../../contracts/index.ts";
import type { UiSessionManager } from "../auth/index.ts";
import { ConfigFileSafetyError } from "../configStore.ts";
import type { RuntimeSettingsStore } from "../settingsStore.ts";

export interface SettingsRouteOptions {
  readonly uiSessions: UiSessionManager;
  readonly settingsStore: RuntimeSettingsStore;
  readonly getSettingsServiceSummary: () => SettingsServiceSummaryV1;
}

function buildSettingsResponse(options: SettingsRouteOptions): SettingsResponseV1 {
  return parseSettingsResponseV1({
    contractVersion: CONTRACT_VERSION,
    settings: options.settingsStore.getSettings(),
    service: options.getSettingsServiceSummary(),
    paths: options.settingsStore.inspectPaths(),
  });
}

export function registerSettingsRoutes(
  app: FastifyInstance,
  options: SettingsRouteOptions,
): void {
  // Reading local paths and settings metadata requires an authenticated UI session
  // and strictly rejects Bearer/MCP tokens and anonymous callers.
  app.get(
    SETTINGS_ENDPOINT_PATH,
    async (request, reply): Promise<SettingsResponseV1 | FastifyReply> => {
      if (request.headers.authorization !== undefined) {
        return reply.code(403).send(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: "forbidden",
            message: "Bearer and MCP tokens cannot access UI settings.",
          }),
        );
      }

      const session = options.uiSessions.getSessionFromRequest(request);
      if (session === null) {
        return reply.code(401).send(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: "unauthorized",
            message: "An authenticated UI session is required to read settings.",
          }),
        );
      }

      return buildSettingsResponse(options);
    },
  );

  // Encapsulate PATCH so UI session, CSRF, and MCP rejection run in preParsing
  // before Fastify parses any JSON request body.
  void app.register(async (mutationApp) => {
    mutationApp.addHook("preParsing", async (request, reply, payload) => {
      const auth = options.uiSessions.verifyMutationRequest(request);
      if (!auth.ok) {
        return reply.code(auth.status).send(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: auth.code,
            message: auth.message,
          }),
        );
      }
      return payload;
    });

    mutationApp.patch(
      SETTINGS_ENDPOINT_PATH,
      async (request, reply): Promise<SettingsResponseV1 | FastifyReply> => {
        const parsed = patchSettingsRequestV1Schema.safeParse(request.body);
        if (!parsed.success) {
          return reply.code(400).send(
            parseApiErrorResponseV1({
              contractVersion: CONTRACT_VERSION,
              code: "invalid-request",
              message: getPatchSettingsValidationMessage(
                parsed.error,
                "Invalid settings update payload. Only editable runtime preferences (icons.enabled, icons.fetchOnline, icons.source, review.foldGapsUnderSeconds) can be modified from the UI.",
              ),
            }),
          );
        }

        try {
          await options.settingsStore.updateSettings(parsed.data);
          return buildSettingsResponse(options);
        } catch (error: unknown) {
          const isSafetyError =
            error instanceof ConfigFileSafetyError ||
            (error instanceof Error &&
              /symbolic link|overly broad permissions|chmod 600|owned by the current user|regular file/i.test(
                error.message,
              ));
          const message = isSafetyError
            ? "Unable to save settings because local config.json failed safety checks (permissions or symlink). Inspect with `daysplice config show`."
            : "Unable to persist settings to local config.json.";
          return reply.code(500).send(
            parseApiErrorResponseV1({
              contractVersion: CONTRACT_VERSION,
              code: "internal-error",
              message,
            }),
          );
        }
      },
    );
  });
}
