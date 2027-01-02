// The server says encryption was turned off: nothing goes readable until the person says it's right (core/locks.js settleOff).
import { ownFor, vault } from "../../core/vault.js";
import { toast, dismissToast } from "../notes.js";
import { notebook, setPast, mark, UNSENT } from "./state.js";
import { keepSettings, saveVault } from "./settings.js";
import { askedOff, allow, checkOff, relocked, stays, openLeftOvers, encOf } from "./locked.js";
import { keep } from "./keep.js";
import { keepFolder, saveFolder } from "./folders.js";
import { later, syncNotebook } from "./sync.js";

// The server says encryption was turned off, and not by this device: nothing that was encrypted goes there readable until the
// person says it's right (core/locks.js settleOff).
let offSaid = null, changedSaid = null, vaultThere = null; // (the pop-up that asks, and the one about a changed password: not both. The record on the server now: its check)
export const setChangedSaid = (v) => (changedSaid = v);
export const setVaultThere = (v) => (vaultThere = v);
export function askOff() {
  if (!askedOff()) { if (offSaid) dismissToast(offSaid); offSaid = null; return; }
  if (offSaid) return;
  if (changedSaid) { dismissToast(changedSaid); changedSaid = null; }
  offSaid = toast(OFF_ASKED, { message: notebook.unsure ? "Until you answer, what you write in encrypted notes stays on this device." : "Until you answer, this device goes on encrypting your notes.", level: "warn", life: 864e5, key: "password-off",
    action: { label: "Answer", run: async () => { offSaid = null; await (await import("../../core/locks.js")).settleOff(); if (askedOff()) askOff(); else later(50); } } });
}
export const OFF_ASKED = "Encryption was turned off on another device. Is that right?";
// Yes: what it was turned off for goes readable from now on (the settings themselves come with the next look at the server)
export let opening = false; // (and then what was written here while it was asked goes back readable too: pull)
export const setOpening = (v) => (opening = v);
export async function acceptOff() {
  if (notebook.unsure) {
    const was = notebook.vault;
    allow("v:" + was.salt);
    notebook.unsure = false;
    if (vaultThere) { await checkOff(); relocked((n) => n.enc === 1); }
    else { setPast([was, ...notebook.past.filter((x) => x.check !== was.check)]); notebook.vault = null; }
  }
  for (const x of notebook.lowered) allow(x.id ? "f:" + x.id : "all");
  for (const n of stays()) { allow("n:" + n.id); delete n.stay; keep(n); }
  notebook.lowered = [];
  opening = true;
  keepSettings();
  openLeftOvers();
  later(50);
}
// No: it's as this device has it, and the server is told so
export async function keepOn() {
  if (notebook.unsure) { const { off: _off, ...rec } = notebook.vault; await saveVault(rec, vaultThere); }
  for (const x of notebook.lowered) {
    const f = x.id && notebook.folders.find((y) => y.id === x.id);
    if (f) { f.dirty = true; keepFolder(f); } else if (!x.id) notebook.settingsDirty = true;
  }
  // (a note that was moved goes back to its folder, or to a new one like it when that's gone)
  const made = new Map();
  for (const n of stays()) {
    const { lock, of, name } = n.stay;
    // (the lock was the note's own, or the server set another: the note has it itself again)
    if (lock && (lock.owner === n.id || Object.hasOwn(n.set ?? {}, "lock"))) {
      Object.assign(n, { set: { ...n.set, lock: lock.value }, lock: lock.value === "own" ? lock.rec : null, dirty: true });
      delete n.stay;
      keep(n);
      continue;
    }
    if (!made.has(of)) {
      const there = of && notebook.folders.some((f) => f.id === of && !f.gone) && encOf({ folder: of, set: {} });
      const to = there ? of : saveFolder(name || "Encrypted", undefined, { set: lock ? { lock: lock.value } : { encrypt: true }, lock: lock?.rec ?? null });
      if (!there && lock?.rec && ownFor(lock)) vault.own = new Map([...vault.own, [to, ownFor(lock)]]);
      made.set(of, to);
    }
    Object.assign(n, { folder: made.get(of), dirty: true });
    delete n.stay;
    keep(n);
  }
  notebook.lowered = [];
  keepSettings();
  mark(UNSENT, "1");
  await syncNotebook();
}
