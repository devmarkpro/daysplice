import { z } from "zod";

export const WATCHER_FEATURES = ["daily-brief", "session-titles", "classify-rules", "autopilot"] as const;
export const watcherKey = z.string().regex(/^[a-f0-9]{64}$/);
export const watcherMode = z.enum(["auto", "off", "name", "directory", "domain", "short"]);
export const watcherChoices = z.array(z.strictObject({
  source: z.union([watcherKey, z.literal("all")]),
  feature: z.enum([...WATCHER_FEATURES, "mcp"]).optional(),
  field: z.string().min(1).max(192).optional(),
  mode: watcherMode,
})).max(512).refine((rows) => new Set(rows.map((row) => JSON.stringify([row.source, row.feature, row.field]))).size === rows.length);
export const watcherHint = z.strictObject({
  watcher: z.string().min(1).max(80),
  type: z.string().min(1).max(80),
  relation: z.enum(["contributing", "overlapping", "unverified"]),
  fields: z.record(z.string().min(1).max(192), z.union([z.string().min(1).max(120), z.number().finite(), z.boolean()])),
});
export type WatcherChoice = z.infer<typeof watcherChoices>[number];
export type WatcherHint = z.infer<typeof watcherHint>;
export type WatcherMode = z.infer<typeof watcherMode>;
