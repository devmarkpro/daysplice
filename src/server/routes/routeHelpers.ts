import type { FastifyReply } from "fastify";
import {
  CONTRACT_VERSION,
  parseApiErrorResponseV1,
  type ApiErrorResponseV1,
} from "../../contracts/index.ts";
import type { ActivityWatchAdapterError } from "../activitywatch/index.ts";

export function createResponseAbortSignal(reply: FastifyReply): {
  readonly signal: AbortSignal;
  readonly cleanup: () => void;
} {
  const controller = new AbortController();
  const onClose = (): void => {
    if (!reply.raw.writableEnded) {
      controller.abort();
    }
  };
  reply.raw.once("close", onClose);
  return {
    signal: controller.signal,
    cleanup: () => {
      reply.raw.off("close", onClose);
    },
  };
}

export function sendAdapterError(
  reply: FastifyReply,
  error: ActivityWatchAdapterError,
): FastifyReply {
  const payload: ApiErrorResponseV1 = parseApiErrorResponseV1({
    contractVersion: CONTRACT_VERSION,
    code: error.code,
    message: error.message,
  });
  return reply.code(error.httpStatus).send(payload);
}
