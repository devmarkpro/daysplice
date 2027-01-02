import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { autopilotPaths as paths, rollbackSchema, runAutopilotSchema, saveAutopilotSchema, type AutopilotResponse } from "../../contracts/autopilot.ts";
import { CONTRACT_VERSION, SESSION_ENDPOINT_PATH } from "../../contracts/index.ts";
import { autoResponse, consent } from "../../shared/autopilot.ts";
import { digestJson } from "../../shared/aiPreview.ts";
import { AiPolicyConflict } from "../../shared/aiPolicy.ts";
import { createAutopilotRunner } from "../ai/autopilot/runner.ts";
import type { AiPolicyRouteOptions } from "./aiPolicy.ts";
import { sendInvalidRequest } from "./routeHelpers.ts";

export function registerAutopilotRoutes(app: FastifyInstance, options: AiPolicyRouteOptions) {
  const runner = createAutopilotRunner(options);
  app.addHook("preClose", async () => runner.stop());
  app.addHook("onResponse", async (request, reply) => {
    if (reply.statusCode >= 400) return;
    if (request.url === SESSION_ENDPOINT_PATH && (request.method === "POST" || request.method === "GET")) runner.opened();
    if (request.url.startsWith("/api/v1/edits/") && request.method !== "GET" && request.method !== "HEAD") runner.edited();
  });
  const cli = new WeakSet<FastifyRequest>();
  const now = () => options.now().toISOString();
  function status(message = "", metadataOnly = false) {
    const current = runner.settings();
    const needsConsent = current.state === "active" && !runner.ready(current);
    const repo = options.getRepositoryForRead();
    const runs = repo?.autopilotRuns().slice(0, 30) ?? [];
    return autoResponse(current, runs, {
      details: metadataOnly ? [] : runs.flatMap((run) => run.status === "applied" ? repo?.describeAutopilot(run) ?? [] : []),
      message: needsConsent ? "Paused. Confirm the current provider and data settings." : message,
    });
  }
  function present(request: FastifyRequest, data: AutopilotResponse) {
    if (!cli.has(request)) return data;
    const run = data.preview ?? data.runs[0];
    const exitCode = request.url !== paths.runs ? 0 : data.outcome === "paused" ? 4 : data.outcome === "budget" ? 5 :
      data.outcome === "unchanged" ? 0 : run?.status === "quarantined" ? 2 : run?.reason === "budget" ? 5 :
      run?.status === "applied" || run?.status === "preview" || run?.status === "unchanged" ? 0 : 1;
    return { contractVersion: CONTRACT_VERSION, state: data.settings.state, message: data.message, exitCode,
      run: run ? { id: run.id, status: data.outcome === "unchanged" ? "unchanged" : run.status, labels: run.labels, assignments: run.assignments,
        rules: run.rules, rejected: run.rejected, reason: run.reason, calls: run.calls, bytes: run.bytes } : null };
  }
  void app.register(async (api) => {
    api.addHook("onRequest", async (request, reply) => {
      const auth = request.headers.authorization;
      if (auth !== undefined) {
        const eligible = request.method === "GET" ? request.url === paths.status : request.method === "POST" &&
          [paths.pause, paths.resume, paths.runs].some((p) => p === request.url);
        const expected = options.aiService.getAiConfig().autopilot?.triggerTokenSha256;
        if (!eligible || !expected || !/^Bearer dsp_auto_[\w-]{43}$/.test(auth) || !timingSafeEqual(
          createHash("sha256").update(auth.slice(7)).digest(), Buffer.from(expected, "hex"))) {
          return reply.code(403).send({ contractVersion: CONTRACT_VERSION, code: "forbidden", message: "Invalid trigger credential or route." });
        }
        cli.add(request);
        return;
      }
      if (request.method === "GET" || request.method === "HEAD") {
        if (!options.uiSessions.getSessionFromRequest(request)) return reply.code(401).send({ contractVersion: CONTRACT_VERSION, code: "unauthorized", message: "Use a UI session." });
      } else {
        const result = options.uiSessions.verifyMutationRequest(request);
        if (!result.ok) return reply.code(result.status).send({ contractVersion: CONTRACT_VERSION, code: result.code, message: result.message });
      }
    });
    api.setErrorHandler((cause, _request, reply) => {
      if (cause instanceof AiPolicyConflict) return reply.code(409).send({ contractVersion: CONTRACT_VERSION, code: cause.code, message: cause.message });
      if (cause instanceof RangeError) return sendInvalidRequest(reply, cause.message);
      throw cause;
    });
    api.get(paths.settings, async () => status());
    api.get(paths.status, async (request) => present(request, status("", cli.has(request))));
    api.get(paths.runs, async () => status());
    api.get<{ Params: { id: string } }>(`${paths.runs}/:id`, async (request) => {
      const data = status();
      return { ...data, runs: options.getRepositoryForRead()?.autopilotRuns().filter((r) => r.id === request.params.id) ?? [] };
    });
    api.put(paths.settings, async (request, reply) => {
      const parsed = saveAutopilotSchema.safeParse(request.body);
      if (!parsed.success) return sendInvalidRequest(reply, "Check the device, actions and limits.");
      const repo = await options.getRepositoryForWrite();
      const config = options.aiService.getAiConfig();
      const { preferences } = parsed.data;
      if (preferences && (!config.settings.enabled || config.autopilot?.enabled === false || preferences.providerId !== config.settings.activeProvider)) {
        return sendInvalidRequest(reply, "Enable AI and select this provider in Providers first.");
      }
      const { next, pendingHash } = await consent(repo.getAutopilot(), repo.getAiPolicy(), parsed.data, now(), options.reportingTimeZone, repo.listOrganization());
      if (pendingHash) return { ...status("Confirm the actions, schedule and limits."), pendingHash };
      if (repo.getAiPolicy().policyRevision !== next.policyRevision) throw new AiPolicyConflict("packet-changed");
      repo.putAutopilot(next, parsed.data.expectedRevision);
      return status(preferences ? "Autopilot enabled. Preview the first run." : "Autopilot is off. Earlier changes are kept.");
    });
    for (const path of [paths.pause, paths.resume]) api.post(path, async (request, reply) => {
      const repo = await options.getRepositoryForWrite();
      const current = repo.getAutopilot();
      const config = options.aiService.getAiConfig();
      if (!current.preferences || current.state === "off") return sendInvalidRequest(reply, "Autopilot is off.");
      if (path === paths.resume && (current.policyRevision !== repo.getAiPolicy().policyRevision || !config.settings.enabled ||
        config.autopilot?.enabled === false || current.preferences.providerId !== config.settings.activeProvider)) throw new AiPolicyConflict("packet-changed");
      repo.putAutopilot({ ...current, revision: current.revision + 1, updatedAt: now(), state: path === paths.pause ? "paused" : "active" }, current.revision);
      return present(request, status(path === paths.pause ? "Paused. Earlier changes are kept." : "Resumed.", cli.has(request)));
    });
    api.post(paths.runs, async (request, reply) => {
      const parsed = runAutopilotSchema.safeParse(request.body);
      if (!parsed.success || (cli.has(request) && parsed.data.confirm)) return sendInvalidRequest(reply, "Choose a date and check the run options.");
      const result = await runner.run(parsed.data, cli.has(request) ? "cli" : "manual");
      if (!cli.has(request) && !result.pendingHash) return status(result.message);
      return present(request, result);
    });
    api.post<{ Params: { id: string } }>(`${paths.runs}/:id/rollback`, async (request, reply) => {
      const parsed = rollbackSchema.safeParse(request.body);
      if (!parsed.success) return sendInvalidRequest(reply, "Choose a run or item to revert.");
      const repo = await options.getRepositoryForWrite();
      const revision = repo.getState().currentRevision;
      const { id } = request.params;
      const { itemIds, confirm } = parsed.data;
      const planned = repo.rollbackAutopilot(id, itemIds, revision, true);
      const pendingHash = await digestJson([revision, id, itemIds, planned]);
      if (!confirm) return { ...status("Review the rollback."), pendingHash, preview: planned.run, retained: planned.retained };
      if (pendingHash !== confirm || repo.getState().currentRevision !== revision) throw new AiPolicyConflict("packet-changed");
      const result = repo.rollbackAutopilot(id, itemIds, revision, false);
      return { ...status(`Reverted eligible changes. Kept ${result.retained} edited items.`), retained: result.retained };
    });
  });
}
