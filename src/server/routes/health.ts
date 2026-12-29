import type { FastifyInstance } from "fastify";
import {
  CONTRACT_VERSION,
  HEALTH_ENDPOINT_PATH,
  parseHealthResponseV1,
  type HealthResponseV1,
} from "../../contracts/health.ts";

export interface HealthRouteOptions {
  readonly appVersion: string;
  readonly reportingTimeZone: string;
  readonly now: () => Date;
}

export function registerHealthRoutes(
  app: FastifyInstance,
  options: HealthRouteOptions,
): void {
  app.get(HEALTH_ENDPOINT_PATH, async (): Promise<HealthResponseV1> => {
    return parseHealthResponseV1({
      contractVersion: CONTRACT_VERSION,
      service: "daysplice",
      status: "ok",
      appVersion: options.appVersion,
      reportingTimeZone: options.reportingTimeZone,
      activityWatchMode: "not-contacted",
      checkedAt: options.now().toISOString(),
    });
  });
}
