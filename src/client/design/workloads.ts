import type { DiscoveredDeviceV1, IncompleteRangeV1 } from "../../contracts/index.ts";
import type { ObservedIdleEventInput, ObservedWindowEventInput, Project } from "../../domain/index.ts";
import type { DayspliceClient } from "../api/client.ts";
import { createDemoClient } from "../day-review/demoClient.ts";

export const workloads = [
  { id: "quiet", name: "Quiet day", detail: "Three long intervals with different assignments." },
  { id: "fragmented", name: "Fragmented day", detail: "3,000 captures with one-millisecond gaps." },
  { id: "dense", name: "Dense day", detail: "10,000 short captures across a single day." },
  { id: "session", name: "Long session", detail: "480 captures within 32 minutes." },
  { id: "switches", name: "Quick switches", detail: "480 quarter-second captures in two minutes." },
  { id: "unassigned", name: "No assignments", detail: "Compare tools without sample rules." },
  { id: "week", name: "Irregular week", detail: "Early starts, evening work, idle and missing coverage." },
  { id: "catalog", name: "Large catalog", detail: "200 additional projects with similar names." },
  { id: "labels", name: "Long labels", detail: "Long app names and mixed writing systems." },
  { id: "empty", name: "Empty day", detail: "No activity to show." },
  { id: "partial", name: "Partial day", detail: "A missing window read between two captures." },
  { id: "offline", name: "Offline", detail: "Retry the failed connection to restore the example." },
] as const;

type Workload = (typeof workloads)[number]["id"];
const tools = ["Code Studio", "Notebook", "Terminal", "Calendar"] as const;
const longLabel = "Studio · Planificación de proyectos · 設計レビュー · مراجعة التصميم · Projektübersicht";
const monday = Date.parse("2026-03-09T13:00:00.000Z");
const minute = 60_000;
const iso = (offset: number) => new Date(monday + offset).toISOString();

export function workloadEvidence(id: Workload, device: DiscoveredDeviceV1) {
  const windowEvents: ObservedWindowEventInput[] = [];
  const idleEvents: ObservedIdleEventInput[] = [];
  const incompleteRanges: IncompleteRangeV1[] = [];
  const { deviceId, windowBucketId, afkBucketId } = device;
  if (deviceId !== "workstation-alpha" || !windowBucketId || !afkBucketId || id === "empty") {
    return { windowEvents, idleEvents };
  }

  const capture = (start: number, end: number, app: string) => {
    windowEvents.push({
      eventId: `example-window-${windowEvents.length}`, bucketId: windowBucketId,
      deviceId, start: iso(start), end: iso(end), app, title: "Synthetic window detail",
    });
  };
  const presence = (start: number, end: number, status: ObservedIdleEventInput["status"]) => {
    idleEvents.push({
      eventId: `example-presence-${idleEvents.length}`, bucketId: afkBucketId,
      deviceId, start: iso(start), end: iso(end), status,
    });
  };

  if (id === "week") {
    for (const [day, startHour] of [[0, 7], [1, 13], [3, 18], [4, 8], [6, 10]] as const) {
      const start = ((day * 24 + startHour - 9) * 60) * minute;
      capture(start, start + 50 * minute, "Code Studio");
      capture(start + 80 * minute, start + 120 * minute, "Video Call");
      presence(start, start + 50 * minute, "not-afk");
      presence(start + 50 * minute, start + 65 * minute, "afk");
      presence(start + 65 * minute, start + 120 * minute, "not-afk");
    }
  } else if (id === "partial") {
    capture(0, 30 * minute, "Code Studio");
    capture(45 * minute, 60 * minute, "Notebook");
    presence(0, 60 * minute, "not-afk");
    incompleteRanges.push({
      watcher: "window", bucketId: windowBucketId, reason: "limit-saturated",
      start: iso(30 * minute), end: iso(45 * minute),
    });
  } else {
    const { count, step, gap } = workloadShape(id);
    presence(0, count * step, "not-afk");
    for (let index = 0; index < count; index++) {
      const app = id === "labels" ? `${longLabel} ${index + 1}` : tools[index % tools.length] ?? "Studio";
      capture(index * step, (index + 1) * step - gap, app);
    }
  }
  return { windowEvents, idleEvents, incompleteRanges };
}

function workloadShape(id: Workload) {
  switch (id) {
    case "dense": return { count: 10_000, step: 3000, gap: 0 };
    case "fragmented": return { count: 3000, step: 8000, gap: 1 };
    case "switches": return { count: 480, step: 250, gap: 0 };
    case "session": return { count: 480, step: 4000, gap: 0 };
    case "unassigned": return { count: 48, step: 5 * minute, gap: 0 };
    default: return { count: 3, step: 30 * minute, gap: 0 };
  }
}

function sampleProjects(): Project[] {
  return Array.from({ length: 200 }, (_, index) => ({
    id: `lab-${index}`, name: `Studio planning · ${String(index + 1).padStart(3, "0")}`,
    color: "indigo", archivedAt: null, createdAt: iso(0), updatedAt: iso(0),
  }));
}

export function createWorkloadClient(id: Workload): DayspliceClient {
  const client = createDemoClient({
    sampleRules: id !== "unassigned",
    evidence: (device) => workloadEvidence(id, device),
    extraProjects: id === "catalog" ? sampleProjects() : [],
  });
  if (id !== "offline") return client;
  let failed = false;
  return {
    ...client,
    async getHealth(signal) {
      const health = await client.getHealth(signal);
      // Strict Mode cancels the first mount. Only a visible failure should consume the outage.
      signal?.throwIfAborted();
      if (!failed) {
        failed = true;
        throw new Error("Synthetic service outage");
      }
      return health;
    },
  };
}
