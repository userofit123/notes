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
// (what was handed over last may still be on its way out of this device when the telling stops: some time for that, at
// 10 KB a second)
const roomFor = (size) => QUIET + Math.min((size || 0) / 10, 60_000);
// A text longer than this goes as a file does: fetch doesn't tell how far it has got, and a slow connection that still
// moves isn't given up
const LONG = 20_000;
// Something else answered in the server's place, and said all is well: a Wi-Fi sign-in page, a login service in front of
// Notes. Nothing was saved then: what was sent waits here and is sent again, and Settings > About says why (syncNotebook).
const notNotes = () => new Error("Something other than your Notes server answered, such as a Wi-Fi sign-in page.");
// What Notes' own answers always have, older servers' too; every other change to the notebook is answered with ok: true
const GIVES = { notebook: (d) => Array.isArray(d.folders) && Array.isArray(d.notes), "notebook/read": (d) => Array.isArray(d.notes), "notebook/trash": (d) => Array.isArray(d.notes),
  "notebook/versions": (d) => Array.isArray(d.versions), "notebook/version": (d) => typeof d.body === "string", "notebook/trash/note": (d) => typeof d.body === "string",
  "notebook/note": (d) => Number.isInteger(d.rev), "files/write": (d) => Number.isFinite(d.mtime), wallpaper: (d) => typeof d.photo === "string" };
function fromNotes(p, method, d) {
  const path = p.split("?")[0], gives = GIVES[path];
  return gives ? !!d && gives(d) : (method ?? "GET") === "GET" || !path.startsWith("notebook/") || d?.ok === true;
}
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
    const quiet = roomFor(blob.size), wait = patience(quiet, () => { x.abort(); no(gaveUp()); });
    x.open(method, api(p));
    for (const [k, v] of Object.entries({ ...(token() ? { authorization: "Bearer " + token() } : {}), ...headers })) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => { wait.more(quiet); if (e.lengthComputable) onprogress?.(e.loaded / e.total); };
    x.onprogress = () => wait.more();
    x.onload = () => { const fine = x.status >= 200 && x.status < 300; let data = {}; try { data = JSON.parse(x.responseText); } catch { if (fine) return end(no, notNotes()); /* (an error may come without words) */ } end(ok, { ok: fine, status: x.status, data }); };
    x.onerror = () => end(no, new TypeError("Failed to fetch"));
    x.send(blob);
  });
}

export async function call(p, opts = {}) {
  if (noServer()) throw Object.assign(new Error("no server"), { status: 0 });
  if (refusedPlain()) throw plainError();
  // (the device's own id: Settings > Devices, and this device's own reminder settings)
  const headers = { ...(opts.body !== undefined && !(opts.body instanceof Blob) ? { "content-type": "application/json" } : {}), ...(token() ? { authorization: "Bearer " + token() } : {}), "x-notes-device": deviceId };
  const body = opts.body === undefined || opts.body instanceof Blob ? opts.body : JSON.stringify(opts.body);
  let res;
  if (body instanceof Blob || body?.length > LONG) res = await sendFile(p, body instanceof Blob ? body : new Blob([body], { type: "application/json" }), { method: opts.method, headers });
  else {
    const stop = new AbortController(), wait = patience(roomFor(body?.length), () => stop.abort(gaveUp()));
    try {
      const r = await fetch(api(p), { ...opts, headers, body, signal: stop.signal });
      wait.more();
      const data = dataOf(r, wait);
      res = { ok: r.ok, status: r.status, data: await data.catch((e) => { if (!r.ok) return {}; throw e instanceof SyntaxError ? notNotes() : e; }) };
    } finally { wait.done(); }
  }
  if (res.status === 401 && !p.startsWith("auth/")) { session.status = "out"; session.user = null; }
  if (!res.ok) throw Object.assign(new Error(`server said ${res.status}`), { status: res.status, data: res.data });
  if (!fromNotes(p, opts.method, res.data)) throw notNotes();
  return res.data;
}

// One id per device, so a device ignores its own changes when the server announces them.
export const deviceId = localStorage.getItem("notes:device") ?? (() => {
  const id = crypto.randomUUID();
  localStorage.setItem("notes:device", id);
  return id;
})();
