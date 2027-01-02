import { generateVAPIDKeys, sendNotification, type PushSubscription, type VapidKeys } from "web-push";

export { generateVAPIDKeys };
export type PushSender = (subscription: PushSubscription, keys: VapidKeys, runId: string, topic: string) => Promise<number>;

export const sendPush: PushSender = async (subscription, keys, runId, topic) => {
  try {
    // The provider sees the topic. Never derive it from the local run ID.
    const result = await sendNotification(subscription, runId, {
      vapidDetails: { ...keys, subject: "https://github.com/devmarkpro/daysplice" },
      TTL: 3600, timeout: 5000, topic,
    });
    return result.statusCode;
  } catch (error) {
    // Provider errors may contain the full endpoint. Keep only the HTTP status.
    return error instanceof Error && "statusCode" in error && typeof error.statusCode === "number" ? error.statusCode : 0;
  }
};
