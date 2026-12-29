import type { FastifyInstance } from "fastify";
import { registerHealthRoutes, type HealthRouteOptions } from "./health.ts";

export function registerApiRoutes(
  app: FastifyInstance,
  options: HealthRouteOptions,
): void {
  registerHealthRoutes(app, options);
}
