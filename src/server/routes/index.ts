import type { FastifyInstance } from "fastify";
import {
  registerActivityWatchRoutes,
  type ActivityWatchRouteOptions,
} from "./activityWatch.ts";
import { registerHealthRoutes, type HealthRouteOptions } from "./health.ts";
import { registerTimelineRoutes, type TimelineRouteOptions } from "./timeline.ts";

export type ApiRouteOptions = HealthRouteOptions &
  ActivityWatchRouteOptions &
  TimelineRouteOptions;

export function registerApiRoutes(
  app: FastifyInstance,
  options: ApiRouteOptions,
): void {
  registerHealthRoutes(app, options);
  registerActivityWatchRoutes(app, options);
  registerTimelineRoutes(app, options);
}
