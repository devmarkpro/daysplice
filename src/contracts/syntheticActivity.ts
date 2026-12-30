import { z } from "zod";
import { CONTRACT_VERSION } from "./version.ts";

export const syntheticBucketTypeV1Schema = z.enum(["currentwindow", "afkstatus"]);

export const syntheticBucketV1Schema = z.object({
  id: z.string().min(1),
  type: syntheticBucketTypeV1Schema,
  client: z.string().min(1),
  hostname: z.string().min(1),
  created: z.iso.datetime(),
});

export const syntheticDeviceV1Schema = z.object({
  deviceId: z.string().min(1),
  hostname: z.string().min(1),
  displayName: z.string().min(1),
  windowBucketId: z.string().min(1),
  afkBucketId: z.string().min(1).nullable(),
});

export const syntheticWindowEventDataV1Schema = z.object({
  app: z.string().min(1),
  title: z.string(),
});

export const syntheticWindowEventV1Schema = z.object({
  id: z.number().int().positive(),
  timestamp: z.iso.datetime({ offset: true }),
  durationSeconds: z.number().nonnegative(),
  data: syntheticWindowEventDataV1Schema,
});

export const syntheticAfkStatusV1Schema = z.enum(["afk", "not-afk"]);

export const syntheticAfkEventDataV1Schema = z.object({
  status: syntheticAfkStatusV1Schema,
});

export const syntheticAfkEventV1Schema = z.object({
  id: z.number().int().positive(),
  timestamp: z.iso.datetime({ offset: true }),
  durationSeconds: z.number().nonnegative(),
  data: syntheticAfkEventDataV1Schema,
});

export const syntheticDateRangeV1Schema = z
  .object({
    startDate: z.iso.date(),
    endDate: z.iso.date(),
  })
  .superRefine((range, ctx) => {
    if (range.endDate < range.startDate) {
      ctx.addIssue({
        code: "custom",
        message: "endDate must be on or after startDate.",
        path: ["endDate"],
      });
    }
  });

export const syntheticActivityDatasetV1Schema = z
  .object({
    contractVersion: z.literal(CONTRACT_VERSION),
    datasetId: z.string().min(1),
    description: z.string().min(1),
    synthetic: z.literal(true),
    reportingTimeZone: z.string().min(1),
    dateRange: syntheticDateRangeV1Schema,
    devices: z.array(syntheticDeviceV1Schema).min(1),
    buckets: z.array(syntheticBucketV1Schema).min(1),
    windowEventsByBucket: z.record(z.string().min(1), z.array(syntheticWindowEventV1Schema)),
    afkEventsByBucket: z.record(z.string().min(1), z.array(syntheticAfkEventV1Schema)),
  })
  .superRefine((dataset, ctx) => {
    const bucketById = new Map<string, (typeof dataset.buckets)[number]>();
    for (const [index, bucket] of dataset.buckets.entries()) {
      if (bucketById.has(bucket.id)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate bucket id "${bucket.id}".`,
          path: ["buckets", index, "id"],
        });
      }
      bucketById.set(bucket.id, bucket);
    }

    const seenDeviceIds = new Set<string>();
    for (const [index, device] of dataset.devices.entries()) {
      if (seenDeviceIds.has(device.deviceId)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate deviceId "${device.deviceId}".`,
          path: ["devices", index, "deviceId"],
        });
      }
      seenDeviceIds.add(device.deviceId);

      const windowBucket = bucketById.get(device.windowBucketId);
      if (windowBucket === undefined || windowBucket.type !== "currentwindow") {
        ctx.addIssue({
          code: "custom",
          message: `Device "${device.deviceId}" references missing or non-window bucket "${device.windowBucketId}".`,
          path: ["devices", index, "windowBucketId"],
        });
      } else if (windowBucket.hostname !== device.hostname) {
        ctx.addIssue({
          code: "custom",
          message: `Device "${device.deviceId}" window bucket hostname mismatch.`,
          path: ["devices", index, "windowBucketId"],
        });
      }

      if (device.afkBucketId !== null) {
        const afkBucket = bucketById.get(device.afkBucketId);
        if (afkBucket === undefined || afkBucket.type !== "afkstatus") {
          ctx.addIssue({
            code: "custom",
            message: `Device "${device.deviceId}" references missing or non-afk bucket "${device.afkBucketId}".`,
            path: ["devices", index, "afkBucketId"],
          });
        } else if (afkBucket.hostname !== device.hostname) {
          ctx.addIssue({
            code: "custom",
            message: `Device "${device.deviceId}" afk bucket hostname mismatch.`,
            path: ["devices", index, "afkBucketId"],
          });
        }
      }
    }

    for (const bucketId of Object.keys(dataset.windowEventsByBucket)) {
      const bucket = bucketById.get(bucketId);
      if (bucket === undefined || bucket.type !== "currentwindow") {
        ctx.addIssue({
          code: "custom",
          message: `windowEventsByBucket key "${bucketId}" must reference a declared currentwindow bucket.`,
          path: ["windowEventsByBucket", bucketId],
        });
      }
    }

    for (const bucketId of Object.keys(dataset.afkEventsByBucket)) {
      const bucket = bucketById.get(bucketId);
      if (bucket === undefined || bucket.type !== "afkstatus") {
        ctx.addIssue({
          code: "custom",
          message: `afkEventsByBucket key "${bucketId}" must reference a declared afkstatus bucket.`,
          path: ["afkEventsByBucket", bucketId],
        });
      }
    }
  });

export type SyntheticBucketTypeV1 = z.infer<typeof syntheticBucketTypeV1Schema>;
export type SyntheticBucketV1 = z.infer<typeof syntheticBucketV1Schema>;
export type SyntheticDeviceV1 = z.infer<typeof syntheticDeviceV1Schema>;
export type SyntheticWindowEventDataV1 = z.infer<typeof syntheticWindowEventDataV1Schema>;
export type SyntheticWindowEventV1 = z.infer<typeof syntheticWindowEventV1Schema>;
export type SyntheticAfkStatusV1 = z.infer<typeof syntheticAfkStatusV1Schema>;
export type SyntheticAfkEventDataV1 = z.infer<typeof syntheticAfkEventDataV1Schema>;
export type SyntheticAfkEventV1 = z.infer<typeof syntheticAfkEventV1Schema>;
export type SyntheticDateRangeV1 = z.infer<typeof syntheticDateRangeV1Schema>;
export type SyntheticActivityDatasetV1 = z.infer<typeof syntheticActivityDatasetV1Schema>;

export function parseSyntheticActivityDatasetV1(input: unknown): SyntheticActivityDatasetV1 {
  return syntheticActivityDatasetV1Schema.parse(input);
}
