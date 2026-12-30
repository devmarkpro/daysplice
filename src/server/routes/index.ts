import type { FastifyInstance } from "fastify";
import {
  registerActivityWatchRoutes,
  type ActivityWatchRouteOptions,
} from "./activityWatch.ts";
import { registerHealthRoutes, type HealthRouteOptions } from "./health.ts";

export type ApiRouteOptions = HealthRouteOptions & ActivityWatchRouteOptions;

export function registerApiRoutes(
  app: FastifyInstance,
  options: ApiRouteOptions,
): void {
  registerHealthRoutes(app, options);
  registerActivityWatchRoutes(app, options);
}
