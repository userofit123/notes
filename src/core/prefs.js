// How Notes looks and is laid out, kept with the account on its server, so the browser and the apps look the same
// (R: "Desktop should be the web app also"): the look (Settings › Appearance, but not a photo wallpaper, which stays
// on the device that has the photo), and on a computer the view, whether the sidebar shows and the list's width, and the
// server's nickname. Each device still keeps its own copy (localStorage), for when the server can't be reached, and a
// phone keeps its own view.
import { watch } from "vue";
import { call, noServer } from "./server.js";
import { theme } from "./theme.js";
import { notebook } from "../stores/notebook.js";

const page = Math.random().toString(36).slice(2);
// the look, without what belongs to this device alone (a photo, and a wallpaper that is a photo)
function lookOf(t) {
  const out = JSON.parse(JSON.stringify(t));
  delete out.photo;
  if (out.bg === "photo") delete out.bg;
  if (out.times) for (const k of Object.keys(out.times)) { if (out.times[k]) { delete out.times[k].photo; if (out.times[k].bg === "photo") delete out.times[k].bg; } }
  return out;
}
let applying = false, timer = null, lastSent = "";
function push() {
  clearTimeout(timer);
  notebook.prefsDirty = true; // (what the server says meanwhile doesn't overwrite it: stores/notebook.js)
  timer = setTimeout(async () => {
    if (noServer() || !notebook.prefs) return;
    const body = JSON.stringify(notebook.prefs);
    if (body === lastSent) { notebook.prefsDirty = false; return; }
    try { await call("notebook/prefs", { method: "PUT", body: { prefs: notebook.prefs, from: page } }); lastSent = body; if (JSON.stringify(notebook.prefs) === body) notebook.prefsDirty = false; } catch {}
  }, 1200);
}
export function setPref(k, v) {
  if (!notebook.prefs) return;
  notebook.prefs = { ...notebook.prefs, [k]: v };
  push();
}
// What the server says, put to use here; and the first time (nothing there yet), this device's choices go up.
watch(() => notebook.prefs, (p) => {
  if (!p || noServer()) return;
  if (!p.look) { notebook.prefs = { ...p, look: lookOf(theme) }; push(); return; }
  const mine = lookOf(theme);
  if (JSON.stringify(mine) !== JSON.stringify({ ...mine, ...p.look })) {
    applying = true;
    for (const [k, v] of Object.entries(p.look)) if (k in theme) theme[k] = v;
    queueMicrotask(() => (applying = false));
  }
  dispatchEvent(new CustomEvent("notes:prefs", { detail: p }));
}, { immediate: true });
// A change to the look here goes to the server (a moment later, so a slider's drag is one change).
watch(() => JSON.stringify(lookOf(theme)), (now) => {
  if (applying || !notebook.prefs || noServer()) return;
  if (JSON.stringify(notebook.prefs.look ?? null) === now) return;
  notebook.prefs = { ...notebook.prefs, look: JSON.parse(now) };
  push();
});
