// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createDayspliceClient,
  type ClientTransport,
  type TransportRequest,
  type TransportResponse,
} from "../../src/client/api/index.ts";
import { App } from "../../src/client/App.tsx";
import { storageKey as appearanceStorageKey } from "../../src/client/appearance/appearance.ts";
import {
  DEFAULT_ICON_SETTINGS_V1,
  DEFAULT_REVIEW_SETTINGS_V1,
  DEVICES_ENDPOINT_PATH,
  HEALTH_ENDPOINT_PATH,
  ICON_CACHE_ENDPOINT_PATH,
  ICON_CACHE_REFRESH_ENDPOINT_PATH,
  SESSION_ENDPOINT_PATH,
  SETTINGS_ENDPOINT_PATH,
  type IconFailedLookupCountV1,
  type IconSettingsV1,
  type ReviewSettingsV1,
} from "../../src/contracts/index.ts";

afterEach(() => {
  cleanup();
  localStorage.removeItem(appearanceStorageKey);
  window.history.replaceState(null, "", "/");
});

function createSettingsLiveTransport(options: {
  readonly failNextPatch?: boolean;
  readonly failDevices?: boolean;
  readonly onRequest?: (req: TransportRequest) => void;
  /** Cleared by a refresh, as if the person installed the missing root certificate first. */
  readonly failedLookups?: readonly IconFailedLookupCountV1[];
} = {}): ClientTransport {
  let icons: IconSettingsV1 = { ...DEFAULT_ICON_SETTINGS_V1 };
  let review: ReviewSettingsV1 = { ...DEFAULT_REVIEW_SETTINGS_V1 };
  let failedLookups = options.failedLookups ?? [];
  let shouldFailPatch = options.failNextPatch === true;
  let cacheVersion = 0;
  let entryCount = 4;
  let totalBytes = 4096;

  const buildCacheStatus = () => ({
    contractVersion: "1.0",
    enabled: icons.enabled,
    fetchOnline: icons.fetchOnline,
    source: icons.source,
    cacheVersion,
    cacheDir: "/srv/daysplice-example/data/icon-cache",
    entryCount,
    negativeEntryCount: failedLookups.reduce((sum, entry) => sum + entry.count, 0),
    failedLookups,
    totalBytes,
    maxEntries: 500,
    maxBytes: 26_214_400,
    lastRefreshedAt: cacheVersion > 0 ? "2026-03-10T10:05:00.000Z" : null,
  });

  const buildPayload = () => ({
    contractVersion: "1.0",
    settings: { icons: { ...icons }, review: { ...review } },
    service: {
      appVersion: "0.1.0",
      host: "127.0.0.1",
      port: 43110,
      reportingTimeZone: "Europe/Amsterdam",
      activityWatchUrl: "http://127.0.0.1:5600",
      hasActivityWatchApiKey: true,
      mcpTokenCount: 2,
      mcpProposalTtlMs: 600_000,
      serveClient: true,
    },
    paths: {
      dataDir: "/srv/daysplice-example/data",
      configPath: "/srv/daysplice-example/data/config.json",
      databasePath: "/srv/daysplice-example/data/daysplice.sqlite",
      backupsDir: "/srv/daysplice-example/data/backups",
      configExists: true,
      configPermissionsOk: true,
      configPermissionWarning: null,
      databaseExists: true,
    },
  });

  return {
    async request(req) {
      options.onRequest?.(req);
      if (req.path === HEALTH_ENDPOINT_PATH) {
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            service: "daysplice",
            status: "ok",
            appVersion: "0.1.0",
            reportingTimeZone: "Europe/Amsterdam",
            activityWatchMode: "not-contacted",
            checkedAt: "2026-03-10T10:00:00.000Z",
          },
        };
      }
      if (req.path === DEVICES_ENDPOINT_PATH) {
        if (options.failDevices) {
          return {
            status: 503,
            body: {
              contractVersion: "1.0",
              code: "activitywatch-unavailable",
              message: "ActivityWatch is unavailable.",
            },
          };
        }
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            reportingTimeZone: "Europe/Amsterdam",
            status: "ready",
            devices: [],
          },
        };
      }
      if (req.path === SESSION_ENDPOINT_PATH) {
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            authenticated: true,
            csrfToken: "csrf-settings-token",
            expiresAt: "2027-01-02T00:00:00.000Z",
          },
        };
      }
      if (req.path === SETTINGS_ENDPOINT_PATH && req.method === "GET") {
        return { status: 200, body: buildPayload() };
      }
      if (req.path === SETTINGS_ENDPOINT_PATH && req.method === "PATCH") {
        if (shouldFailPatch) {
          shouldFailPatch = false;
          return {
            status: 500,
            body: {
              contractVersion: "1.0",
              code: "internal-error",
              message: "Simulated config save failure.",
            },
          };
        }
        const body = req.body as {
          readonly icons?: Partial<IconSettingsV1>;
          readonly review?: Partial<ReviewSettingsV1>;
        };
        icons = {
          enabled: body.icons?.enabled ?? icons.enabled,
          fetchOnline: body.icons?.fetchOnline ?? icons.fetchOnline,
          source: body.icons?.source ?? icons.source,
        };
        review = {
          foldGapsUnderSeconds:
            body.review?.foldGapsUnderSeconds ?? review.foldGapsUnderSeconds,
        };
        return { status: 200, body: buildPayload() };
      }
      if (req.path === ICON_CACHE_ENDPOINT_PATH && req.method === "GET") {
        return { status: 200, body: buildCacheStatus() };
      }
      if (req.path === ICON_CACHE_REFRESH_ENDPOINT_PATH && req.method === "POST") {
        cacheVersion += 1;
        failedLookups = [];
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            scope: "all",
            refreshedCount: entryCount,
            failedCount: 0,
            skippedCount: 0,
            status: buildCacheStatus(),
          },
        };
      }
      if (req.path === ICON_CACHE_ENDPOINT_PATH && req.method === "DELETE") {
        const removedCount = entryCount;
        entryCount = 0;
        totalBytes = 0;
        cacheVersion += 1;
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            removedCount,
            status: buildCacheStatus(),
          },
        };
      }
      return {
        status: 404,
        body: { contractVersion: "1.0", code: "not-found", message: "Not found" },
      };
    },
  };
}

describe("SettingsView and /settings workspace integration (#115)", () => {
  it("loads /settings without contacting ActivityWatch, updates appearance & icon settings, handles failed saves with retry, and guards unsaved drafts", async () => {
    const requests: TransportRequest[] = [];
    const client = createDayspliceClient(
      createSettingsLiveTransport({
        failNextPatch: true,
        failDevices: true,
        onRequest: (req) => requests.push(req),
      }),
    );

    window.history.replaceState(null, "", "/settings");
    render(<App client={client} initialMode="live" initialRangeView="settings" />);

    expect(await screen.findByTestId("settings-view")).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByTestId("settings-storage-details")).toBeTruthy();
    });

    // Opening /settings directly must never call /api/v1/devices (ActivityWatch)
    expect(requests.some((req) => req.path === DEVICES_ENDPOINT_PATH)).toBe(false);

    // Read-only storage & security details appear without secrets
    const storage = screen.getByTestId("settings-storage-details");
    expect(storage.textContent).toContain("Europe/Amsterdam");
    expect(storage.textContent).toContain("/srv/daysplice-example/data/config.json");
    expect(storage.textContent).toContain("0600 owner-only");
    expect(storage.textContent).toContain("Configured");

    // Appearance changes apply live to root dataset and localStorage
    fireEvent.click(screen.getByRole("button", { name: "Dark" }));
    expect(document.documentElement.dataset["appearance"]).toBe("dark");
    expect(JSON.parse(localStorage.getItem(appearanceStorageKey) ?? "{}")).toMatchObject({
      mode: "dark",
    });

    // Toggle Fetch icons online -> Off marks dirty
    const fetchOnlineGroup = screen.getByRole("group", { name: "Fetch icons online" });
    fireEvent.click(within(fetchOnlineGroup).getByRole("button", { name: "Off" }));
    expect(screen.getByTestId("settings-dirty-badge")).toBeTruthy();

    // Attempting to navigate away while dirty prompts DiscardDialog with Keep editing first
    fireEvent.click(screen.getByRole("button", { name: "← Back to review" }));
    const keepButton = await screen.findByRole("button", { name: "Keep editing" });
    expect(keepButton).toBeTruthy();
    fireEvent.click(keepButton);
    // Draft remains on screen
    expect(screen.getByTestId("settings-dirty-badge")).toBeTruthy();

    // Attempting to navigate away via brand home link while dirty also prompts DiscardDialog
    fireEvent.click(screen.getByRole("link", { name: "Daysplice" }));
    const keepFromBrand = await screen.findByRole("button", { name: "Keep editing" });
    fireEvent.click(keepFromBrand);
    expect(screen.getByTestId("settings-dirty-badge")).toBeTruthy();

    // First save fails -> keeps draft and exposes Retry save
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByTestId("settings-save-error")).toBeTruthy();
    expect(screen.getByTestId("settings-dirty-badge")).toBeTruthy();

    // Retry save succeeds -> sends ONLY changed field (partial PATCH), clears dirty badge
    fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
    await waitFor(() => {
      expect(screen.getByTestId("settings-save-status").textContent).toContain("Saved icon preferences");
    });
    expect(screen.queryByTestId("settings-dirty-badge")).toBeNull();
    const patchRequests = requests.filter(
      (req) => req.path === SETTINGS_ENDPOINT_PATH && req.method === "PATCH",
    );
    expect(patchRequests.at(-1)?.body).toEqual({ icons: { fetchOnline: false } });

    // Local icon cache panel shows stats, refreshes, and clears cleanly
    const cacheBox = screen.getByTestId("settings-icon-cache");
    expect(cacheBox.textContent).toContain("4 cached icons");
    fireEvent.click(screen.getByRole("button", { name: "Refresh icon cache" }));
    await waitFor(() => {
      expect(screen.getByTestId("settings-cache-status").textContent).toContain("Refreshed 4 cached icons");
    });
    fireEvent.click(screen.getByRole("button", { name: "Clear icon cache" }));
    await waitFor(() => {
      expect(screen.getByTestId("settings-cache-status").textContent).toContain("Cleared 4 cached icons");
    });
    expect(cacheBox.textContent).toContain("0 cached icons");
  });

  it("explains certificate and connection failures in the icon cache card until a refresh succeeds (#135)", async () => {
    const client = createDayspliceClient(
      createSettingsLiveTransport({
        failedLookups: [
          { reason: "untrusted-certificate", count: 30 },
          { reason: "network", count: 2 },
          { reason: "timeout", count: 1 },
          { reason: "not-found", count: 1 },
        ],
      }),
    );
    window.history.replaceState(null, "", "/settings");
    render(<App client={client} initialMode="live" initialRangeView="settings" />);

    const failures = await screen.findByTestId("settings-icon-failures");
    expect(failures.textContent).toBe(
      "34 failed lookups: 30 untrusted certificate, 2 connection failed, 1 timed out, 1 no icon available",
    );
    const certificateNote = screen.getByTestId("settings-icon-certificate-note");
    expect(certificateNote.getAttribute("role")).toBe("note");
    expect(certificateNote.textContent).toContain("certificate this computer doesn’t trust for 30 lookups");
    expect(certificateNote.textContent).toContain(
      "install its root certificate in your system’s certificate store, restart Daysplice, then choose Refresh icon cache",
    );
    expect(screen.getByTestId("settings-icon-connection-note").textContent).toContain(
      "3 lookups couldn’t reach the icon service",
    );

    fireEvent.click(screen.getByRole("button", { name: "Refresh icon cache" }));
    await waitFor(() => {
      expect(screen.queryByTestId("settings-icon-certificate-note")).toBeNull();
    });
    expect(screen.queryByTestId("settings-icon-connection-note")).toBeNull();
    expect(screen.queryByTestId("settings-icon-failures")).toBeNull();
  });

  it("keeps the icon cache card quiet when the only failures are sites without an icon (#135)", async () => {
    const client = createDayspliceClient(
      createSettingsLiveTransport({ failedLookups: [{ reason: "not-found", count: 1 }] }),
    );
    window.history.replaceState(null, "", "/settings");
    render(<App client={client} initialMode="live" initialRangeView="settings" />);

    expect((await screen.findByTestId("settings-icon-failures")).textContent).toBe(
      "1 failed lookup: 1 no icon available",
    );
    expect(screen.queryByTestId("settings-icon-certificate-note")).toBeNull();
    expect(screen.queryByTestId("settings-icon-connection-note")).toBeNull();
  });

  it("operates strictly in-memory on /demo/settings with zero API calls", async () => {
    const liveRequests: TransportRequest[] = [];
    const liveClient = createDayspliceClient(
      createSettingsLiveTransport({
        onRequest: (req) => liveRequests.push(req),
      }),
    );
    const fetchSpy = vi.fn(() => {
      throw new Error("Demo settings must never call fetch");
    });
    vi.stubGlobal("fetch", fetchSpy);

    try {
      window.history.replaceState(null, "", "/demo/settings");
      render(<App client={liveClient} initialMode="demo" initialRangeView="settings" />);

      await waitFor(() => {
        expect(screen.getByTestId("settings-storage-details")).toBeTruthy();
      });
      const sourceGroup = screen.getByRole("group", { name: "Icon source" });
      fireEvent.click(within(sourceGroup).getByRole("button", { name: "DuckDuckGo" }));
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

      await waitFor(() => {
        expect(screen.getByTestId("settings-save-status").textContent).toContain("Demo icon preferences");
      });

      // Refresh and clear in Demo memory with zero API traffic
      fireEvent.click(screen.getByRole("button", { name: "Refresh icon cache" }));
      await waitFor(() => {
        expect(screen.getByTestId("settings-cache-status").textContent).toContain("demo icons in memory");
      });
      fireEvent.click(screen.getByRole("button", { name: "Clear icon cache" }));
      await waitFor(() => {
        expect(screen.getByTestId("settings-cache-status").textContent).toContain("Cleared");
      });

      expect(liveRequests).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("validates and saves review.foldGapsUnderSeconds in Live and Demo Settings (#163)", async () => {
    const requests: TransportRequest[] = [];
    const client = createDayspliceClient(
      createSettingsLiveTransport({
        onRequest: (req) => requests.push(req),
      }),
    );

    window.history.replaceState(null, "", "/settings");
    render(<App client={client} initialMode="live" initialRangeView="settings" />);

    const input = (await screen.findByLabelText("Fold Unknown gaps shorter than")) as HTMLInputElement;
    expect(input.value).toBe("1");

    // Out-of-range (61) and fractional (2.5) values are refused without PATCH, keeping entered text for fixing
    for (const bad of ["61", "2.5"]) {
      fireEvent.change(input, { target: { value: bad } });
      fireEvent.click(screen.getByRole("button", { name: "Save review settings" }));
      const fieldError = await screen.findByTestId("settings-review-field-error");
      expect(fieldError.textContent).toMatch(/whole number of seconds from 0 to 60/i);
      expect(input.value).toBe(bad);
      expect(input.getAttribute("aria-invalid")).toBe("true");
    }
    expect(
      requests.filter((req) => req.path === SETTINGS_ENDPOINT_PATH && req.method === "PATCH"),
    ).toHaveLength(0);

    // Valid value 10 saves via partial PATCH and clears dirty badge
    fireEvent.change(input, { target: { value: "10" } });
    expect(screen.getByTestId("settings-review-dirty-badge")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save review settings" }));
    await waitFor(() => {
      expect(screen.getByTestId("settings-review-save-status").textContent).toContain(
        "Saved review preferences",
      );
    });
    expect(screen.queryByTestId("settings-review-dirty-badge")).toBeNull();
    expect(
      requests.filter((req) => req.path === SETTINGS_ENDPOINT_PATH && req.method === "PATCH").at(-1)?.body,
    ).toEqual({ review: { foldGapsUnderSeconds: 10 } });

    // Demo keeps a change in memory with zero network calls
    cleanup();
    const demoLiveRequests: TransportRequest[] = [];
    const demoLiveClient = createDayspliceClient(
      createSettingsLiveTransport({
        onRequest: (req) => demoLiveRequests.push(req),
      }),
    );
    window.history.replaceState(null, "", "/demo/settings");
    render(<App client={demoLiveClient} initialMode="demo" initialRangeView="settings" />);
    const demoInput = (await screen.findByLabelText("Fold Unknown gaps shorter than")) as HTMLInputElement;
    expect(demoInput.value).toBe("1");
    fireEvent.change(demoInput, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save review settings" }));
    await waitFor(() => {
      expect(screen.getByTestId("settings-review-save-status").textContent).toContain(
        "Demo review preferences updated in memory",
      );
    });
    expect(demoLiveRequests).toEqual([]);
  });

  it("preserves edits made to Review or Icons while the other section save is in flight (#163)", async () => {
    const pendingPatches: (() => void)[] = [];
    const baseTransport = createSettingsLiveTransport();
    const delayedTransport: ClientTransport = {
      async request(req: TransportRequest): Promise<TransportResponse> {
        const res = await baseTransport.request(req);
        if (req.path === SETTINGS_ENDPOINT_PATH && req.method === "PATCH") {
          await new Promise<void>((resolve) => {
            pendingPatches.push(resolve);
          });
        }
        return res;
      },
    };

    window.history.replaceState(null, "", "/settings");
    render(
      <App
        client={createDayspliceClient(delayedTransport)}
        initialMode="live"
        initialRangeView="settings"
      />,
    );

    const foldInput = (await screen.findByLabelText("Fold Unknown gaps shorter than")) as HTMLInputElement;
    const fetchOnlineGroup = screen.getByRole("group", { name: "Fetch icons online" });
    const fetchOnlineOn = within(fetchOnlineGroup).getByRole("button", { name: "On" });
    const fetchOnlineOff = within(fetchOnlineGroup).getByRole("button", { name: "Off" });
    expect(fetchOnlineOn).toHaveAttribute("aria-pressed", "true");
    expect(foldInput.value).toBe("1");

    // 1. Start saving Icons while Review is clean, then edit Review before Icons finishes.
    fireEvent.click(fetchOnlineOff);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => {
      expect(pendingPatches).toHaveLength(1);
    });
    fireEvent.change(foldInput, { target: { value: "12" } });
    // Review save stays serialized while Icons save is pending.
    expect(screen.getByRole("button", { name: "Save review settings" })).toBeDisabled();
    const finishIconsSave = pendingPatches.shift();
    if (finishIconsSave === undefined) throw new Error("Expected pending Icons PATCH");
    finishIconsSave();
    await waitFor(() => {
      expect(screen.getByTestId("settings-save-status").textContent).toContain("Saved icon preferences");
    });
    expect(foldInput.value).toBe("12");
    expect(screen.getByTestId("settings-review-dirty-badge")).toBeTruthy();

    // 2. Now start saving Review while Icons is clean, then edit Icons before Review finishes.
    fireEvent.click(screen.getByRole("button", { name: "Save review settings" }));
    await waitFor(() => {
      expect(pendingPatches).toHaveLength(1);
    });
    fireEvent.click(fetchOnlineOn);
    expect(fetchOnlineOn).toHaveAttribute("aria-pressed", "true");
    // Icons save stays serialized while Review save is pending.
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    const finishReviewSave = pendingPatches.shift();
    if (finishReviewSave === undefined) throw new Error("Expected pending Review PATCH");
    finishReviewSave();
    await waitFor(() => {
      expect(screen.getByTestId("settings-review-save-status").textContent).toContain(
        "Saved review preferences",
      );
    });
    expect(fetchOnlineOn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("settings-dirty-badge")).toBeTruthy();
  });
});
