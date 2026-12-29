import { onMounted, onUnmounted, reactive } from "vue";
import { api, apiWithKey, call, noServer, token } from "./server.js";

// Live updates from the server: a note changed on another device is told to every open page of that person at once
// ("notebook", with the page that made the change), and the notes ask again. The connection comes back by itself after a drop.
export const live = reactive({ on: false });
let source = null, retry = 0, wanted = false;
// The connection is opened with a one-minute ticket, asked for with the sign-in key in a header, so the key itself
// never goes in an address (a proxy's logs keep addresses: security audit L-2). A server older than 0.1.23 has no
// tickets: the key goes in the address then, as before.
let opening = false;
async function addressNow() {
  if (!token()) return api("events");
  try { const { ticket } = await call("events/ticket", { method: "POST", body: {} }); return new URL(api("events"), location.href).href + (ticket ? "?ticket=" + encodeURIComponent(ticket) : ""); }
  catch (e) { if (e.status === 404 || e.status === 405) return apiWithKey("events"); throw e; }
}
export async function startLive() {
  wanted = true;
  if (noServer() || opening || (source && source.readyState !== EventSource.CLOSED)) return;
  opening = true;
  let address;
  try { address = await addressNow(); } catch { opening = false; setTimeout(() => wanted && startLive(), Math.min(30_000, 2000 * 2 ** retry++)); return; }
  opening = false;
  if (!wanted || (source && source.readyState !== EventSource.CLOSED)) return;
  source = new EventSource(address);
  source.addEventListener("hello", () => { live.on = true; retry = 0; });
  source.addEventListener("notebook", (e) => { let d = {}; try { d = JSON.parse(e.data); } catch {} window.dispatchEvent(new CustomEvent("notes:notebook", { detail: d })); });
  source.onerror = () => {
    live.on = false;
    if (source.readyState === EventSource.CLOSED) { source = null; setTimeout(() => wanted && startLive(), Math.min(30_000, 2000 * 2 ** retry++)); }
  };
}
export function stopLive() { wanted = false; source?.close(); source = null; live.on = false; }
