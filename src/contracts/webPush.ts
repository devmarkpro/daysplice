import { z } from "zod";
import { notificationPolicy } from "./notifications.ts";
import { CONTRACT_VERSION } from "./version.ts";

export const pushPath = "/api/v1/ai/push";
const publicKey = z.string().regex(/^B[A-Za-z0-9_-]{86}$/);
// Accept only opaque provider paths, not general URLs, alternate ports or redirects.
const endpoint = z.string().max(2048).regex(
  /^https:\/\/(?:fcm\.googleapis\.com\/(?:fcm\/send|wp)|updates\.push\.services\.mozilla\.com\/wpush\/v[12]|web\.push\.apple\.com)\/[A-Za-z0-9_:-]+$/,
);
export const pushSubscription = z.strictObject({
  endpoint,
  keys: z.strictObject({ p256dh: publicKey, auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/) }),
});
export const pushCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("key") }),
  z.strictObject({ action: z.literal("status"), id: z.uuid() }),
  z.strictObject({ action: z.literal("remove"), id: z.uuid() }),
  z.strictObject({ action: z.literal("enroll"), id: z.uuid(), publicKey, subscription: pushSubscription,
    policy: notificationPolicy.refine((policy) => policy.mode !== "off") }),
]);
export const pushResponse = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION), active: z.boolean(), publicKey: publicKey.optional(),
});
export type PushCommand = z.infer<typeof pushCommand>;
export type PushResponse = z.infer<typeof pushResponse>;
export type PushRequest = (command: PushCommand) => Promise<PushResponse>;
