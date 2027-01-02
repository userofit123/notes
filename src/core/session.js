import { api, call, token, setToken, session, setServerBase, serverBase, noServer, refusedPlain, setup } from "./server.js";
import { plainRefusedText } from "./serverList.js";
import { clearNotebooks, notebookPrefix } from "./notebookDb.js";
import { dropCopies } from "./fileCopies.js";
import { forgetKeys, stopRemembering } from "./vault.js";
import { toast } from "../stores/notes.js";

// Signing in and out. A device remembers who used it last: when someone else signs in,
// the previous person's setup is cleared from this device first.
const LAST = "notes:user";
// Kept on this device per person; cleared when another person signs in, and on sign-out.
const PERSONAL = ["notes:theme", "notes:where", "notes:offline", "notes:held"];
const WIPE = "notes:wipe";
// What one account (core/accounts.js) keeps apart from the others: the personal keys, plus where its server is,
// this device's key for it, and who used it last.
export const ACCOUNT_KEYS = [...PERSONAL, "notes:server", "notes:token", LAST];
const wipe = () => PERSONAL.forEach((k) => localStorage.removeItem(k));

// Runs before any store reads this device's copy (this module is imported first): a sign-out or a change
// of person asked for a clean start, and anything a closing page wrote back afterwards is dropped here.
if (localStorage.getItem(WIPE)) { wipe(); localStorage.removeItem(WIPE); const mine = (name) => name.startsWith(notebookPrefix()); clearNotebooks(mine); forgetKeys(mine); dropCopies(); }
// (the other windows of Notes on this device still have the notes and their key: they start over too)
addEventListener("storage", (e) => { if (e.key === WIPE && e.newValue) { stopRemembering(); location.reload(); } });

function startOver() {
  wipe();
  localStorage.setItem(WIPE, "1");
  location.reload();
}

// The desktop app's local account (core/accounts.js) whose key stopped working: the app signs its person in again.
// (Not imported from accounts.js: that module needs this one loaded first.)
let healed = false;
async function healLocal() {
  const h = window.notesApp;
  if (healed || !h?.desktop || !h.local || !h.localSignIn || serverBase() !== h.local.url) return false;
  healed = true;
  const fresh = await h.localSignIn().catch(() => null);
  if (!fresh?.token) return false;
  setToken(fresh.token);
  return true;
}

let retry;
export async function checkSession() {
  clearTimeout(retry);
  if (noServer()) return (session.status = "away");
  // A saved address that is plain http outside the home network, in the Android app: said once, in plain words, and
  // not asked again (nothing would change). The notes this device keeps stay open.
  if (refusedPlain()) {
    toast("This server's address needs https", { message: plainRefusedText(serverBase()), level: "warn", life: 60_000, key: "plain-http" });
    return (session.status = "away");
  }
  try {
    const res = await fetch(api("auth/status"), { headers: token() ? { authorization: "Bearer " + token() } : {}, signal: AbortSignal.timeout?.(10_000) } /* (a server that never answers counts as away: never a blank window) */);
    if (!res.ok) { await sayWhy(res); throw new Error(); }
    const s = await res.json();
    session.mode = s.mode;
    session.via = s.via ?? (s.mode === "off" ? "off" : "password");
    if (s.user) {
      // Signed in by a login service (or with sign-in off): no sign-in screen ran, so the check for
      // "someone else used this device" happens here.
      const last = localStorage.getItem(LAST);
      if (last && last !== s.user.id) { localStorage.setItem(LAST, s.user.id); return startOver(); }
      localStorage.setItem(LAST, s.user.id);
      Object.assign(session, { status: "in", user: s.user });
    } else if (!s.setup && (await healLocal())) return checkSession();
    else { session.status = s.setup ? "setup" : "out"; setup.needed = !!s.code; }
  } catch {
    // No server answers (offline, or the preview): work with what this device already has,
    // and keep asking, so everything comes back by itself when the server does.
    session.status = "away";
    retry = setTimeout(checkSession, 15_000);
  }
  return session.status;
}
addEventListener("online", () => { if (session.status === "away") checkSession(); });

// A server with sign-in off answers only to the names it knows (ALLOWED_HOSTS, security audit H-1). One reached by
// another name says so: said here in plain words, with what to change on the server, instead of "waiting". So does one
// that can't read its account file (server/auth.js readUsers): nobody can sign in there until that's put right.
export const refusedText = (host) => `On the server, add ${host ? `“${host}”` : "this name"} to ALLOWED_HOSTS and restart it (docker-compose.yml has the line). Your notes are safe and unchanged.`;
const brokenText = "This server can't read its account file";
async function sayWhy(res) {
  const b = await res.clone().json().catch(() => null);
  if (b?.error === "account-file") toast(brokenText, { message: "The server's log says how to fix it. Your notes are safe. Changes you make here are sent once it works again.", level: "warn", life: 60_000, key: "account-file" });
  if (b?.error !== "unknown-host") return;
  toast("This server doesn't answer to this address yet", { message: refusedText(b.host), level: "warn", life: 60_000, key: "unknown-host" });
}

// first: making the very first account. Throws with a plain reason.
/** @param {any} name @param {any} password @param {{ first?: boolean, server?: string }} [o] */
export async function signIn(name, password, { first = false, server } = {}) {
  if (server !== undefined) setServerBase(server);
  try {
    // A server with no account yet: this name and password make it, instead of a sign-in that can't work.
    if (!first && server !== undefined) { const s = await call("auth/status").catch(() => null); first = !!s?.setup; setup.needed = !!s?.code; }
    const r = await call(first ? "auth/setup" : "auth/login", { method: "POST", body: { name, password, ...(first && setup.needed ? { code: setup.code } : {}) } });
    setToken(r.token);
    const last = localStorage.getItem(LAST);
    localStorage.setItem(LAST, r.user.id);
    if (last && last !== r.user.id) return startOver();
    Object.assign(session, { status: "in", user: r.user });
  } catch (e) {
    if (e.status === 403 && e.data?.error === "setup-code") {
      const asked = setup.needed; setup.needed = true;
      throw Object.assign(new Error(asked ? "That setup code isn't right. It's in the server's log, printed when it started." : "This server asks for its setup code. It's in the server's log, printed when it started."), { code: true });
    }
    if (e.plain) throw new Error(e.message, { cause: e });
    if (e.data?.error === "account-file") throw new Error(`${brokenText}. The server's log says how to fix it.`, { cause: e });
    throw new Error(e.status === 401 ? "That name and password don't match."
      : e.status === 429 ? "Too many tries. Wait a minute, then try again."
      : e.status === 400 ? "Use a name, and a password of at least 8 characters."
      : e.status === 409 ? "This server already has an account. Sign in instead."
      : "Couldn't reach the server. Check the address and try again.", { cause: e });
  }
}

// (from Settings by way of core/locks.js leave, which sends and locks what is here first)
export async function signOut(everywhere = false) {
  await call("auth/logout", { method: "POST", body: { everywhere } }).catch(() => {});
  setToken(null);
  localStorage.removeItem(LAST);
  startOver();
}
