import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { z } from "zod";
import type { AutopilotRun } from "../../contracts/autopilot.ts";
import type { PushRequest } from "../../contracts/webPush.ts";
import { currentSubscription, subscribeBrowser, supportsPush } from "./webPush.ts";
import { notificationCursor, notificationEvents, notificationPolicy, type NotificationPolicy } from "../../contracts/notifications.ts";
import { defaultNotifications, nextNotification, runEvents, selectedRun, startDelivery } from "../../domain/notifications.ts";
import css from "./AiData.module.css";
import styles from "../settings/SettingsView.module.css";

const labels = { exceptions: "Needs attention", projects: "New projects", categories: "New categories", assignments: "Assignments",
  titles: "Session titles", rules: "Rules", reports: "Briefs and reviews" };
const preferences = z.strictObject({ policy: notificationPolicy, desktop: z.boolean(), cursor: notificationCursor, pushId: z.uuid().optional() });
type Preferences = z.infer<typeof preferences>;
const defaults: Preferences = { policy: defaultNotifications, desktop: false, cursor: startDelivery(0) };
const changed = "daysplice-notifications";
const storageKey = (demo: boolean) => `daysplice.alerts.v1:${demo ? "demo" : "live"}`;
function read(key: string) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function parse(raw: string | null) {
  try { return raw ? preferences.parse(JSON.parse(raw)) : defaults; } catch { return defaults; }
}
function save(key: string, data: Preferences) {
  window.localStorage.setItem(key, JSON.stringify(preferences.parse(data)));
  window.dispatchEvent(new Event(changed));
}
function subscribe(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(changed, callback);
  return () => { window.removeEventListener("storage", callback); window.removeEventListener(changed, callback); };
}
function usePreferences(key: string) {
  const raw = useSyncExternalStore(subscribe, () => read(key), () => null);
  return useMemo(() => parse(raw), [raw]);
}
function canAlert() {
  return typeof Notification !== "undefined" && typeof navigator !== "undefined" && !!navigator.locks;
}
export function focusRun(id: string) {
  const node = document.getElementById(`run-${id}`);
  if (node) {
    node.focus();
    node.scrollIntoView({ block: "center" });
  }
}

// Only the lock holder advances the shared cursor. Each tab rechecks permission inside the lock.
export function useDesktopAlerts(demo: boolean, runs: readonly AutopilotRun[] | undefined, zone: string | null, open: (id: string) => void) {
  const key = storageKey(demo);
  const { desktop, policy } = usePreferences(key);
  const onOpen = useRef(open);
  useLayoutEffect(() => { onOpen.current = open; }, [open]);
  const policyKey = JSON.stringify(policy);
  useEffect(() => {
    if (demo || !zone || !runs?.length || !desktop || !canAlert()) return;
    let active = true;
    function deliver() {
      if (!zone || !runs) return;
      void navigator.locks.request(key, () => {
        if (!active) return;
        if (Notification.permission !== "granted") {
          window.dispatchEvent(new Event("daysplice-permission"));
          return;
        }
        const current = parse(read(key));
        if (!current.desktop) return;
        const next = nextNotification(current.policy, current.cursor, runs, Date.now(), zone);
        if (!next) return;
        // Reserve before notifying. If browser storage fails, no other tab can safely deduplicate delivery.
        save(key, { ...current, cursor: next.cursor });
        let notice: Notification;
        try {
          notice = new Notification("Daysplice", {
            body: next.digest ? "Your daily summary is ready." : "An Autopilot result is ready.",
            tag: next.digest ? "daysplice-summary" : `daysplice-${next.runId}`,
          });
        } catch (error) {
          save(key, current);
          throw error;
        }
        notice.onclick = () => { window.focus(); onOpen.current(next.runId); notice.close(); };
      }).catch(() => {
        // History is authoritative even on browsers without a usable desktop notification API.
        if (active) window.dispatchEvent(new Event("daysplice-alert-failed"));
      });
    }
    deliver();
    const timer = window.setInterval(deliver, 60000);
    return () => { active = false; window.clearInterval(timer); };
  }, [demo, runs, zone, desktop, policyKey, key]);
}

async function removePush(key: string, request: PushRequest, id: string) {
  const current = parse(read(key));
  if (current.pushId !== id) return;
  async function unsubscribe() {
    const subscription = await currentSubscription();
    if (subscription && !await subscription.unsubscribe() && await currentSubscription()) throw new Error("Browser removal failed");
  }
  // Either side may be offline. Try both and keep the handle until both confirm removal.
  const results = await Promise.allSettled([request({ action: "remove", id }), unsubscribe()]);
  if (results.some((result) => result.status === "rejected")) throw new Error("Removal incomplete");
  save(key, { ...current, pushId: undefined });
}

function PushControls({ storage, request, pushId }: { storage: string; request: PushRequest; pushId: string | undefined }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const supported = canAlert() && supportsPush();
  useEffect(() => {
    if (!pushId || !supported) return;
    let active = true;
    const check = () => {
      void navigator.locks.request(storage, async () => {
        if (!active || parse(read(storage)).pushId !== pushId) return;
        const result = await request({ action: "status", id: pushId });
        if (result.active && Notification.permission === "granted" && await currentSubscription()) {
          if (active) setMessage("Web Push is on for this browser.");
          return;
        }
        await removePush(storage, request, pushId);
        setMessage("Web Push expired or permission was revoked. Check your browser settings before enabling it again.");
      }).catch(() => { if (active) setMessage("Could not check Web Push. Reconnect to Daysplice and try again."); });
    };
    check();
    const timer = window.setInterval(check, 60000);
    window.addEventListener("focus", check);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener("focus", check); };
  }, [storage, request, pushId, supported]);

  async function enable() {
    if (await Notification.requestPermission() !== "granted") {
      setMessage("Web Push permission was not granted. Check Run history instead.");
      return;
    }
    await navigator.locks.request(storage, async () => {
      const current = parse(read(storage));
      if (current.pushId || current.desktop || current.policy.mode === "off") return;
      const id = crypto.randomUUID();
      // Keep the removal handle even if the enrollment response is lost.
      save(storage, { ...current, pushId: id });
      try {
        const browser = await subscribeBrowser(request);
        const result = await request({ action: "enroll", id, policy: current.policy, ...browser });
        if (!result.active) throw new Error("Enrollment refused");
        setMessage("Web Push is on for this browser.");
      } catch (error) {
        await removePush(storage, request, id);
        throw error;
      }
    });
  }
  async function toggle() {
    setBusy(true);
    setMessage("");
    try {
      if (pushId) {
        const remove = () => removePush(storage, request, pushId);
        if (navigator.locks) await navigator.locks.request(storage, remove);
        else await remove();
        setMessage("Web Push is off for this browser.");
      } else await enable();
    } catch {
      setMessage(pushId ? "Could not confirm removal. Reconnect and disable Web Push again." :
        "Could not enable Web Push. Check your browser and connection. Run history is still available.");
    } finally { setBusy(false); }
  }
  if (!supported && !pushId) return <p>Web Push is unavailable in this browser.</p>;
  return <>
    <h3>Web Push</h3>
    <p>Get a generic alert even with this tab closed while the local service runs. Your browser’s external push service sees delivery timing, not activity details.</p>
    {pushId && <p>Disable Web Push before changing these choices.</p>}
    <div className={css.line}>
      <button className={styles.secondaryButton} disabled={busy} onClick={() => void toggle()}>
        {pushId ? "Disable Web Push" : "Enable Web Push in this browser"}</button>
    </div>
    {message && <p role="status">{message}</p>}
  </>;
}

export function Notifications({ demo, runs, zone, webPush }: {
  demo: boolean; runs: readonly AutopilotRun[]; zone: string; webPush: PushRequest;
}) {
  const key = storageKey(demo);
  const { policy, desktop, pushId } = usePreferences(key);
  const [message, setMessage] = useState("");
  const [asking, setAsking] = useState(false);
  const supported = !demo && canAlert();
  useEffect(() => {
    const failed = () => setMessage("Desktop delivery failed. Your results are still in Run history.");
    window.addEventListener("daysplice-alert-failed", failed);
    return () => window.removeEventListener("daysplice-alert-failed", failed);
  }, []);
  const [granted, setGranted] = useState(() => supported && Notification.permission === "granted");
  useEffect(() => {
    const refresh = () => setGranted(supported && Notification.permission === "granted");
    window.addEventListener("focus", refresh);
    window.addEventListener("daysplice-permission", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("daysplice-permission", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [supported]);
  function change(patch: Partial<NotificationPolicy> | ((policy: NotificationPolicy) => Partial<NotificationPolicy>), enable?: boolean) {
    const commit = () => {
      const current = parse(read(key));
      if (current.pushId) return;
      const updated = { ...current.policy, ...(typeof patch === "function" ? patch(current.policy) : patch) };
      const enabled = updated.mode !== "off" && (enable ?? current.desktop);
      save(key, { policy: updated, desktop: enabled, cursor: enabled && !current.desktop ? startDelivery(Date.now()) : current.cursor });
      setMessage("");
    };
    const failed = () => setMessage("Could not save alert preferences. Check browser storage.");
    if (navigator.locks) void navigator.locks.request(key, commit).catch(failed);
    else {
      try { commit(); } catch { failed(); }
    }
  }
  async function allow() {
    setAsking(true);
    try {
      const permission = await Notification.requestPermission();
      setGranted(permission === "granted");
      if (permission === "granted") change({}, true);
      else setMessage("Desktop permission was not granted. Check Run history instead.");
    } catch { setMessage("Desktop notifications are unavailable. Check Run history instead."); }
    finally { setAsking(false); }
  }
  const inbox = runs.filter((run) => selectedRun(policy, run));
  return <details className={css.preview}>
    <summary>Notifications</summary>
    <div className={css.panel}>
      <label>Notify me about<select disabled={!!pushId} value={policy.mode} onChange={(e) => change({ mode: notificationPolicy.shape.mode.parse(e.target.value) })}>
        <option value="off">Off</option><option value="exceptions">Exceptions only</option><option value="digest">Daily digest</option>
        <option value="every">Every completed run</option><option value="selected">Selected actions</option>
      </select></label>
      {policy.mode === "selected" && <div className={css.fields}>{notificationEvents.map((event) =>
        <label key={event} className={css.check}><input type="checkbox" disabled={!!pushId} checked={policy.selected.includes(event)}
          onChange={(e) => {
            const checked = e.target.checked;
            change(({ selected }) => ({ selected: checked ? [...new Set([...selected, event])] : selected.filter((v) => v !== event) }));
          }} />{labels[event]}</label>)}</div>}
      {policy.mode !== "off" && <>
        <p>Times use {zone}. Equal start and end times turn quiet hours off.</p>
        <div className={css.grid}>{([ ["quietStart", "Quiet from"], ["quietEnd", "Quiet until"], ["digestTime", "Daily digest time"] ] as const)
          .filter(([field]) => field !== "digestTime" || policy.mode === "digest").map(([field, label]) =>
            <label key={field}>{label}<input type="time" disabled={!!pushId} value={policy[field]} onChange={(e) => { if (e.target.value) change({ [field]: e.target.value }); }} /></label>)}</div>
        {!pushId && <><p>Desktop alerts work while Daysplice is open. They never include names or activity details.</p>
        {supported ? <div className={css.line}>
          {desktop && !granted && <p>Browser permission was revoked. Check your site settings.</p>}
          <button className={styles.secondaryButton} disabled={asking} onClick={() => desktop ? change({}, false) : void allow()}>
            {desktop ? "Disable desktop alerts" : "Enable desktop alerts"}</button></div>
          : <p>{demo ? "Demo keeps notifications in the app." : "This browser cannot show desktop alerts. Use Run history instead."}</p>}</>}
        {!demo && !desktop && <PushControls storage={key} request={webPush} pushId={pushId} />}
        {desktop && <p>Disable desktop alerts to switch to Web Push for closed tabs.</p>}
        <h3>Recent results</h3>
        {!inbox.length && <p>No matching results yet.</p>}
        {inbox.map((run, index) => <div key={run.id} className={css.line}><span>{run.date} · {runEvents(run).map((e) => labels[e]).join(", ")}</span>
          <button className={styles.secondaryButton} aria-label={`Review result ${index + 1} for ${run.date}`} onClick={() => focusRun(run.id)}>Review result</button></div>)}
      </>}
      {message && <p role="status">{message}</p>}
    </div>
  </details>;
}
