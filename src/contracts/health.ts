import { z } from "zod";
import { CONTRACT_VERSION } from "./version.ts";

export { CONTRACT_VERSION };
export const HEALTH_ENDPOINT_PATH = "/api/v1/health" as const;

export const healthResponseV1Schema = z.object({
  contractVersion: z.literal(CONTRACT_VERSION),
  service: z.literal("daysplice"),
  status: z.literal("ok"),
  appVersion: z.string().min(1),
  reportingTimeZone: z.string().min(1),
  activityWatchMode: z.literal("not-contacted"),
  checkedAt: z.iso.datetime(),
});

export type HealthResponseV1 = z.infer<typeof healthResponseV1Schema>;

export function parseHealthResponseV1(input: unknown): HealthResponseV1 {
  return healthResponseV1Schema.parse(input);
}
