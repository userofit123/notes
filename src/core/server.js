import { reactive } from "vue";
import { plainRefused, plainRefusedText } from "./serverList.js";
// Where the Notes server is. Empty: the same place this page came from (the usual case).
// The desktop app is not served by it: there the open account (core/accounts.js, Settings → Servers & accounts) sets it.
const KEY = "notes:server";
export const serverBase = () => (localStorage.getItem(KEY) ?? "").replace(/\/+$/, "");
export const setServerBase = (v) => localStorage.setItem(KEY, (v ?? "").trim());
// In the apps, no address means no server: the phone's own account (core/accounts.js). Nothing is asked then;
// Notes works from what this device keeps, and what needs a server says so.
export const noServer = () => !!(window.notesApp?.desktop || window.notesApp?.android) && !serverBase();
// The connection to the server isn't encrypted: plain http to another computer (not this one). Passwords and the
// sign-in key would cross the network as plain text.
export function plainHttp() {
  const base = serverBase() || (window.notesApp ? "" : location.href);
  if (!base) return false;
  try {
    const u = new URL(base, location.href);
    return u.protocol === "http:" && !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(u.hostname);
  } catch { return false; }
}
// In the Android app, plain http to anywhere but the home network is refused (core/serverList.js): a server saved
// with such an address says so, instead of "nothing answers".
export const refusedPlain = () => !!serverBase() && plainRefused(serverBase(), !!window.notesApp?.android);
const plainError = () => Object.assign(new Error(plainRefusedText(serverBase())), { status: 0, plain: true });
export const api = (p) => `${serverBase() ? serverBase() + "/" : ""}api/${p}`;

// Signing in: the server gives this device a key (token) that goes with every request.
const TOKEN = "notes:token";
export const token = () => localStorage.getItem(TOKEN);
export const setToken = (t) => (t ? localStorage.setItem(TOKEN, t) : localStorage.removeItem(TOKEN));
// An address for things that can't send the key in a header (live updates, downloads).
// A full address: one used in CSS (the wallpaper) would otherwise be read from the stylesheet's folder.
export const apiWithKey = (p) => new URL(api(p), location.href).href + (token() ? (p.includes("?") ? "&" : "?") + "token=" + encodeURIComponent(token()) : "");
// Who is signed in: unknown (still asking), in, out (needs to sign in), setup (no account yet), away (no server answers).
export const session = reactive({ status: "unknown", user: null, mode: null, via: null });
// via: how the person got in: "password", "header" (a login service in front of Notes) or "off" (sign-in turned off).
// A brand-new server reached from outside its owner's own network asks for the setup code it printed in its log, with
// the first account (server/auth.js). needed: it asks for one here.
export const setup = reactive({ code: "", needed: false });

// A request that never gets an answer (a phone that changed network while it was on its way) is given up, as if the
// server were away: what it carried is still here, and is sent again. Each sign of life starts the wait over.
const QUIET = 45_000;
const gaveUp = () => new DOMException("The server didn't answer in time", "TimeoutError");
function patience(ms, giveUp) {
  let t = setTimeout(giveUp, ms);
  return { more: (next = QUIET) => { clearTimeout(t); t = setTimeout(giveUp, next); }, done: () => clearTimeout(t) };
}
// The answer, as it comes in: a long one over a slow connection may take its time.
async function dataOf(res, wait) {
  if (!res.body?.getReader) return res.json();
  const r = res.body.getReader(), d = new TextDecoder();
  for (let s = ""; ;) { const { done, value } = await r.read(); if (done) return JSON.parse(s + d.decode()); wait.more(); s += d.decode(value, { stream: true }); }
}
// A file (a picture, a book) is sent with an XMLHttpRequest, which tells how far it has got (onprogress: 0 to 1).
export function sendFile(p, blob, { method = "POST", onprogress = null, headers = {} } = {}) {
  return new Promise((ok, no) => {
    const x = new XMLHttpRequest(), end = (fn, v) => { wait.done(); fn(v); };
    const wait = patience(QUIET, () => { x.abort(); no(gaveUp()); });
    x.open(method, api(p));
    for (const [k, v] of Object.entries({ ...(token() ? { authorization: "Bearer " + token() } : {}), ...headers })) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => { wait.more(); if (e.lengthComputable) onprogress?.(e.loaded / e.total); };
    x.onload = () => { let data = {}; try { data = JSON.parse(x.responseText); } catch { /* no words with it */ } end(ok, { ok: x.status >= 200 && x.status < 300, status: x.status, data }); };
    x.onerror = () => end(no, new TypeError("Failed to fetch"));
    x.send(blob);
  });
}

export async function call(p, opts = {}) {
  if (noServer()) throw Object.assign(new Error("no server"), { status: 0 });
  if (refusedPlain()) throw plainError();
  // (the device's own id: Settings > Devices, and this device's own reminder settings)
  const headers = { ...(opts.body !== undefined && !(opts.body instanceof Blob) ? { "content-type": "application/json" } : {}), ...(token() ? { authorization: "Bearer " + token() } : {}), "x-notes-device": deviceId };
  let res;
  if (opts.body instanceof Blob) res = await sendFile(p, opts.body, { method: opts.method, headers });
  else {
    const body = opts.body === undefined ? undefined : JSON.stringify(opts.body), stop = new AbortController();
    // (fetch doesn't tell how far it has got: a long note gets the time a slow connection needs, 10 KB a second)
    const wait = patience(QUIET + (body?.length ?? 0) / 10, () => stop.abort(gaveUp()));
    try {
      const r = await fetch(api(p), { ...opts, headers, body, signal: stop.signal });
      wait.more();
      const data = dataOf(r, wait);
      res = { ok: r.ok, status: r.status, data: await (r.ok ? data : data.catch(() => ({}))) };
    } finally { wait.done(); }
  }
  if (res.status === 401 && !p.startsWith("auth/")) { session.status = "out"; session.user = null; }
  if (!res.ok) throw Object.assign(new Error(`server said ${res.status}`), { status: res.status, data: res.data });
  return res.data;
}

// One id per device, so a device ignores its own changes when the server announces them.
export const deviceId = localStorage.getItem("notes:device") ?? (() => {
  const id = crypto.randomUUID();
  localStorage.setItem("notes:device", id);
  return id;
})();
