import { ownSet } from "../lib/settings.js";
import { reactive } from "vue";
import { askPassword, ask } from "./ask.js";
import { notebook, ensureNotebook, saveVault, saveFolder, saveSettings, editNote, unsealAll, relocked, lockOf, encOf, markRekey, resumeRekey } from "../stores/notebook.js";
import { vault, createVault, useVault, newRecovery, newKey, recoveryCode, keepGen, unlockVault, checkPassword, rewrap, makeOwnLock, openOwnLock, bioUnlock, bioEnroll, bioCheck, relockAll } from "./vault.js";
import { noServer } from "./server.js";
import { toast } from "../stores/notes.js";
import { descendants } from "../lib/folders.js";

// What a person does with the Notes password and the locks (core/vault.js keeps the keys): make the password, unlock,
// lock a folder or a note, and the recovery code shown once.
export const shown = reactive({ code: "", done: null }); // the recovery code, shown once after the password is made (RecoveryCode.vue)
// The recovery code on screen until the person says it's saved (RecoveryCode.vue's Done): nothing it belongs to is kept
// before that (CS-1).
const showCode = (code) => new Promise((ok) => Object.assign(shown, { code, done: ok }));
export function codeSaved() { const done = shown.done; Object.assign(shown, { code: "", done: null }); done?.(); }
const fingerprint = () => (vault.bio.on ? { label: "Use fingerprint", run: () => bioUnlock(notebook.vault) } : null);

// Make the Notes password: the notes' key is made with it; then Notes asks whether to encrypt them all (R), and folders
// set to encrypt go to the server locked from now on.
export async function setUpPassword() {
  const pw = await askPassword({ title: "Make a Notes password", text: "It encrypts your notes before they reach the server, and unlocks Notes and the folders you lock. Use one you'll remember: without it or the recovery code, encrypted notes can't be read.", yes: "Make password", twice: true, min: 4 });
  if (!pw) return false;
  try {
    const made = await createVault(pw);
    // (CS-1) the code first: the password is made, and the notes encrypted, only once it's saved
    await showCode(made.code);
    await saveVault(made.record);
    await useVault(made);
    // (R, decision 1) making the password doesn't encrypt anything by itself: once the recovery code is saved, Notes asks.
    // A folder that was set to encrypt on its own still is
    if (!noServer()) {
      const all = await ask("Encrypt all your notes now?", "They're encrypted on this device before they reach the server, so the server only keeps scrambled copies. You can change this any time in Settings, under Security.", "Encrypt them", { danger: false, no: "Not now" });
      saveSettings({ encrypt: all });
    }
    relocked((n) => encOf(n) === 1);
    return true;
  } catch (e) {
    toast("The Notes password wasn't made", { message: e?.status === 409 ? "Another device made one just now. Unlock with that one." : "The server couldn't be reached. Try again when it can.", level: "error" });
    return false;
  }
}
// The notes' key on this device, asked for when it's needed (a new device, or after "Remember on this device" is off).
export async function needKey(why = "Your notes are encrypted. Unlock them with your Notes password.") {
  if (vault.key || !notebook.vault) return true;
  const pw = await askPassword({ title: "Unlock your notes", text: why, alt: fingerprint(), check: async (p) => (await unlockVault(notebook.vault, p)) || "That password isn't right." });
  if (pw === null) return false;
  await unsealAll();
  return true;
}
// A new password (security audit M-6): the notes get a new key with it, and a new recovery code (the old code opened the
// old key). Shown first, kept only after Done (CS-1). A server from before 0.1.25 can't keep the earlier keys: there
// the key stays, under the new password, as before.
async function newPassword(pw) {
  if (!noServer() && !notebook.caps.includes("key-chain")) {
    const rec = await rewrap(notebook.vault, pw);
    await saveVault(rec, notebook.vault.check); await keepGen(rec.gen);
    return;
  }
  const code = recoveryCode();
  const made = await newKey(notebook.vault, pw, code);
  await showCode(code);
  // (marked first: if Notes stops before the notes are all marked, the next start finishes it)
  markRekey(made.record.gen);
  await saveVault(made.record, notebook.vault.check);
  await useVault(made, made.record.gen);
  await resumeRekey();
}
export async function changePassword() {
  const old = await askPassword({ title: "Change the Notes password", text: "First, your current password.", yes: "Next", check: async (p) => (await unlockVault(notebook.vault, p)) || "That password isn't right." });
  if (old === null) return;
  await unsealAll();
  const pw = await askPassword({ title: "A new Notes password", text: "Your notes are then encrypted again with a new key, and you get a new recovery code: the old one stops working.", yes: "Next", twice: true, min: 4 });
  if (!pw) return;
  try {
    await newPassword(pw);
    toast("The Notes password is changed", { message: "Your other devices ask for the new one." });
    if (vault.bio.on) await bioEnroll();
  } catch { toast("The password wasn't changed", { message: "The server couldn't be reached. Try again when it can.", level: "error" }); }
}
// Forgot the password: the recovery code unlocks the key, then a new password is made, with a new key (M-6).
export async function useRecoveryCode() {
  await ensureNotebook();
  const code = await askPassword({ title: "Use your recovery code", text: "The code you saved when you made your Notes password: five groups of five letters and digits.", yes: "Next", placeholder: "XXXXX-XXXXX-XXXXX-XXXXX-XXXXX",
    check: async (c) => (await unlockVault(notebook.vault, c, { recovery: true })) || "That code isn't right." });
  if (code === null) return;
  await unsealAll();
  // (a code that has been used may be known to someone else: a new one replaces it, M-6)
  const pw = await askPassword({ title: "A new Notes password", text: "Then a new recovery code: the one you just used stops working.", yes: "Next", twice: true, min: 4 });
  if (!pw) return;
  try {
    if (!noServer() && !notebook.caps.includes("key-chain")) {
      const next = recoveryCode();
      const rec = await newRecovery(await rewrap(notebook.vault, pw), next);
      await showCode(next);
      await saveVault(rec, notebook.vault.check); await keepGen(rec.gen);
    } else await newPassword(pw);
    toast("Your new Notes password is set", { message: "Your other devices ask for the new one." });
    if (vault.bio.on) await bioEnroll();
  } catch { toast("The password wasn't changed", { message: "The server couldn't be reached. Try again when it can.", level: "error" }); }
}
// (CS-1) A new recovery code, while Notes is unlocked: the old one stops working.
export async function newRecoveryCode() {
  const ok = await askPassword({ title: "Make a new recovery code", text: "Your Notes password first. The recovery code you have now stops working.", yes: "Next", check: async (p) => (await checkPassword(notebook.vault, p)) || "That password isn't right." });
  if (ok === null) return;
  try {
    const code = recoveryCode();
    const rec = await newRecovery(notebook.vault, code);
    await showCode(code);
    await saveVault(rec, notebook.vault.check);
    toast("Your new recovery code is set", { message: "The old one doesn't work any more." });
  } catch { toast("The recovery code wasn't changed", { message: "The server couldn't be reached. Your old code still works.", level: "error" }); }
}
export async function turnOnFingerprint() {
  await bioCheck();
  if (!vault.bio.can) return toast("This phone has no fingerprint set up", { message: "Add one in the phone's settings, then try again.", level: "warn" });
  const pw = await askPassword({ title: "Unlock with your fingerprint", text: "Your Notes password once, to set it up on this phone.", yes: "Set up", check: async (p) => (await checkPassword(notebook.vault, p)) || "That password isn't right." });
  if (pw === null) return;
  if (await bioEnroll()) toast("Your fingerprint unlocks Notes on this phone"); else toast("The fingerprint wasn't set up", { level: "error" });
}

// ---- Notes, a folder or a note, locked ----
// Unlocks Notes itself (the lock screen).
export async function unlockApp(pw) {
  await ensureNotebook(); // (the lock screen shows before the notes are read)
  const ok = pw === "bio" ? await bioUnlock(notebook.vault) : await unlockVault(notebook.vault, pw);
  if (ok) { vault.appLocked = false; await unsealAll(); }
  return ok;
}
// Opens a folder or a note that's locked (lockOf(n) or a folder's own lock): true when it's open now.
export async function openLock(l, name) {
  if (!l || l.value === "none") return true;
  if (l.value === "app") {
    if (vault.open.has(l.owner)) return true;
    if (!notebook.vault) return true; // (no Notes password any more: nothing to ask)
    const pw = await askPassword({ title: `Unlock “${name}”`, text: "Use your Notes password.", alt: fingerprint(),
      check: async (p) => (await checkPassword(notebook.vault, p)) || "That password isn't right." });
    if (pw === null) return false;
    vault.open = new Set([...vault.open, l.owner]);
    return true;
  }
  if (vault.own.has(l.owner)) return true;
  if (!l.rec) return true;
  let key = null;
  const pw = await askPassword({ title: `Unlock “${name}”`, text: "It has a password of its own.", check: async (p) => { key = await openOwnLock(l.rec, p); return key ? true : "That password isn't right."; } });
  if (pw === null || !key) return false;
  vault.own = new Map([...vault.own, [l.owner, key]]);
  await unsealAll();
  return true;
}
// A folder's or a note's lock changes: "none", "app" (the Notes password, which must exist first) or "own" (a new
// password of its own). Changing it needs it open first.
export async function setLock(target, kind, value) {
  const name = target.name ?? target.title ?? "it";
  const cur = kind === "folder" ? lockOf({ folder: target.id, set: {} }) : lockOf(target);
  if (cur.value !== "none" && !(await openLock(cur, name))) return false;
  if (value === "app" && !notebook.vault && !(await setUpPassword())) return false;
  let rec = null, key = null;
  if (value === "own") {
    const pw = await askPassword({ title: `A password for “${name}”`, text: "Its words are encrypted with it everywhere, this device included. Without it they can't be read: Notes can't get them back.", yes: "Lock with it", twice: true });
    if (!pw) return false;
    ({ lock: rec, key } = await makeOwnLock(pw));
  }
  const apply = (set) => { if (value === null) delete set.lock; else set.lock = value; return set; };
  if (kind === "folder") {
    const f = notebook.folders.find((x) => x.id === target.id);
    if (value === "own") vault.own = new Map([...vault.own, [f.id, key]]);
    if (value === "app") vault.open = new Set([...vault.open, f.id]);
    saveFolder(null, f.id, { set: apply({ ...ownSet("folder", f) }), lock: value === "own" ? rec : null });
    const below = descendants(notebook.folders, f.id);
    relocked((n) => n.folder === f.id || below.has(n.folder));
  } else {
    if (value === "own") vault.own = new Map([...vault.own, [target.id, key]]);
    if (value === "app") vault.open = new Set([...vault.open, target.id]);
    editNote(target.id, { set: apply({ ...(target.set ?? {}) }), lock: value === "own" ? rec : null }, { touch: false });
    relocked((n) => n.id === target.id);
  }
  return true;
}
export async function turnOffPassword() {
  if (!(await ask("Turn off encryption and the Notes password?", "Your notes go back to the server as they are, and locks that use the Notes password come off. Folders and notes with a password of their own stay locked.", "Turn off"))) return;
  if (!(await needKey("Unlock first, so your notes can be sent back as they are."))) return;
  const was = notebook.vault;
  try { await saveVault(null, was.check); } catch { return toast("Encryption wasn't turned off", { message: "The server couldn't be reached.", level: "error" }); }
  relocked((n) => n.enc === 1);
  relockAll();
}
