/* global location, localStorage, document, matchMedia */
// Apply the empty shell"s surface before the deferred client can paint.
// The provider computes the contrast-adjusted accent before rendering controls.
(() => {
  if (location.pathname === "/design") return;
  let preference;
  try {
    const saved = JSON.parse(localStorage.getItem("daysplice.appearance.v1") ?? "null");
    if (saved && ["light", "dark", "system"].includes(saved.mode) &&
        ["comfortable", "compact"].includes(saved.density) &&
        (saved.colorBy === undefined || ["tool", "category"].includes(saved.colorBy)) &&
        (saved.surface === undefined || ["neutral", "warm", "cool"].includes(saved.surface)) &&
        typeof saved.accent === "string" && /^#[0-9a-f]{6}$/i.test(saved.accent)) {
      preference = saved;
    }
  } catch {
    // Storage may be unavailable or contain an older format.
  }
  const root = document.documentElement;
  const mode = preference?.mode ?? "system";
  const dark = mode === "system" ? matchMedia("(prefers-color-scheme: dark)").matches : mode === "dark";
  root.dataset.appearance = dark ? "dark" : "light";
  root.dataset.surface = preference?.surface ?? "cool";
  root.dataset.density = preference?.density ?? "comfortable";
  if (preference) root.style.setProperty("--ds-accent-apricot", preference.accent);
})();
