import { z } from "zod";

export const SAFE_BUCKET_ID_REGEX = /^[A-Za-z0-9._:@-]+$/;

export function isSafeBucketId(bucketId: string): boolean {
  if (bucketId.length === 0 || bucketId.length > 256) {
    return false;
  }
  if (bucketId === "." || bucketId === ".." || bucketId.includes("..")) {
    return false;
  }
  return SAFE_BUCKET_ID_REGEX.test(bucketId);
}

export const MAX_AW_EVENT_DURATION_SECONDS = 366 * 24 * 60 * 60;

const awEventIdRawSchema = z.union([z.number().int(), z.string()]).nullable().optional();

export const awBucketRawSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  client: z.string().min(1),
  hostname: z.string().min(1).max(256),
  created: z.iso.datetime({ offset: true }).optional(),
});

export const awBucketsMapRawSchema = z
  .record(z.string().min(1), awBucketRawSchema)
  .superRefine((buckets, ctx) => {
    for (const [key, bucket] of Object.entries(buckets)) {
      if (bucket.id !== key) {
        ctx.addIssue({
          code: "custom",
          message: "Bucket map key must match bucket.id.",
          path: [key, "id"],
        });
      }
    }
  });

export const awWindowEventRawSchema = z.object({
  id: awEventIdRawSchema,
  timestamp: z.iso.datetime({ offset: true }),
  duration: z.number().finite().nonnegative().max(MAX_AW_EVENT_DURATION_SECONDS),
  data: z.object({
    app: z.string().min(1),
    title: z.string(),
  }),
});

export const awAfkEventRawSchema = z.object({
  id: awEventIdRawSchema,
  timestamp: z.iso.datetime({ offset: true }),
  duration: z.number().finite().nonnegative().max(MAX_AW_EVENT_DURATION_SECONDS),
  data: z.object({
    status: z.enum(["afk", "not-afk"]),
  }),
});

export const awWebEventRawSchema = z.object({
  id: awEventIdRawSchema,
  timestamp: z.iso.datetime({ offset: true }),
  duration: z.number().finite().nonnegative().max(MAX_AW_EVENT_DURATION_SECONDS),
  data: z.object({
    url: z.string().nullable().optional(),
    incognito: z.boolean().nullable().optional(),
  }),
});

export const awWindowEventsArrayRawSchema = z.array(awWindowEventRawSchema);
export const awAfkEventsArrayRawSchema = z.array(awAfkEventRawSchema);
export const awWebEventsArrayRawSchema = z.array(awWebEventRawSchema);

export type AwBucketRaw = z.infer<typeof awBucketRawSchema>;
export type AwBucketsMapRaw = z.infer<typeof awBucketsMapRawSchema>;
export type AwWindowEventRaw = z.infer<typeof awWindowEventRawSchema>;
export type AwAfkEventRaw = z.infer<typeof awAfkEventRawSchema>;
export type AwWebEventRaw = z.infer<typeof awWebEventRawSchema>;
