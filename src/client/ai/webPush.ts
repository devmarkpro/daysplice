import { z } from "zod";
import { pushSubscription, type PushRequest } from "../../contracts/webPush.ts";

const scope = "/assets/daysplice-push/";

export function linkedRun() {
  if (typeof window === "undefined" || window.location.pathname !== "/organize/autopilot") return null;
  const match = /^#run-(.+)$/.exec(window.location.hash);
  return z.uuid().safeParse(match?.[1]).data ?? null;
}

export function supportsPush() {
  return window.isSecureContext && !!navigator.serviceWorker && typeof PushManager !== "undefined";
}

async function activeWorker() {
  const registration = await navigator.serviceWorker.register("/assets/push-worker.js", { scope });
  if (registration.active) return registration;
  // serviceWorker.ready would wait for a worker controlling the page, outside our narrow scope.
  const worker = registration.installing ?? registration.waiting;
  if (!worker) throw new Error("Worker unavailable");
  await new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => finish(false), 15000);
    function finish(ready: boolean) {
      window.clearTimeout(timeout);
      worker?.removeEventListener("statechange", check);
      if (ready) resolve();
      else reject(new Error("Worker unavailable"));
    }
    function check() {
      if (worker?.state === "activated" || worker?.state === "redundant") finish(worker.state === "activated");
    }
    worker.addEventListener("statechange", check);
    check();
  });
  return registration;
}

export async function subscribeBrowser(request: PushRequest) {
  const { publicKey } = await request({ action: "key" });
  if (!publicKey) throw new Error("Missing public key");
  const registration = await activeWorker();
  const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
  const { endpoint, keys } = subscription.toJSON();
  return { publicKey, subscription: pushSubscription.parse({ endpoint, keys }) };
}

export async function currentSubscription() {
  const registration = await navigator.serviceWorker?.getRegistration(scope);
  if (registration?.scope !== new URL(scope, window.location.origin).href) return null;
  return registration.pushManager.getSubscription();
}
