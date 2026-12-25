import { onMounted, onUnmounted, reactive } from "vue";
import { apiWithKey, noServer } from "./server.js";

// Live updates from the server: a note changed on another device is told to every open page of that person at once
// ("notebook", with the page that made the change), and the notes ask again. The connection comes back by itself after a drop.
export const live = reactive({ on: false });
let source = null, retry = 0, wanted = false;
export function startLive() {
  wanted = true;
  if (noServer() || (source && source.readyState !== EventSource.CLOSED)) return;
  source = new EventSource(apiWithKey("events"));
  source.addEventListener("hello", () => { live.on = true; retry = 0; });
  source.addEventListener("notebook", (e) => { let d = {}; try { d = JSON.parse(e.data); } catch {} window.dispatchEvent(new CustomEvent("notes:notebook", { detail: d })); });
  source.onerror = () => {
    live.on = false;
    if (source.readyState === EventSource.CLOSED) { source = null; setTimeout(() => wanted && startLive(), Math.min(30_000, 2000 * 2 ** retry++)); }
  };
}
export function stopLive() { wanted = false; source?.close(); source = null; live.on = false; }
