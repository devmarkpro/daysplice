import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import {
  CONTRACT_VERSION,
  parseApiErrorResponseV1,
  parseReportSummaryResponseV1,
  parseRollupSummaryResponseV1,
  reportBasisV1Schema,
  REPORTS_ROLLUP_ENDPOINT_PATH,
  REPORTS_SUMMARY_ENDPOINT_PATH,
  HIDDEN_COVERAGE_HEADER,
  rollupSummaryHttpQueryV1Schema,
  timelineHttpQueryV1Schema,
  type ReportSummaryResponseV1,
  type RollupResponseQueryV1,
  type RollupSummaryHttpQueryV1,
  type RollupSummaryResponseV1,
} from "../../contracts/index.ts";
import {
  addCalendarDays,
  assembleLongRangeRollup,
  extractDailyRollupFactsFromChunk,
  formatLocalDateInTimeZone,
  getLocalCustomRange,
  getLocalDayStartMs,
  getLocalMonthRange,
  getLocalQuarterRange,
  getLocalYearRange,
  MAX_REPORT_RANGE_MS,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  type DailyIncompleteRangeFact,
  type DailyRollupFacts,
  type ResolvedLongRangeBounds,
} from "../../domain/index.ts";
import {
  ActivityWatchAdapterError,
  type ActivityWatchAdapter,
} from "../activitywatch/index.ts";
import type { RollupConfig } from "../config.ts";
import {
  computeDeviceBucketFingerprint,
  type DailyRollupCache,
} from "../rollupCache.ts";
import type { TimelineStorageRepository } from "../storage/index.ts";
import {
  createResponseAbortSignal,
  getOptionalWebIncompleteRangesField,
  readDeviceEditStateForRange,
  readReportSummaryForQuery,
  sendAdapterError,
  sendInvalidRequest,
} from "./routeHelpers.ts";

const MAX_LOCAL_DAY_MS = 25 * 60 * 60_000;
const MAX_ROLLUP_CHUNK_DAYS = 7;

export interface ReportRouteOptions {
  readonly reportingTimeZone: string;
  readonly maxRangeMs: number;
  readonly rollup: RollupConfig;
  readonly rollupCache: DailyRollupCache;
  readonly now: () => Date;
  readonly activityWatchAdapter: ActivityWatchAdapter;
  readonly getRepositoryForRead: () => TimelineStorageRepository | null;
}

const reportFilterQuerySchema = z.strictObject({
  basis: reportBasisV1Schema.optional(),
  projectId: z.string().min(1).max(128).optional(),
  categoryId: z.string().min(1).max(128).optional(),
});

function resolveRollupBoundsAndResponseQuery(
  query: RollupSummaryHttpQueryV1,
  reportingTimeZone: string,
): {
  readonly bounds: ResolvedLongRangeBounds;
  readonly responseQuery: RollupResponseQueryV1;
} {
  if (query.horizon === "month") {
    return {
      bounds: getLocalMonthRange(query.month, reportingTimeZone),
      responseQuery: { horizon: "month", month: query.month },
    };
  }
  if (query.horizon === "quarter") {
    return {
      bounds: getLocalQuarterRange(query.quarter, reportingTimeZone),
      responseQuery: { horizon: "quarter", quarter: query.quarter },
    };
  }
  if (query.horizon === "year") {
    return {
      bounds: getLocalYearRange(query.year, reportingTimeZone),
      responseQuery: { horizon: "year", year: query.year },
    };
  }
  return {
    bounds: getLocalCustomRange(query.startDate, query.endDate, reportingTimeZone),
    responseQuery: {
      horizon: "custom",
      startDate: query.startDate,
      endDate: query.endDate,
    },
  };
}

interface SliceEventLike {
  readonly eventId: string;
  readonly bucketId: string;
  readonly start: string;
  readonly end: string;
}

function mergeSliceEvents<T extends SliceEventLike>(
  target: Map<string, T>,
  events: readonly T[],
  sliceIndex: number,
  anonPayloadFields: (event: T) => readonly unknown[],
): void {
  for (const event of events) {
    const isAnon = event.eventId.startsWith(`${event.bucketId}:anon:`);
    if (isAnon) {
      const key = `anon:${JSON.stringify([event.bucketId, event.start, event.end, ...anonPayloadFields(event)])}`;
      if (!target.has(key)) {
        target.set(key, { ...event, eventId: `${event.eventId}:s${String(sliceIndex)}` });
      }
      continue;
    }
    const existing = target.get(event.eventId);
    if (existing === undefined) {
      target.set(event.eventId, event);
    } else {
      const start = Date.parse(event.start) < Date.parse(existing.start) ? event.start : existing.start;
      const end = Date.parse(event.end) > Date.parse(existing.end) ? event.end : existing.end;
      target.set(event.eventId, { ...existing, start, end });
    }
  }
}

/**
 * Coalesces uncached dates into bounded <=maxChunkDays calendar-span windows so scattered
 * uncacheable days (e.g. partial reads) never fragment into more than ceil(N / maxChunkDays) chunks.
 */
function splitUncachedDatesIntoChunks(
  dates: readonly string[],
  cachedSet: ReadonlySet<string>,
  maxChunkDays: number,
): string[][] {
  const chunks: string[][] = [];
  let idx = 0;

  while (idx < dates.length) {
    const startDate = dates[idx];
    if (startDate === undefined || cachedSet.has(startDate)) {
      idx += 1;
      continue;
    }
    const windowEnd = Math.min(dates.length, idx + maxChunkDays);
    let lastUncached = idx;
    for (let cursor = idx; cursor < windowEnd; cursor += 1) {
      const candidate = dates[cursor];
      if (candidate !== undefined && !cachedSet.has(candidate)) {
        lastUncached = cursor;
      }
    }
    chunks.push(dates.slice(idx, lastUncached + 1));
    idx = lastUncached + 1;
  }
  return chunks;
}

export function registerReportRoutes(
  app: FastifyInstance,
  options: ReportRouteOptions,
): void {
  app.get(
    REPORTS_SUMMARY_ENDPOINT_PATH,
    async (request, reply): Promise<ReportSummaryResponseV1 | FastifyReply> => {
      const rawQuery =
        typeof request.query === "object" && request.query !== null
          ? (request.query as Record<string, unknown>)
          : {};
      const { basis: rawBasis, projectId: rawProjectId, categoryId: rawCategoryId, ...rawTimeline } =
        rawQuery;

      const parsedTimelineQuery = timelineHttpQueryV1Schema.safeParse(rawTimeline);
      if (!parsedTimelineQuery.success) {
        return sendInvalidRequest(reply, "Invalid report date or range parameters.");
      }

      const parsedFilters = reportFilterQuerySchema.safeParse({
        ...(rawBasis !== undefined ? { basis: rawBasis } : {}),
        ...(rawProjectId !== undefined ? { projectId: rawProjectId } : {}),
        ...(rawCategoryId !== undefined ? { categoryId: rawCategoryId } : {}),
      });
      if (!parsedFilters.success) {
        return sendInvalidRequest(
          reply,
          "Invalid report basis or organization filter parameters.",
        );
      }

      const basis = parsedFilters.data.basis ?? "edited";
      const filter = {
        projectId: parsedFilters.data.projectId ?? null,
        categoryId: parsedFilters.data.categoryId ?? null,
      };

      const read = await readReportSummaryForQuery(
        parsedTimelineQuery.data,
        { basis, filter },
        reply,
        {
          reportingTimeZone: options.reportingTimeZone,
          activityWatchAdapter: options.activityWatchAdapter,
          getRepositoryForRead: options.getRepositoryForRead,
          maxRangeMs: MAX_REPORT_RANGE_MS,
        },
      );
      if (!read.ok) {
        return read.reply;
      }

      return parseReportSummaryResponseV1({
        contractVersion: CONTRACT_VERSION,
        basis: read.report.basis,
        reportingTimeZone: read.report.reportingTimeZone,
        device: read.evidence.device,
        query: read.responseQuery,
        range: read.report.range,
        state: read.evidence.state,
        truncated: read.evidence.truncated,
        incompleteRanges: read.evidence.incompleteRanges,
        ...getOptionalWebIncompleteRangesField(read.evidence),
        revision: read.deviceState.revision,
        projects: read.deviceState.projects,
        categories: read.deviceState.categories,
        filter: read.report.filter,
        totals: read.report.totals,
        byCategory: read.report.byCategory,
        byProject: read.report.byProject,
        byAttribution: read.report.byAttribution,
        byDay: read.report.byDay,
        intervals: read.report.intervals,
        coverageSpans: read.report.coverageSpans,
        ...(request.headers[HIDDEN_COVERAGE_HEADER] === "1" && read.report.hiddenCoverage.length > 0
          ? { hiddenCoverage: read.report.hiddenCoverage } : {}),
      });
    },
  );

  app.get(
    REPORTS_ROLLUP_ENDPOINT_PATH,
    async (request, reply) => readRollupForQuery(request.query, reply, options),
  );
}

export async function readRollupForQuery(
  rawQuery: unknown, reply: FastifyReply, options: ReportRouteOptions,
): Promise<RollupSummaryResponseV1 | FastifyReply> {

      const parsedQuery = rollupSummaryHttpQueryV1Schema.safeParse(rawQuery);
      if (!parsedQuery.success) {
        return sendInvalidRequest(
          reply,
          "Invalid rollup horizon, date range, basis, or filter parameters.",
        );
      }

      let resolved: {
        readonly bounds: ResolvedLongRangeBounds;
        readonly responseQuery: RollupResponseQueryV1;
      };
      try {
        resolved = resolveRollupBoundsAndResponseQuery(
          parsedQuery.data,
          options.reportingTimeZone,
        );
      } catch (error: unknown) {
        return sendInvalidRequest(
          reply,
          error instanceof Error ? error.message : "Invalid rollup horizon bounds.",
        );
      }

      const { bounds, responseQuery } = resolved;
      const basis = parsedQuery.data.basis ?? "edited";
      const filter = {
        projectId: parsedQuery.data.projectId ?? null,
        categoryId: parsedQuery.data.categoryId ?? null,
      };

      const { signal, cleanup } = createResponseAbortSignal(reply);
      try {
        const discovery = await options.activityWatchAdapter.discoverDevices(signal);
        const device = discovery.devices.find(
          (candidate) => candidate.deviceId === parsedQuery.data.deviceId,
        );
        if (device === undefined) {
          return reply.code(404).send(
            parseApiErrorResponseV1({
              contractVersion: CONTRACT_VERSION,
              code: "device-not-found",
              message: "The requested device was not found in ActivityWatch.",
            }),
          );
        }

        // Read rules and device state synchronously back-to-back with no intervening await
        // so all chunks in this rollup reconcile against one consistent repository snapshot.
        const repo = options.getRepositoryForRead();
        const activeRules = repo?.listRules().rules ?? [];
        const deviceState = readDeviceEditStateForRange(repo, device.deviceId, {
          start: bounds.start,
          end: bounds.end,
        });

        const bucketFingerprint = computeDeviceBucketFingerprint(device);
        const nowMs = options.now().getTime();
        const todayLocalDate = formatLocalDateInTimeZone(nowMs, options.reportingTimeZone);

        const factsByDate = new Map<string, DailyRollupFacts>();
        const cachedDateSet = new Set<string>();
        const futureDates: string[] = [];

        for (const localDate of bounds.dates) {
          if (localDate > todayLocalDate) {
            // Strictly future local calendar dates cannot have ActivityWatch captures;
            // skip upstream reads completely while still honoring future manual entries in Edited.
            futureDates.push(localDate);
            cachedDateSet.add(localDate);
            continue;
          }
          const cached = options.rollupCache.get({
            deviceId: device.deviceId,
            reportingTimeZone: options.reportingTimeZone,
            localDate,
            todayLocalDate,
            revision: deviceState.revision,
            bucketFingerprint,
            nowMs,
          });
          if (cached !== null) {
            factsByDate.set(localDate, cached);
            cachedDateSet.add(localDate);
          }
        }

        if (futureDates.length > 0) {
          const firstFuture = futureDates[0];
          const lastFuture = futureDates[futureDates.length - 1];
          if (firstFuture !== undefined && lastFuture !== undefined) {
            const futureStartIso = new Date(
              getLocalDayStartMs(firstFuture, options.reportingTimeZone),
            ).toISOString();
            const futureEndIso = new Date(
              getLocalDayStartMs(addCalendarDays(lastFuture, 1), options.reportingTimeZone),
            ).toISOString();
            const futureObserved = reconstructObservedTimeline({
              query: {
                kind: "half-open-range",
                deviceId: device.deviceId,
                reportingTimeZone: options.reportingTimeZone,
                start: futureStartIso,
                end: futureEndIso,
              },
              windowEvents: [],
              idleEvents: [],
            });
            const futureEdited = reconstructEditedTimeline({
              deviceId: device.deviceId,
              observed: futureObserved,
              entries: deviceState.entries,
              hiddenSpans: deviceState.hiddenSpans,
              fieldOverrides: deviceState.fieldOverrides,
              workBlocks: deviceState.workBlocks,
            });
            const futureFacts = extractDailyRollupFactsFromChunk({
              dates: futureDates,
              reportingTimeZone: options.reportingTimeZone,
              watcherState: device.watchers.window === "missing" ? "missing-watcher" : "empty",
              observed: futureObserved,
              edited: futureEdited,
              incompleteRanges: [],
            });
            for (const dayFacts of futureFacts) {
              factsByDate.set(dayFacts.localDate, dayFacts);
            }
          }
        }

        const chunkDays = Math.max(
          1,
          Math.min(MAX_ROLLUP_CHUNK_DAYS, Math.floor(options.maxRangeMs / MAX_LOCAL_DAY_MS)),
        );
        const uncachedChunks = splitUncachedDatesIntoChunks(bounds.dates, cachedDateSet, chunkDays);

        let chunksUsed = 0;
        for (const chunkDates of uncachedChunks) {
          if (signal.aborted) {
            return reply;
          }
          const firstDate = chunkDates[0];
          const lastDate = chunkDates[chunkDates.length - 1];
          if (firstDate === undefined || lastDate === undefined) {
            continue;
          }

          const chunkStartMs = getLocalDayStartMs(firstDate, options.reportingTimeZone);
          const chunkEndMs = getLocalDayStartMs(
            addCalendarDays(lastDate, 1),
            options.reportingTimeZone,
          );
          const chunkStartIso = new Date(chunkStartMs).toISOString();
          const chunkEndIso = new Date(chunkEndMs).toISOString();

          if (chunksUsed >= options.rollup.maxChunksPerRequest) {
            const budgetIncomplete: DailyIncompleteRangeFact = {
              watcher: device.watchers.window === "present" ? "window" : "afk",
              bucketId: device.windowBucketId ?? device.afkBucketId ?? "rollup-budget",
              start: chunkStartIso,
              end: chunkEndIso,
              reason: "request-budget-exceeded",
            };
            const observed = reconstructObservedTimeline({
              query: {
                kind: "half-open-range",
                deviceId: device.deviceId,
                reportingTimeZone: options.reportingTimeZone,
                start: chunkStartIso,
                end: chunkEndIso,
              },
              windowEvents: [],
              idleEvents: [],
              uncertainIdleRanges: [{ start: chunkStartIso, end: chunkEndIso }],
            });
            const edited = reconstructEditedTimeline({
              deviceId: device.deviceId,
              observed,
              entries: deviceState.entries,
              hiddenSpans: deviceState.hiddenSpans,
              fieldOverrides: deviceState.fieldOverrides,
              workBlocks: deviceState.workBlocks,
            });
            const budgetFacts = extractDailyRollupFactsFromChunk({
              dates: chunkDates,
              reportingTimeZone: options.reportingTimeZone,
              watcherState: device.watchers.window === "missing" ? "missing-watcher" : "ok",
              observed,
              edited,
              incompleteRanges: [budgetIncomplete],
            });
            for (const dayFacts of budgetFacts) {
              if (!cachedDateSet.has(dayFacts.localDate)) {
                factsByDate.set(dayFacts.localDate, dayFacts);
              }
            }
            continue;
          }

          // Clip upstream read end to `nowMs` when the chunk reaches today so we never
          // query ActivityWatch for future hours, while still reconstructing the full local day.
          const readEndMs = lastDate === todayLocalDate ? Math.min(chunkEndMs, nowMs) : chunkEndMs;
          if (readEndMs <= chunkStartMs) {
            const emptyObserved = reconstructObservedTimeline({
              query: {
                kind: "half-open-range",
                deviceId: device.deviceId,
                reportingTimeZone: options.reportingTimeZone,
                start: chunkStartIso,
                end: chunkEndIso,
              },
              windowEvents: [],
              idleEvents: [],
            });
            const emptyEdited = reconstructEditedTimeline({
              deviceId: device.deviceId,
              observed: emptyObserved,
              entries: deviceState.entries,
              hiddenSpans: deviceState.hiddenSpans,
              fieldOverrides: deviceState.fieldOverrides,
              workBlocks: deviceState.workBlocks,
            });
            const emptyFacts = extractDailyRollupFactsFromChunk({
              dates: chunkDates,
              reportingTimeZone: options.reportingTimeZone,
              watcherState: device.watchers.window === "missing" ? "missing-watcher" : "empty",
              observed: emptyObserved,
              edited: emptyEdited,
              incompleteRanges: [],
            });
            for (const dayFacts of emptyFacts) {
              if (!cachedDateSet.has(dayFacts.localDate)) {
                factsByDate.set(dayFacts.localDate, dayFacts);
              }
            }
            continue;
          }

          // Support sub-day adapter maxRangeMs configurations cleanly by slicing [chunkStartMs, readEndMs)
          // into <= options.maxRangeMs segments while strictly honoring maxChunksPerRequest.
          const windowEventsById = new Map<
            string,
            NonNullable<
              Extract<
                Awaited<ReturnType<ActivityWatchAdapter["readDeviceEvidence"]>>,
                { readonly found: true }
              >["evidence"]["windowEvents"]
            >[number]
          >();
          const idleEventsById = new Map<
            string,
            NonNullable<
              Extract<
                Awaited<ReturnType<ActivityWatchAdapter["readDeviceEvidence"]>>,
                { readonly found: true }
              >["evidence"]["idleEvents"]
            >[number]
          >();
          const webEventsById = new Map<
            string,
            NonNullable<
              Extract<
                Awaited<ReturnType<ActivityWatchAdapter["readDeviceEvidence"]>>,
                { readonly found: true }
              >["evidence"]["webEvents"]
            >[number]
          >();
          const chunkIncomplete: DailyIncompleteRangeFact[] = [];
          const chunkWebIncomplete: NonNullable<
            Extract<
              Awaited<ReturnType<ActivityWatchAdapter["readDeviceEvidence"]>>,
              { readonly found: true }
            >["evidence"]["webIncompleteRanges"]
          >[number][] = [];
          let chunkWatcherState: "ok" | "empty" | "missing-watcher" =
            device.watchers.window === "missing" ? "missing-watcher" : "empty";

          let sliceIdx = 0;
          let sliceCursorMs = chunkStartMs;
          while (sliceCursorMs < readEndMs) {
            if (signal.aborted) {
              return reply;
            }
            const sliceEndMs = Math.min(sliceCursorMs + options.maxRangeMs, readEndMs);
            if (chunksUsed >= options.rollup.maxChunksPerRequest) {
              chunkIncomplete.push({
                watcher: device.watchers.window === "present" ? "window" : "afk",
                bucketId: device.windowBucketId ?? device.afkBucketId ?? "rollup-budget",
                start: new Date(sliceCursorMs).toISOString(),
                end: new Date(readEndMs).toISOString(),
                reason: "request-budget-exceeded",
              });
              if (chunkWatcherState === "empty") {
                chunkWatcherState = "ok";
              }
              break;
            }

            chunksUsed += 1;
            const currentSlice = sliceIdx;
            sliceIdx += 1;
            const evidenceResult = await options.activityWatchAdapter.readDeviceEvidence(
              {
                deviceId: device.deviceId,
                start: new Date(sliceCursorMs).toISOString(),
                end: new Date(sliceEndMs).toISOString(),
              },
              signal,
            );
            if (!evidenceResult.found) {
              return reply.code(404).send(
                parseApiErrorResponseV1({
                  contractVersion: CONTRACT_VERSION,
                  code: "device-not-found",
                  message: "The requested device was not found in ActivityWatch.",
                }),
              );
            }

            const { evidence } = evidenceResult;
            if (evidence.state === "missing-watcher") {
              chunkWatcherState = "missing-watcher";
            } else if (evidence.state === "ok" && chunkWatcherState !== "missing-watcher") {
              chunkWatcherState = "ok";
            }
            // Named events stitch clipped bounds across sub-day slices; anonymous events
            // (`bucket:anon:N`) deduplicate by bucket + bounds + payload with slice-unique IDs.
            mergeSliceEvents(windowEventsById, evidence.windowEvents, currentSlice, (e) => [
              e.app,
              e.title,
            ]);
            mergeSliceEvents(idleEventsById, evidence.idleEvents, currentSlice, (e) => [e.status]);
            if (evidence.webEvents !== undefined) {
              mergeSliceEvents(webEventsById, evidence.webEvents, currentSlice, (e) => [
                e.url ?? null,
                e.incognito ?? false,
              ]);
            }
            chunkIncomplete.push(...evidence.incompleteRanges);
            if (evidence.webIncompleteRanges !== undefined) {
              chunkWebIncomplete.push(...evidence.webIncompleteRanges);
            }
            sliceCursorMs = sliceEndMs;
          }

          const uncertainIdleRanges = chunkIncomplete
            .filter((entry) => entry.watcher === "afk")
            .map((entry) => ({ start: entry.start, end: entry.end }));

          const observed = reconstructObservedTimeline({
            query: {
              kind: "half-open-range",
              deviceId: device.deviceId,
              reportingTimeZone: options.reportingTimeZone,
              start: chunkStartIso,
              end: chunkEndIso,
            },
            windowEvents: [...windowEventsById.values()],
            idleEvents: [...idleEventsById.values()],
            ...(webEventsById.size > 0 ? { webEvents: [...webEventsById.values()] } : {}),
            ...(activeRules.length > 0 ? { rules: activeRules } : {}),
            uncertainIdleRanges,
          });

          const edited = reconstructEditedTimeline({
            deviceId: device.deviceId,
            observed,
            entries: deviceState.entries,
            hiddenSpans: deviceState.hiddenSpans,
            fieldOverrides: deviceState.fieldOverrides,
            workBlocks: deviceState.workBlocks,
          });

          const chunkFacts = extractDailyRollupFactsFromChunk({
            dates: chunkDates,
            reportingTimeZone: options.reportingTimeZone,
            watcherState: chunkWatcherState,
            observed,
            edited,
            incompleteRanges: chunkIncomplete,
            ...(chunkWebIncomplete.length > 0 ? { webIncompleteRanges: chunkWebIncomplete } : {}),
          });

          for (const dayFacts of chunkFacts) {
            if (cachedDateSet.has(dayFacts.localDate)) {
              continue;
            }
            factsByDate.set(dayFacts.localDate, dayFacts);
            options.rollupCache.set({
              deviceId: device.deviceId,
              reportingTimeZone: options.reportingTimeZone,
              todayLocalDate,
              revision: deviceState.revision,
              bucketFingerprint,
              nowMs,
              facts: dayFacts,
            });
          }
        }

        const orderedDailyFacts: DailyRollupFacts[] = [];
        for (const localDate of bounds.dates) {
          const dayFacts = factsByDate.get(localDate);
          if (dayFacts === undefined) {
            throw new Error(`Missing rollup facts for ${localDate}.`);
          }
          orderedDailyFacts.push(dayFacts);
        }

        const rollup = assembleLongRangeRollup({
          basis,
          reportingTimeZone: options.reportingTimeZone,
          bounds,
          dailyFacts: orderedDailyFacts,
          deviceWindowWatcher: device.watchers.window,
          projects: deviceState.projects,
          categories: deviceState.categories,
          filter,
        });

        return parseRollupSummaryResponseV1({
          contractVersion: CONTRACT_VERSION,
          basis: rollup.basis,
          reportingTimeZone: rollup.reportingTimeZone,
          device,
          query: responseQuery,
          range: rollup.range,
          recommendedGranularity: rollup.recommendedGranularity,
          state: rollup.state,
          truncated: rollup.truncated,
          incompleteRanges: rollup.incompleteRanges,
          ...(rollup.webIncompleteRanges.length > 0
            ? { webIncompleteRanges: rollup.webIncompleteRanges }
            : {}),
          coverage: rollup.coverage,
          revision: deviceState.revision,
          projects: deviceState.projects,
          categories: deviceState.categories,
          filter: rollup.filter,
          totals: rollup.totals,
          byCategory: rollup.byCategory,
          byProject: rollup.byProject,
          byAttribution: rollup.byAttribution,
          otherAttribution: rollup.otherAttribution,
          byDay: rollup.byDay,
          byWeek: rollup.byWeek,
          byMonth: rollup.byMonth,
        });
      } catch (error: unknown) {
        if (error instanceof ActivityWatchAdapterError) {
          return sendAdapterError(reply, error);
        }
        throw error;
      } finally {
        cleanup();
      }
}
