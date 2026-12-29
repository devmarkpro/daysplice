import {
  HEALTH_ENDPOINT_PATH,
  parseHealthResponseV1,
  type HealthResponseV1,
} from "../../contracts/health.ts";
import type { ClientTransport } from "./transport.ts";

export class DayspliceApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "DayspliceApiError";
    this.status = status;
  }
}

export interface DayspliceClient {
  getHealth(signal?: AbortSignal): Promise<HealthResponseV1>;
}

export function createDayspliceClient(transport: ClientTransport): DayspliceClient {
  return {
    async getHealth(signal?: AbortSignal): Promise<HealthResponseV1> {
      const response = await transport.request({
        method: "GET",
        path: HEALTH_ENDPOINT_PATH,
        ...(signal !== undefined ? { signal } : {}),
      });

      if (response.status < 200 || response.status >= 300) {
        throw new DayspliceApiError(
          `Health check failed with status ${String(response.status)}.`,
          response.status,
        );
      }

      try {
        return parseHealthResponseV1(response.body);
      } catch {
        throw new DayspliceApiError(
          "The local Daysplice service returned an unexpected health response.",
          response.status,
        );
      }
    },
  };
}
