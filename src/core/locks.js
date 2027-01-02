import { ownSet } from "../lib/settings.js";
import { reactive } from "vue";
import { askPassword, ask, askChoice } from "./ask.js";
import { lockOfCopy, notebook, ensureNotebook, saveVault, saveFolder, saveSettings, editNote, unsealAll, relocked, lockOf, encOf, formUnder, markRekey, resumeRekey, finishOff, syncNotebook, acceptOff } from "../stores/notebook.js";
import { opensFor, ownFor, ownMoved, recOf, vault, createVault, useVault, newRecovery, newKey, recoveryCode, keepGen, unlockVault, unlockPast, checkPassword, rewrap, makeOwnLock, openOwnLock, leaveLock, saltOf, bioUnlock, bioEnroll, bioCheck, relockAll, sealOff, pastShut } from "./vault.js";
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
  const pw = await askPassword({ title: "Make a Notes password", text: "It encrypts your notes (not linked files) before they reach the server, and unlocks Notes and the folders you lock. Use one you'll remember: without it or the recovery code, encrypted notes can't be read.", yes: "Make password", twice: true, min: 4 });
  if (!pw) return false;
  try {
    const made = await createVault(pw, notebook.past);
    // (CS-1) the code first: the password is made, and the notes encrypted, only once it's saved
    await showCode(made.code);
    await saveVault(made.record);
    await useVault(made, made.record.gen);
    // (R, decision 1) making the password doesn't encrypt anything by itself: once the recovery code is saved, Notes asks.
    // A folder that was set to encrypt on its own still is
    if (!noServer()) {
      const all = await ask("Encrypt all your notes now?", "Their names, words and pictures are encrypted on this device before they reach the server. Linked files aren't. Settings, under Security, lists what the server can still see. You can change this there any time.", "Encrypt them", { danger: false, no: "Not now" });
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
// Something may still be locked with a Notes password that was turned off since (written on a device that was away then):
// that one is asked for too. earlier: false when only the present key matters.
export async function needKey(why = "Your notes are encrypted. Unlock them with your Notes password.", { earlier = true } = {}) {
  if (notebook.vault && !vault.key) {
    const pw = await askPassword({ title: "Unlock your notes", text: why, alt: fingerprint(), check: async (p) => (await unlockVault(notebook.vault, p)) || "That password isn't right." });
    if (pw === null) return false;
    await unsealAll();
    // (the same password again, more often than not)
    if (pw && stillLocked()) { for (const x of await pastShut(notebook.past)) await unlockPast(x, pw); await unsealAll(); }
  }
  while (earlier && stillLocked() && (await pastShut(notebook.past)).length) if (!(await openPast())) return false;
  return true;
}
const stillLocked = () => notebook.notes.some((n) => !n.gone && n.sealed && (n.enc === 1 || n.rest));
async function openPast() {
  const pw = await askPassword({ title: "Unlock with your earlier Notes password", text: "This was encrypted before the Notes password was turned off.", yes: "Unlock",
    check: async (p) => { for (const x of await pastShut(notebook.past)) if (await unlockPast(x, p)) return true; return "That password isn't right."; } });
  if (pw === null) return false;
  await unsealAll();
  return true;
}
// The server has no Notes password any more, and nothing shows who turned it off (stores/notebook.js sayUnsure): the
// person says what it was. Closed without an answer, nothing changes.
export async function settleOff() {
  const got = await askChoice("Was the Notes password turned off?", "An earlier version of Notes on another device may have done it. If it wasn't you, someone else can reach your server.", "Continue", { danger: false, choice: "keep", choices: [
    { value: "keep", label: "Keep my notes encrypted", note: "Your Notes password goes back to the server, and your other devices ask for it again." },
    { value: "off", label: "It was me, turn it off here too", note: "Your encrypted notes go back to your server readable." },
  ] });
  if (!got || !notebook.unsure) return;
  if (got.choice === "off") return acceptOff();
  const { off: _off, ...rec } = notebook.vault;
  try { await saveVault(rec, null); await syncNotebook(); } catch (e) { toast("Your notes aren't encrypted on the server yet", { message: e?.status === 409 ? "Another device made a new Notes password just now. Unlock with that one." : "The server couldn't be reached. Try again when it can.", level: "error" }); }
}
// An earlier version that's still locked: with a password of its own (rec: its record), or with the Notes password.
export async function openShut({ id, enc, rec, cipher }) {
  if (enc === 2) { const l = lockOfCopy({ id, rec, cipher }); return l ? openLock(l, "this version") : false; }
  if (notebook.vault && !vault.key) return needKey();
  return (await pastShut(notebook.past)).length ? openPast() : false;
}
// A new password (security audit M-6): the notes get a new key with it, and a new recovery code (the old code opened the
// old key). Shown first, kept only after Done (CS-1). A server from before 0.1.25 can't keep the earlier keys: there
// the key stays, under the new password, as before.
// was: the record the current password (or the code) was just checked against. Changed on another device since, the server
// says so (409) and nothing changes: made from the one, and put over the other, the other's key would be lost.
async function newPassword(pw, was) {
  if (!noServer() && !notebook.caps.includes("key-chain")) {
    const rec = await rewrap(was, pw);
    await saveVault(rec, was.check); await keepGen(rec.gen);
    return;
  }
  const code = recoveryCode();
  const made = await newKey(was, pw, code);
  await showCode(code);
  // (marked first: if Notes stops before the notes are all marked, the next start finishes it)
  markRekey(made.record.gen);
  await saveVault(made.record, was.check);
  await useVault(made, made.record.gen);
  await resumeRekey();
}
const notChanged = (e) => toast("The password wasn't changed", { message: e?.status === 409 ? "It was just changed on another device. Try again with the new one." : "The server couldn't be reached. Try again when it can.", level: "error" });
export async function changePassword() {
  const was = notebook.vault;
  const old = await askPassword({ title: "Change the Notes password", text: "First, your current password.", yes: "Next", check: async (p) => (await unlockVault(was, p)) || "That password isn't right." });
  if (old === null) return;
  await unsealAll();
  const pw = await askPassword({ title: "A new Notes password", text: "Your notes are then encrypted again with a new key, and you get a new recovery code: the old one stops working.", yes: "Next", twice: true, min: 4 });
  if (!pw) return;
  try {
    await newPassword(pw, was);
    toast("The Notes password is changed", { message: "Your other devices ask for the new one." });
    if (vault.bio.on) await bioEnroll();
  } catch (e) { notChanged(e); }
}
// Forgot the password: the recovery code unlocks the key, then a new password is made, with a new key (M-6).
export async function useRecoveryCode() {
  await ensureNotebook();
  const was = notebook.vault;
  const code = await askPassword({ title: "Use your recovery code", text: "The code you saved when you made your Notes password: five groups of five letters and digits.", yes: "Next", placeholder: "XXXXX-XXXXX-XXXXX-XXXXX-XXXXX",
    check: async (c) => (await unlockVault(was, c, { recovery: true })) || "That code isn't right." });
  if (code === null) return;
  await unsealAll();
  // (a code that has been used may be known to someone else: a new one replaces it, M-6)
  const pw = await askPassword({ title: "A new Notes password", text: "Then a new recovery code: the one you just used stops working.", yes: "Next", twice: true, min: 4 });
  if (!pw) return;
  try {
    if (!noServer() && !notebook.caps.includes("key-chain")) {
      const next = recoveryCode();
      const rec = await newRecovery(await rewrap(was, pw), next);
      await showCode(next);
      await saveVault(rec, was.check); await keepGen(rec.gen);
    } else await newPassword(pw, was);
    toast("Your new Notes password is set", { message: "Your other devices ask for the new one." });
    if (vault.bio.on) await bioEnroll();
  } catch (e) { notChanged(e); }
}
// (CS-1) A new recovery code, while Notes is unlocked: the old one stops working.
export async function newRecoveryCode() {
  const was = notebook.vault;
  const ok = await askPassword({ title: "Make a new recovery code", text: "Your Notes password first. The recovery code you have now stops working.", yes: "Next", check: async (p) => (await checkPassword(was, p)) || "That password isn't right." });
  if (ok === null) return;
  try {
    const code = recoveryCode();
    const rec = await newRecovery(was, code);
    await showCode(code);
    await saveVault(rec, was.check);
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
// what: what it's called in the question, “Trip” (quoted) or "this note". why: what it's needed for, when that isn't plain.
export const quoted = (name) => `“${name}”`;
export async function openLock(l, what, why = "") {
  if (!l || l.value === "none") return true;
  if (l.value === "app") {
    if (vault.open.has(l.owner)) return true;
    if (!notebook.vault) return true; // (no Notes password any more: nothing to ask)
    const pw = await askPassword({ title: `Unlock ${what}`, text: why || "Use your Notes password.", alt: fingerprint(),
      check: async (p) => (await checkPassword(notebook.vault, p)) || "That password isn't right." });
    if (pw === null) return false;
    vault.open = new Set([...vault.open, l.owner]);
    return true;
  }
  if (!l.rec || ownFor(l)) return true;
  let key = null, owner = l.owner;
  // (another lock's password only counts when it opens this too)
  const pw = await askPassword({ title: `Unlock ${what}`, text: [l.owner.startsWith("rec:") ? "It's still locked with the password it had before." : why ? "" : "It has a password of its own.", why].filter(Boolean).join(" "),
    check: async (p) => { for (const rec of [l.rec, ...(l.also ?? [])]) if ((key = await openOwnLock(rec, p)) && (rec === l.rec || (await opensFor(key, l.rec, l.copy)))) { if (rec !== l.rec) owner = "rec:" + saltOf(rec); return true; } return "That password isn't right."; } });
  if (pw === null || !key) return false;
  // (a key open here under that name for an earlier password stays open, under its own)
  ownMoved(owner, recOf(key));
  vault.own = new Map([...vault.own, [owner, key]]);
  await unsealAll();
  return true;
}
// A folder's or a note's lock changes: "none", "app" (the Notes password, which must exist first) or "own" (a new
// password of its own). Changing it needs it open first.
export async function setLock(target, kind, value) {
  const name = target.name ?? target.title ?? "it";
  const cur = kind === "folder" ? lockOf({ folder: target.id, set: {} }) : lockOf(target);
  if (cur.value !== "none" && !(await openLock(cur, quoted(name), "Type its password to change its lock."))) return false;
  if (value === "app" && !notebook.vault && !(await setUpPassword())) return false;
  let rec = null, key = null;
  if (value === "own") {
    const pw = await askPassword({ title: `A password for “${name}”`, text: "Its words are encrypted with it everywhere, this device included; linked files aren't. Without it they can't be read: Notes can't get them back.", yes: "Lock with it", twice: true });
    if (!pw) return false;
    // (its earlier password's key goes with the new one: what is still locked with it opens with the new password)
    ({ lock: rec, key } = await makeOwnLock(pw, cur.value === "own" && cur.owner === target.id ? ownFor(cur) : null, noServer() || notebook.caps.includes("relock") ? 4000 : 400));
  }
  const apply = (set) => { if (value === null) delete set.lock; else set.lock = value; return set; };
  // (before anything changes: what is still under the password it had can be opened here until it has followed)
  const own = cur.value === "own" && cur.owner === target.id ? ownFor(cur) : null;
  if (own && value !== "own" && !noServer() && notebook.caps.includes("file-forms")) {
    const now = formUnder(kind, target, apply({ ...(kind === "folder" ? ownSet("folder", target) : target.set ?? {}) }), null);
    if (!now.enc || now.key) await leaveLock(target.id, own, now);
  }
  if (kind === "folder") {
    const f = notebook.folders.find((x) => x.id === target.id);
    if (!f) return false; // (deleted on another device while its password was asked)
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
  const was = notebook.vault, no = (message) => toast("Encryption wasn't turned off", { message, level: "error" });
  if (!noServer() && !notebook.caps.includes("relock")) return no("Your server needs the newest version of Notes first, or deleted notes and earlier versions would stay locked.");
  // (N-65) first everything goes back readable, then the key goes: until then the password still opens what is left
  try { await saveVault({ ...was, off: await sealOff(was) }, was.check); } catch { return no("The server couldn't be reached."); }
  await unsealAll();
  relocked((n) => n.enc === 1);
  let done = false;
  for (let k = 0; k < 20 && !done; k++) { if (!noServer()) await syncNotebook(); done = await finishOff().catch(() => false); if (notebook.away) break; }
  if (!done) toast("Encryption is being turned off", { message: "Not everything is back on the server yet. Notes goes on by itself; keep your password until then.", level: "warn" });
  relockAll();
}
