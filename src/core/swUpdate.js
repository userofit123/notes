// The web app keeps a copy of itself (the service worker), so it opens without the server. When the server has a new
// Notes, that copy used to keep showing the old one for two or three more visits, or for good in a window left open
// (R's browser still showed the layout from two releases before). Now: it looks for a new build when the page opens,
// every half hour and whenever the page comes back into view, and once the new build has taken over, the page loads
// again right away if it has only just opened, or else the next time it is out of sight, so nobody's typing is cut off.
import { reloadForUpdate } from "./stale.js";

const web = /^https?:$/.test(location.protocol) && !window.notesApp && "serviceWorker" in navigator;
if (web) {
  const opened = Date.now();
  const hadOne = !!navigator.serviceWorker.controller; // (the very first visit: nothing to replace)
  let ready = false;
  const now = () => { if (ready && (document.hidden || Date.now() - opened < 20_000)) reloadForUpdate(); };
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (!hadOne) return; ready = true; now(); });
  document.addEventListener("visibilitychange", now);
  addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js", { scope: "./", updateViaCache: "none" }).then((reg) => {
      const look = () => reg.update().catch(() => {});
      look(); // (registering again doesn't look by itself)
      setInterval(look, 30 * 60_000);
      document.addEventListener("visibilitychange", () => { if (!document.hidden) look(); });
    }).catch(() => {});
  });
}
