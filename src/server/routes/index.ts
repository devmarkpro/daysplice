import type { FastifyInstance } from "fastify";
import {
  registerActivityWatchRoutes,
  type ActivityWatchRouteOptions,
} from "./activityWatch.ts";
import { registerAiRoutes, type AiRouteOptions } from "./ai.ts";
import { registerEditRoutes, type EditRouteOptions } from "./edits.ts";
import { registerHealthRoutes, type HealthRouteOptions } from "./health.ts";
import { registerIconRoutes, type IconRouteOptions } from "./icons.ts";
import { registerMcpRoutes, type McpRouteOptions } from "./mcp.ts";
import { registerReportRoutes, type ReportRouteOptions } from "./reports.ts";
import { registerSessionRoutes, type SessionRouteOptions } from "./session.ts";
import { registerSettingsRoutes, type SettingsRouteOptions } from "./settings.ts";
import { registerTimelineRoutes, type TimelineRouteOptions } from "./timeline.ts";

export type ApiRouteOptions = HealthRouteOptions &
  ActivityWatchRouteOptions &
  AiRouteOptions &
  TimelineRouteOptions &
  SessionRouteOptions &
  SettingsRouteOptions &
  IconRouteOptions &
  EditRouteOptions &
  ReportRouteOptions &
  McpRouteOptions;

export function registerApiRoutes(
  app: FastifyInstance,
  options: ApiRouteOptions,
): void {
  registerHealthRoutes(app, options);
  registerActivityWatchRoutes(app, options);
  registerAiRoutes(app, options);
  registerTimelineRoutes(app, options);
  registerSessionRoutes(app, options);
  registerSettingsRoutes(app, options);
  registerIconRoutes(app, options);
  registerEditRoutes(app, options);
  registerReportRoutes(app, options);
  registerMcpRoutes(app, options);
}
