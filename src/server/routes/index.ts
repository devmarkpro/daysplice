import type { FastifyInstance } from "fastify";
import {
  registerActivityWatchRoutes,
  type ActivityWatchRouteOptions,
} from "./activityWatch.ts";
import { registerEditRoutes, type EditRouteOptions } from "./edits.ts";
import { registerHealthRoutes, type HealthRouteOptions } from "./health.ts";
import { registerMcpRoutes, type McpRouteOptions } from "./mcp.ts";
import { registerReportRoutes, type ReportRouteOptions } from "./reports.ts";
import { registerSessionRoutes, type SessionRouteOptions } from "./session.ts";
import { registerTimelineRoutes, type TimelineRouteOptions } from "./timeline.ts";

export type ApiRouteOptions = HealthRouteOptions &
  ActivityWatchRouteOptions &
  TimelineRouteOptions &
  SessionRouteOptions &
  EditRouteOptions &
  ReportRouteOptions &
  McpRouteOptions;

export function registerApiRoutes(
  app: FastifyInstance,
  options: ApiRouteOptions,
): void {
  registerHealthRoutes(app, options);
  registerActivityWatchRoutes(app, options);
  registerTimelineRoutes(app, options);
  registerSessionRoutes(app, options);
  registerEditRoutes(app, options);
  registerReportRoutes(app, options);
  registerMcpRoutes(app, options);
}
