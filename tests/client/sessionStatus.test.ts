import { describe, expect, it, vi } from "vitest";
import {
  createDayspliceClient,
  DayspliceApiError,
  SESSION_LOST_MESSAGE,
  type ClientTransport,
  type TransportRequest,
} from "../../src/client/api/index.ts";
import { createSessionTracker } from "../../src/client/api/sessionStatus.ts";
import { SESSION_ENDPOINT_PATH, SETTINGS_ENDPOINT_PATH } from "../../src/contracts/index.ts";

const SESSION = {
  contractVersion: "1.0",
  authenticated: true,
  csrfToken: "synthetic-ui-csrf-token-0123456789abcdef",
  expiresAt: "2026-03-10T18:00:00.000Z",
};
const UNAUTHORIZED = { contractVersion: "1.0", code: "unauthorized", message: "No active UI session found." };

describe("session tracker (#148)", () => {
  it("ignores a 401 before the tab ever had a session", async () => {
    const check = vi.fn(async () => 401);
    const tracker = createSessionTracker(check);
    await expect(tracker.explainFailure(true, 401)).resolves.toBe(false);
    await expect(tracker.explainFailure(false, 401)).resolves.toBe(false);
    expect(tracker.status.isLost()).toBe(false);
    expect(check).not.toHaveBeenCalled();
  });

  it("marks the session lost once when a session check answers 401 after a session", async () => {
    const tracker = createSessionTracker(async () => 401);
    const listener = vi.fn();
    tracker.status.subscribe(listener);
    tracker.recordSuccess(true);
    await expect(tracker.explainFailure(true, 401)).resolves.toBe(true);
    await expect(tracker.explainFailure(true, 401)).resolves.toBe(true);
    expect(tracker.status.isLost()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("confirms a 401 from another route with one shared session check", async () => {
    let resolveCheck: (status: number) => void = () => undefined;
    const check = vi.fn(() => new Promise<number>((resolve) => (resolveCheck = resolve)));
    const tracker = createSessionTracker(check);
    tracker.recordSuccess(true);
    const first = tracker.explainFailure(false, 401);
    const second = tracker.explainFailure(false, 401);
    resolveCheck(401);
    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("keeps the session when the check still answers, as with a stale CSRF token", async () => {
    const tracker = createSessionTracker(async () => 200);
    tracker.recordSuccess(true);
    await expect(tracker.explainFailure(false, 401)).resolves.toBe(false);
    expect(tracker.status.isLost()).toBe(false);
  });

  it("does not treat an unreachable service or other failures as a lost session", async () => {
    const tracker = createSessionTracker(async () => {
      throw new TypeError("Failed to fetch");
    });
    tracker.recordSuccess(true);
    await expect(tracker.explainFailure(false, 401)).resolves.toBe(false);
    await expect(tracker.explainFailure(false, 500)).resolves.toBe(false);
    await expect(tracker.explainFailure(true, 403)).resolves.toBe(false);
    expect(tracker.status.isLost()).toBe(false);
  });

  it("stops notifying a listener after it unsubscribes", async () => {
    const tracker = createSessionTracker(async () => 401);
    const listener = vi.fn();
    const unsubscribe = tracker.status.subscribe(listener);
    unsubscribe();
    tracker.recordSuccess(true);
    await tracker.explainFailure(true, 401);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("DayspliceClient after a service restart (#148)", () => {
  function restartingTransport() {
    const seen: TransportRequest[] = [];
    let restarted = false;
    const transport: ClientTransport = {
      async request(request) {
        seen.push(request);
        if (restarted) return { status: 401, body: UNAUTHORIZED };
        return { status: 200, body: SESSION };
      },
    };
    return { seen, transport, restart: () => (restarted = true) };
  }

  it("explains a lost session on any route and stops asking for a session it can't get back", async () => {
    const { seen, transport, restart } = restartingTransport();
    const client = createDayspliceClient(transport);
    await client.getSession();
    restart();

    const error = await client.getSettings().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DayspliceApiError);
    expect((error as DayspliceApiError).message).toBe(SESSION_LOST_MESSAGE);
    expect((error as DayspliceApiError).status).toBe(401);
    expect(seen.map((request) => request.path)).toEqual([
      SESSION_ENDPOINT_PATH,
      SETTINGS_ENDPOINT_PATH,
      SESSION_ENDPOINT_PATH,
    ]);
    expect(client.sessionStatus?.isLost()).toBe(true);

    await expect(client.getSession()).rejects.toThrow(SESSION_LOST_MESSAGE);
    expect(seen).toHaveLength(3);
  });

  it("bounds the confirmation check so a stalled service can't hold a save open", async () => {
    const { seen, transport, restart } = restartingTransport();
    const client = createDayspliceClient(transport);
    await client.getSession();
    restart();
    await client.getSettings().catch(() => undefined);
    expect(seen[2]?.path).toBe(SESSION_ENDPOINT_PATH);
    expect(seen[2]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("lets a host establish a new session with its bootstrap secret after a restart", async () => {
    const seen: TransportRequest[] = [];
    let restarted = false;
    const transport: ClientTransport = {
      async request(request) {
        seen.push(request);
        if (request.method === "POST") {
          restarted = false;
          return { status: 200, body: SESSION };
        }
        return restarted ? { status: 401, body: UNAUTHORIZED } : { status: 200, body: SESSION };
      },
    };
    const client = createDayspliceClient(transport);
    const listener = vi.fn();
    client.sessionStatus?.subscribe(listener);
    await client.getSession();
    restarted = true;
    await expect(client.getSession()).rejects.toThrow(SESSION_LOST_MESSAGE);
    expect(client.sessionStatus?.isLost()).toBe(true);

    await client.establishSession("synthetic-bootstrap-secret");
    expect(client.sessionStatus?.isLost()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);
    await expect(client.getSession()).resolves.toMatchObject({ authenticated: true });
    expect(seen.map((request) => request.method)).toEqual(["GET", "GET", "POST", "GET"]);
  });

  it("keeps the server's answer for a stale CSRF token while the session still works", async () => {
    const seen: string[] = [];
    const transport: ClientTransport = {
      async request(request) {
        seen.push(request.path);
        if (request.path === SETTINGS_ENDPOINT_PATH) {
          return { status: 401, body: { ...UNAUTHORIZED, message: "Missing or invalid UI session CSRF token." } };
        }
        return { status: 200, body: SESSION };
      },
    };
    const client = createDayspliceClient(transport);
    await client.getSession();
    await expect(client.getSettings()).rejects.toThrow("Missing or invalid UI session CSRF token.");
    expect(client.sessionStatus?.isLost()).toBe(false);
    expect(seen).toEqual([SESSION_ENDPOINT_PATH, SETTINGS_ENDPOINT_PATH, SESSION_ENDPOINT_PATH]);
    await expect(client.getSession()).resolves.toMatchObject({ authenticated: true });
  });

  it("keeps the server's own message when the tab never had a session", async () => {
    const transport: ClientTransport = { request: async () => ({ status: 401, body: UNAUTHORIZED }) };
    const client = createDayspliceClient(transport);
    await expect(client.getSession()).rejects.toThrow("No active UI session found.");
    expect(client.sessionStatus?.isLost()).toBe(false);
  });
});
