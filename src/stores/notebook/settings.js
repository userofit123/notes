// The notes' settings and the Notes password's record: kept on this device (localStorage), then sent.
import { setDevice } from "../../core/deviceSets.js";
import { call, noServer } from "../../core/server.js";
import { nameNow } from "../../core/notebookDb.js";
import { DEVICE_KEYS, cleanAccount } from "../../lib/settings.js";
import { vault } from "../../core/vault.js";
import { notebook, mark, setPast, page } from "./state.js";
import { checkOff, allow } from "./locked.js";
import { db, keep, keptAs, thinHere } from "./keep.js";
import { later } from "./sync.js";

export const SETTINGS = () => "notes:notebook-settings:" + db.name;
// Notes set to open locked is locked from the first moment, before its database is read, so the lock screen is there for
// what's typed. ensureNotebook says it for good.
const settingsKept = () => { try { return JSON.parse(localStorage.getItem("notes:notebook-settings:" + nameNow())); } catch { return null; } };
vault.appLocked = (({ settings, vault: rec } = {}) => settings?.lock === "app" && !!rec)(settingsKept() ?? {});
// Is a Notes password being asked for, or may it be in a moment? Encrypted notes whose key isn't here count too.
export function mayAsk() {
  if (vault.appLocked) return true;
  if (notebook.loaded) return !!notebook.vault && !vault.key;
  const k = settingsKept();
  return !!k?.vault && k.settings?.lock === "app";
}
// Not known yet: there is a Notes password, Notes itself isn't locked with it, and whether its key is on this device is
// known once the notes are read. What's typed until then stays on the page only (useNewNote.js holdEarly).
export const maySoon = () => !notebook.loaded && !mayAsk() && !!settingsKept()?.vault;
export let lastKept = null; // the settings as this window read or kept them last
export const setLastKept = (v) => (lastKept = v);
export function keepSettings() {
  // (without a server, another window may have made, changed or taken off the Notes password since: that one stays)
  const there = noServer() ? localStorage.getItem(SETTINGS()) : null;
  if (there && lastKept && there !== lastKept && JSON.stringify(notebook.vault) === JSON.stringify(JSON.parse(lastKept).vault)) notebook.vault = JSON.parse(there).vault ?? null;
  const now = JSON.stringify({ settings: notebook.settings, dirty: notebook.settingsDirty, vault: notebook.vault, past: notebook.past, caps: notebook.caps });
  if (mark(SETTINGS(), now)) lastKept = now;
}
// a note's own setting on this device (Keep offline): kept here, never sent (core/deviceSets.js)
export function setNoteHere(n, key, v) { setDevice("note", n.id, key, v); keep(n); }
// (the settings and the Notes password's record are in localStorage)
addEventListener("storage", (e) => {
  if (!db || !noServer() || e.key !== SETTINGS() || !e.newValue) return;
  const k = JSON.parse(e.newValue);
  lastKept = e.newValue;
  Object.assign(notebook, { settings: cleanAccount(k.settings), vault: k.vault ?? null });
  setPast(k.past ?? []);
  checkOff();
});
// A folder's or the account's "Keep offline" changed: each note is kept here, or let go of, again.
// (only the notes whose kept form changes: a folder renamed on another device rewrote every note here, P-M5)
export function rekeep() { for (const n of notebook.notes) if (!n.gone && keptAs.get(n.id) !== (thinHere(n) ? "thin" : "full")) keep(n); }
export function saveSettings(patch) {
  for (const k of DEVICE_KEYS) if (k in patch) { setDevice("account", null, k, patch[k]); delete patch[k]; if (k === "offline") rekeep(); }
  if (!Object.keys(patch).length) return;
  notebook.settings = cleanAccount({ ...notebook.settings, ...patch });
  if ("encrypt" in patch) allow("all", !patch.encrypt);
  notebook.settingsDirty = !noServer();
  keepSettings();
  if ("offline" in patch) rekeep();
  later(100);
}
// The Notes password's record (core/vault.js): kept here, and on the server (where every device finds it). old: the
// record's check before, which the server wants, so only a device that knew the old password can change it.
export let vaultSaves = 0; // (a notebook asked for while this was saved says nothing about the record: pull)
export async function saveVault(record, old = null) {
  vaultSaves++;
  if (record) allow("v:" + record.salt, typeof record.off === "string"); // (turned off on this device)
  try { if (!noServer()) await call("notebook/vault", { method: "PUT", body: { vault: record, old, from: page } }); }
  finally { vaultSaves++; }
  const was = notebook.vault;
  if (!record && was && !noServer()) setPast([was, ...notebook.past.filter((x) => x.check !== was.check)]);
  Object.assign(notebook, { vault: record, unsure: false });
  await checkOff();
  keepSettings();
}
