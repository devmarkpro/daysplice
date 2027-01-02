import { z } from "zod";
import { isoCalendarDateV1Schema } from "./timeline.ts";

export const notificationEvents = ["exceptions", "projects", "categories", "assignments", "titles", "rules", "reports"] as const;
const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const notificationPolicy = z.strictObject({
  mode: z.enum(["off", "exceptions", "digest", "every", "selected"]),
  selected: z.array(z.enum(notificationEvents)).max(notificationEvents.length),
  quietStart: clock, quietEnd: clock, digestTime: clock,
});
export type NotificationPolicy = z.infer<typeof notificationPolicy>;
export type NotificationEvent = typeof notificationEvents[number];
export const notificationCursor = z.strictObject({ since: z.number().int().nonnegative(), seen: z.array(z.uuid()).max(100),
  digestDate: isoCalendarDateV1Schema.nullable() });
export type NotificationCursor = z.infer<typeof notificationCursor>;
