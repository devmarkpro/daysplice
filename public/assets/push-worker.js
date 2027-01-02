/* global self */
// This worker has no fetch handler and cannot approve a change.
const validRun = (id) => typeof id === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id);
self.addEventListener("push", (event) => {
  const id = event.data?.text();
  if (!validRun(id)) return;
  event.waitUntil(self.registration.showNotification("Daysplice", {
    body: "An Autopilot result is ready.", tag: `daysplice-${id}`, data: id,
  }));
});
self.addEventListener("notificationclick", (event) => {
  const id = event.notification.data;
  event.notification.close();
  if (validRun(id)) event.waitUntil(self.clients.openWindow(`/organize/autopilot#run-${id}`));
});
