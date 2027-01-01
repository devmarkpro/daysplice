import type { FastifyInstance, FastifyReply } from "fastify";
import {
  AI_PROVIDERS_ENDPOINT_PATH,
  CONTRACT_VERSION,
  aiProviderIdV1Schema,
  parseApiErrorResponseV1,
  patchAiProviderSettingsRequestV1Schema,
  testAiProviderRequestV1Schema,
  type AiProviderTestResponseV1,
  type AiProvidersResponseV1,
} from "../../contracts/index.ts";
import { AiSettingsValidationError } from "../ai/index.ts";
import { ConfigFileSafetyError } from "../configStore.ts";
import { registerAiPolicyRoutes, type AiPolicyRouteOptions } from "./aiPolicy.ts";
import { registerAutopilotRoutes } from "./autopilot.ts";

export type AiRouteOptions = AiPolicyRouteOptions;

export function registerAiRoutes(app: FastifyInstance, options: AiRouteOptions): void {
  registerAiPolicyRoutes(app, options);
  registerAutopilotRoutes(app, options);
  // Reading detected local AI providers requires an authenticated UI session and
  // strictly rejects Bearer / MCP tokens and anonymous callers.
  app.get(
    AI_PROVIDERS_ENDPOINT_PATH,
    async (request, reply): Promise<AiProvidersResponseV1 | FastifyReply> => {
      if (request.headers.authorization !== undefined) {
        return reply.code(403).send(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: "forbidden",
            message: "Bearer and MCP tokens cannot access local AI provider settings.",
          }),
        );
      }

      const session = options.uiSessions.getSessionFromRequest(request);
      if (session === null) {
        return reply.code(401).send(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: "unauthorized",
            message: "An authenticated UI session is required to inspect local AI providers.",
          }),
        );
      }

      const controller = new AbortController();
      const onClose = () => {
        if (!reply.raw.writableEnded) {
          controller.abort();
        }
      };
      reply.raw.on("close", onClose);
      try {
        return await options.aiService.getProvidersResponse({ signal: controller.signal });
      } finally {
        reply.raw.off("close", onClose);
      }
    },
  );

  // Encapsulate AI mutations so UI session, CSRF, Origin, and MCP token rejection run in
  // preParsing before Fastify parses any JSON request body.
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
      AI_PROVIDERS_ENDPOINT_PATH,
      async (request, reply): Promise<AiProvidersResponseV1 | FastifyReply> => {
        const parsed = patchAiProviderSettingsRequestV1Schema.safeParse(request.body);
        if (!parsed.success) {
          return reply.code(400).send(
            parseApiErrorResponseV1({
              contractVersion: CONTRACT_VERSION,
              code: "invalid-request",
              message:
                "Invalid AI provider settings payload. Executable paths can only be configured in owner-only config.json.",
            }),
          );
        }

        try {
          return await options.aiService.updateSettings(parsed.data);
        } catch (error: unknown) {
          if (error instanceof AiSettingsValidationError) {
            return reply.code(400).send(
              parseApiErrorResponseV1({
                contractVersion: CONTRACT_VERSION,
                code: "invalid-request",
                message: error.message,
              }),
            );
          }

          const isSafetyError =
            error instanceof ConfigFileSafetyError ||
            (error instanceof Error &&
              /symbolic link|overly broad permissions|chmod 600|owned by the current user|regular file/i.test(
                error.message,
              ));
          const message = isSafetyError
            ? "Unable to save AI settings because local config.json failed safety checks (permissions or symlink). Inspect with `daysplice config show`."
            : "Unable to persist AI provider settings to local config.json.";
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

    mutationApp.post<{ Params: { readonly id: string } }>(
      `${AI_PROVIDERS_ENDPOINT_PATH}/:id/test`,
      async (request, reply): Promise<AiProviderTestResponseV1 | FastifyReply> => {
        const parsedId = aiProviderIdV1Schema.safeParse(request.params.id);
        if (!parsedId.success) {
          return reply.code(400).send(
            parseApiErrorResponseV1({
              contractVersion: CONTRACT_VERSION,
              code: "invalid-request",
              message: "Unknown AI provider id. Expected one of: claude, codex, agy, opencode.",
            }),
          );
        }

        const parsedBody = testAiProviderRequestV1Schema.safeParse(request.body ?? {});
        if (!parsedBody.success) {
          return reply.code(400).send(
            parseApiErrorResponseV1({
              contractVersion: CONTRACT_VERSION,
              code: "invalid-request",
              message:
                "Invalid AI provider test payload. Only allowlisted model and effort overrides are accepted; executable paths are forbidden.",
            }),
          );
        }

        const controller = new AbortController();
        const onClose = () => {
          if (!reply.raw.writableEnded) {
            controller.abort();
          }
        };
        reply.raw.on("close", onClose);

        try {
          return await options.aiService.testProvider(parsedId.data, parsedBody.data, {
            signal: controller.signal,
          });
        } catch (error: unknown) {
          if (error instanceof AiSettingsValidationError) {
            return reply.code(400).send(
              parseApiErrorResponseV1({
                contractVersion: CONTRACT_VERSION,
                code: "invalid-request",
                message: error.message,
              }),
            );
          }
          return reply.code(500).send(
            parseApiErrorResponseV1({
              contractVersion: CONTRACT_VERSION,
              code: "internal-error",
              message: "Unexpected error while testing the local AI provider.",
            }),
          );
        } finally {
          reply.raw.off("close", onClose);
        }
      },
    );
  });
}
