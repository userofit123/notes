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


export async function call(p, opts = {}) {
  if (noServer()) throw Object.assign(new Error("no server"), { status: 0 });
  if (refusedPlain()) throw plainError();
  // (the device's own id: Settings > Devices, and this device's own reminder settings)
  const headers = { ...(opts.body !== undefined && !(opts.body instanceof Blob) ? { "content-type": "application/json" } : {}), ...(token() ? { authorization: "Bearer " + token() } : {}), "x-notes-device": deviceId };
  const res = await fetch(api(p), {
    ...opts,
    headers,
    body: opts.body === undefined ? undefined : opts.body instanceof Blob ? opts.body : JSON.stringify(opts.body),
  });
  if (res.status === 401 && !p.startsWith("auth/")) { session.status = "out"; session.user = null; }
  if (!res.ok) {
    const err = new Error(`server said ${res.status}`);
    err.status = res.status;
    err.data = await res.json().catch(() => ({}));
    throw err;
  }
  return res.json();
}

// One id per device, so a device ignores its own changes when the server announces them.
export const deviceId = localStorage.getItem("notes:device") ?? (() => {
  const id = crypto.randomUUID();
  localStorage.setItem("notes:device", id);
  return id;
})();
