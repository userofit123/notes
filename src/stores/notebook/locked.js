// Locks and encryption: which lock and key a note or folder is under, whether it may go out readable, and opening and
// shutting the ones that are locked.
import { computed, toRaw } from "vue";
import { noServer } from "../../core/server.js";
import { pictureIds } from "../../lib/notebook.js";
import { bookIds } from "../../lib/books.js";
import { effective, chainOf } from "../../lib/settings.js";
import { ownFor, vault, openWith, remembers, openNotesText, ownKeys, saltOf, recOf, isOff, openLeft, leftLocks, leaveLock, dropLeft } from "../../core/vault.js";
import { notebook, mark, noteById, copyOf } from "./state.js";
import { db, fromDb, keep, readLast, changed, dropLast } from "./keep.js";
import { unwritten } from "./edit.js";
import { keepFolder } from "./folders.js";
import { relockHere } from "./versions.js";
import { resumeRekey, setTrashSealed } from "./relock.js";
import { setToMend } from "./pictures.js";
import { sendWaitingBooks } from "./books.js";
import { later } from "./sync.js";
import { unanswered } from "./push.js";
import { settleWaits } from "./waits.js";

export const checkOff = async () => { notebook.off = isAllowed("v:" + notebook.vault?.salt) && (await isOff(notebook.vault)); };
// ---- locked notes ----
// A note's lock: the nearest of its own, its subfolder's and its folder's ("none" when none sets one; the account's own
// lock is Notes itself, core/vault.js). { value: "none" | "app" | "own", owner (whose password, for "own"), rec }
export function lockOf(n, folders = notebook.folders) {
  if (n?.stay?.lock) return { ...n.stay.lock };
  if (n?.set && Object.hasOwn(n.set, "lock")) return { value: n.set.lock, owner: n.id, rec: n.lock ?? null };
  if (folders === notebook.folders) { const l = folderLocks.value.get(n?.folder ?? null); return l ? { ...l } : { value: "none" }; }
  for (const f of chainOf(n?.folder ?? null, folders)) if (f.set && Object.hasOwn(f.set, "lock")) return { value: f.set.lock, owner: f.id, rec: f.lock ?? null, folder: f };
  return { value: "none" };
}
// (layout audit L-18) Each folder's lock (the nearest set on it or above it, as lockOf finds it), worked out once for all
// the folders and kept until one of them changes. Looked up from scratch, the folders were walked again for every
// folder and every note, so with hundreds of folders the sidebar drawn again held up a sheet's first frames.
const folderLocks = computed(() => {
  const m = new Map();
  for (const f of notebook.folders) if (f && !f.gone) m.set(f.id, f);
  const out = new Map();
  for (const f of m.values()) {
    let got = null;
    const seen = new Set();
    // ("lock" in: so Vue knows to work it out again when a lock is set or taken off)
    for (let x = f; x && !seen.has(x.id); x = x.parent ? m.get(x.parent) : null) {
      seen.add(x.id);
      if (x.set && "lock" in x.set && Object.hasOwn(x.set, "lock")) { got = { value: x.set.lock, owner: x.id, rec: x.lock ?? null, folder: x }; break; }
    }
    if (got) out.set(f.id, got);
  }
  return out;
});
// A note whose words are locked with a password of its own (its folder's or its own): never written readable anywhere
// on this device, localStorage included (security audit M-2)
export const ownLocked = (n, folders = notebook.folders) => n?.enc === 2 || (lockOf(n, folders).value === "own" && !!lockOf(n, folders).rec);
// How the server gets a note: 0 as it is, 1 locked with the notes' key (encryption), 2 locked with a password of its own.
// A folder or note locked with the Notes password goes to the server encrypted too, whatever its Encrypt setting: a
// lock is protection, not only a screen over it (security audit M-4).
export function encOf(n, folders = notebook.folders) {
  const l = lockOf(n, folders);
  if (l.value === "own" && l.rec) return 2;
  if (!notebook.vault || notebook.off) return 0; // (off: the Notes password is being turned off, finishOff)
  return l.value === "app" || n.stay || effective("encrypt", { folder: n.folder, folders, account: notebook.settings }).value ? 1 : 0;
}
// ---- encryption turned off somewhere else (N-15) ----
// (R) The server is never believed when it says something isn't encrypted any more: it's what encryption keeps the notes
// from. What the person changed on this device holds (allow); anything else is asked about first (askOff), and until then
// what was encrypted goes on being so here: the account's setting and a folder's are kept as they were, and a note the
// server moved out of an encrypted place keeps the lock it had there (stay: { lock, of: the folder, name }).
// k: "v:" and a vault record's salt, "all", "f:" a folder, "n:" a note. All windows of this device know it.
const ALLOWED = () => "notes:readable-ok:" + db?.name;
const allowed = () => { try { return JSON.parse(localStorage.getItem(ALLOWED()) ?? "[]"); } catch { return []; } };
export const isAllowed = (k) => allowed().includes(k);
export function allow(k, on = true) { if (db && isAllowed(k) !== on) mark(ALLOWED(), JSON.stringify([...allowed().filter((x) => x !== k), ...(on ? [k] : [])].slice(-500))); }
// (a Notes password that never encrypted anything here has nothing to ask about)
export const inUse = () => !!vault.key || notebook.notes.some((n) => n.enc === 1);
// The folders from this one down whose notes are encrypted or locked before they go
export function covered(id, folders = notebook.folders) {
  const all = new Set([id]);
  for (const x of all) for (const f of folders) if (f.parent === x && !f.gone) all.add(f.id);
  return [...all].filter((x) => encOf({ folder: x, set: {} }, folders));
}
// A change that came from the server (fn) never takes a note's protection with it
export function staying(n, fn) {
  const was = n.gone || n.link ? 0 : encOf(n), l = was ? lockOf(n) : null, f = n.stay ? n.stay.of : n.folder;
  delete n.stay;
  fn();
  if (!was || encOf(n) || isAllowed("n:" + n.id) || (was === 1 && !inUse())) return;
  n.stay = { lock: l.value === "none" ? null : { value: l.value, owner: l.owner, rec: l.rec ?? null }, of: f, name: notebook.folders.find((x) => x.id === f)?.name ?? "" };
}
export const stays = () => notebook.notes.filter((n) => n.stay && !n.gone);
export const askedOff = () => notebook.unsure || notebook.lowered.length > 0 || stays().length > 0;
// What the question is about: { password, all, folders (their names), notes (how many) }
export const offNow = () => ({ password: notebook.unsure, all: notebook.lowered.some((x) => !x.id), folders: notebook.lowered.filter((x) => x.id).map((x) => x.name), notes: stays().length });
// (a key that was made for another password than the lock has now is not its key: what it locked couldn't be opened)
export const keyOf = (n, enc = encOf(n)) => (enc === 2 ? ownFor(lockOf(n)) : enc === 1 ? vault.key : null);
// How a note is kept on the server now: { enc, key (null: not here), rec (the record of the password of its own), tag (the
// same lock: the same tag) }. rec goes with everything locked with that password, so it can be opened with it wherever it
// is, whatever became of the folder (N-61).
export const tagOf = (enc, rec) => (enc === 2 ? "2:" + saltOf(rec) : String(enc ?? 0));
export function formOf(n) {
  // (one deleted while it was locked with a password of its own stays as it is, wherever its folder went)
  const asIs = n.sealed || (n.gone && n.enc === 2 && held(n));
  const enc = n.link ? 0 : asIs ? n.enc ?? 0 : encOf(n), rec = enc !== 2 ? null : asIs ? n.rec ?? lockOf(n).rec ?? null : lockOf(n).rec;
  return { enc, key: asIs ? null : keyOf(n, enc), rec, tag: tagOf(enc, rec) };
}
// How what is in this folder, or this note, is kept with these settings of its own (rec: the record that goes with them)
export function formUnder(kind, x, set, rec) {
  const l = lockOf({ id: x.id, folder: kind === "folder" ? x.parent : x.folder, set, lock: rec });
  return formOf({ id: l.owner ?? x.id, folder: kind === "folder" ? x.id : x.folder, set: { lock: l.value }, lock: l.rec ?? null });
}
// The keys of locks taken off on this device (core/vault.js leftLocks), once the server has said what it has: one that nothing
// there is under goes, and the others wait under the lock there is by now. None waits open once there's a lock again
export async function settleLeft(under) {
  await openLeft(notebook.vault);
  for (const x of leftLocks()) {
    if (under && !under.includes(saltOf(x.rec))) { await dropLeft(x); continue; }
    const f = notebook.folders.find((y) => y.id === x.of && !y.gone), n = f ?? noteById(x.of), now = n && formUnder(f ? "folder" : "note", n, n.set ?? {}, n.lock ?? null);
    if (!now || now.tag === x.tag) continue;
    if (!now.enc || now.key) await leaveLock(x.of, null, now); else if (x.tag === "0") await dropLeft(x);
  }
}
// A note as the server gives it: the record of the password it is locked with beside it (rec); lock is only its own
export const fromServer = (n) => ({ ...n, rec: n.enc === 2 ? n.lock ?? null : null, lock: n.set?.lock === "own" ? n.lock ?? null : null });
// Which words a note's locked copy (cipher) holds: an older one is never taken for the words as they are now (N-73)
export const holds = new WeakMap(); // note → { c, t, b }
export const hold = (n, c, t, b) => { n.cipher = c; holds.set(toRaw(n), { c, t: t ?? "", b: b ?? "" }); };
export const held = (n, t = n.title, b = n.body) => { const h = holds.get(toRaw(n)); return !!h && h.c === n.cipher && h.t === (t ?? "") && h.b === (b ?? ""); };
// Its words leave the page: only the locked copy stays. (unsent: words the server never had. Opened or deleted later, that
// can't be told from them any more.) What was sent of it and not answered holds its words too: known by its name (ownSend).
export function shutNote(n) {
  if (n.dirty && newWords(n)) n.unsent = true;
  unanswered.delete(n.id);
  Object.assign(n, { sealed: true, pics: pictureIds(n.body), bks: bookIds(n.body), title: "", body: "", base: null });
  holds.delete(toRaw(n));
}
// The lock to open to read this note: the one it has now, or, for one still locked with another password (its folder had
// it before, or is gone), that one. rec: its record; also: others it may be, the folders' earlier ones.
export function lockToOpen(n) {
  const l = lockOf(n);
  if (!n.sealed || n.enc !== 2 || (l.value === "own" && l.rec && !ownFor(l))) return l;
  return lockOfCopy(n) ?? l;
}
// The lock to open for one locked copy (a note, an earlier version, a deleted note): its own record first, then the
// folders' (an earlier app may have sent it under another one). Null: every one of them is open already.
export function lockOfCopy({ id, rec, cipher }) {
  const open = new Set(ownKeys().map((k) => saltOf(recOf(k))).filter(Boolean));
  const recs = [rec, ...notebook.folders.flatMap((f) => [f.lock, ...(f.recs ?? [])])].filter((x, i, a) => x && !open.has(saltOf(x)) && a.indexOf(x) === i);
  return recs.length ? { value: "own", owner: "rec:" + saltOf(recs[0]), rec: recs[0], also: recs.slice(1), copy: { id, cipher } } : null;
}
// An encrypted note on a device that doesn't remember the key ("Remember on this device" off): kept locked here too,
// with the notes' key, and read in memory only once the password is given (security audit M-5: the device kept every
// encrypted note readable, whatever that setting said).
export const atRest = (n) => !n.sealed && !n.link && encOf(n) === 1 && !!vault.key && !remembers();
// A folder whose notes go to the server encrypted (or locked) has its name encrypted there too (security audit M-7:
// "Divorce lawyer" was readable on the server), when the server can keep it so (caps). Read with the notes' key.
export const newWords = (n) => !!n.unsent || !n.base || ["title", "body"].some((k) => (n[k] ?? "") !== (n.base[k] ?? ""));
export const LOCKED_FOLDER = "Encrypted folder"; // its name, on a device that doesn't have the key yet
export const folderSealed = (f) => !!notebook.vault && !notebook.off && notebook.caps.includes("folder-names") && !f.link && encOf({ folder: f.id, set: {} }) > 0;
/** @returns {Promise<{ name: string, sealedName: string | null, old?: boolean }>} */
export async function folderName(f) {
  if (!f.enc) return { name: f.name, sealedName: null };
  const got = vault.key ? await openNotesText(notebook.vault, f.name).catch(() => null) : null;
  // (old: opened with the notes' earlier key: written again with the new one, M-6)
  return got !== null ? { name: got.text, sealedName: null, ...(got.old ? { old: true } : {}) } : { name: LOCKED_FOLDER, sealedName: f.name };
}
// Is it shut now (locked with the Notes password and not unlocked, or with its own and not unlocked)?
export function isShut(n) {
  if (n?.sealed) return true;
  const l = lockOf(n);
  return (l.value === "app" && !vault.open.has(l.owner)) || (l.value === "own" && !ownFor(l));
}
// A note as the server has it (locked), read: { title, body } or null (no key for it here yet).
// old: it opened with one of the notes' earlier keys (the Notes password was changed since): it goes to the server
// again with the current key (security audit M-6).
/** @returns {Promise<{ title: string, body: string, old?: boolean } | null>} */
export async function unsealed(n) {
  const read = (text, old) => { const { t, b } = JSON.parse(text); return { title: String(t ?? ""), body: String(b ?? ""), ...(old ? { old: true } : {}) }; };
  if (n.enc !== 2) { try { const got = await openNotesText(notebook.vault, n.cipher ?? n.body, n.id); return read(got.text, got.old); } catch { return null; } }
  // (a password of its own: the one its lock has now, else any that is open: locked again with the one it has now)
  const key = keyOf(n, 2);
  for (const k of new Set([...(key ? [key] : []), ...ownKeys()])) { try { return read(await openWith(k, n.cipher ?? n.body, n.id), !!key && k !== key); } catch { /* the next */ } }
  return null;
}
// After the Notes password (or a lock's own) is given: the notes that were waiting for it are read.
export async function unsealAll() {
  setToMend(true);
  await checkOff();
  for (const f of notebook.folders.filter((x) => x.sealedName)) {
    const { old, ...got } = await folderName({ enc: 1, name: f.sealedName });
    if (got.sealedName) continue;
    Object.assign(f, got); if (old) f.dirty = true; keepFolder(f);
  }
  for (const n of notebook.notes.filter((x) => x.sealed)) {
    if (n.rest) {
      // locked on this device only (atRest): its words, and the server's copy it started from, come back as they were
      if (!vault.key && !vault.past.length) continue;
      try {
        const got = await openNotesText(notebook.vault, n.rest);
        const { t, b, base } = JSON.parse(got.text);
        Object.assign(n, { title: String(t ?? ""), body: String(b ?? ""), base: base ?? null, sealed: false });
        fromDb(n); delete n.rest; delete n.pics; delete n.bks;
        if (n.dirty) later(300); // (what waited for the key goes now)
        if (got.old) keep(n); // (locked here again with the current key)
      } catch { /* another key's: stays locked */ }
      continue;
    }
    const { old, ...got } = (await unsealed(n)) ?? {};
    if (!("body" in got)) continue;
    const cipher = n.cipher;
    Object.assign(n, got, { sealed: false });
    if (cipher) hold(n, cipher, n.title, n.body);
    if (n.dirty) later(300);
    // (one written in here and not sent yet: what it started from isn't known, and its own words aren't taken for that)
    if (!n.base && !n.dirty) n.base = copyOf(n);
    if (old && !n.dirty) { n.dirty = true; notebook.state = "saving"; later(300); }
    // (words typed just before the page closed, kept by an older version in localStorage: now that its key is here, they
    // go back into the note, locked again, and leave localStorage)
    const last = db && readLast();
    if (last?.id === n.id && last.at >= (n.at ?? 0)) { Object.assign(n, { title: last.title ?? "", body: last.body ?? "", at: last.at, dirty: true }); changed(n); keep(n).then(() => dropLast(n.id)); continue; }
    keep(n);
  }
  // (one that waited, readable on this device, for the password of the folder it went to: locked now, and sent)
  for (const n of notebook.notes) if (n.waits && !n.sealed && keyOf(n, 2)) { keep(n); if (n.dirty) later(300); }
  encryptLeftOvers();
  openLeftOvers();
  relockHere();
  resumeRekey();
  settleWaits();
  if (notebook.unsure && vault.key) later(50); // (whether it was turned off by someone who has the password can be told now)
  // (a book added in an encrypted folder that couldn't be sent before the app closed: now that its key is here, it goes)
  if (notebook.loaded) sendWaitingBooks();
  if (notebook.notes.some((n) => n.redo && !n.sealed)) later(50); // (what its lock left behind: relockRest)
}
// A note that should go to the server encrypted but is there as it was (a folder locked with the Notes password before
// 0.1.25 was only hidden, M-4): sent again, encrypted, once its key is here. Only ever towards encryption, never back.
// (not before the server was asked how it is now, nor while the person is asked whether encryption was turned off: another
// device may be sending them readable because it was)
let pulled = false;
export const setPulled = (v) => (pulled = v);
export function encryptLeftOvers() {
  if (noServer() || !pulled || askedOff()) return;
  let n0 = 0;
  // (one in a folder that was given a password of its own on another device, sent there readable meanwhile, too)
  for (const n of notebook.notes) if (!n.gone && !n.sealed && !n.thin && !n.link && n.rev && !n.dirty && (n.enc ?? 0) < encOf(n) && keyOf(n)) { n.dirty = true; keep(n); n0++; }
  if (vault.key) for (const f of notebook.folders) if (!f.gone && !f.dirty && !f.enc && !f.sealedName && folderSealed(f)) { f.dirty = true; keepFolder(f); n0++; }
  if (n0) { notebook.state = "saving"; later(200); }
}
// The Notes password is gone: what is still locked with its key, and open here, goes back readable. (Sent by this device or
// another while it hadn't heard yet, or opened just now with the password it had.)
export function openLeftOvers() {
  if (notebook.vault || noServer()) return;
  const left = (n) => !n.gone && !n.sealed && !n.thin && !n.link && n.enc === 1;
  if (notebook.notes.some(left) || notebook.folders.some((f) => !f.gone && f.enc && !f.sealedName && !f.dirty)) relocked(left);
}
// A lock or encryption changed (a folder's or a note's): what's in it goes to the server again, locked the new way.
// How it's locked here, said only when it can be: with the new key not here yet, its locked copy is still under the old one,
// and under another name nothing would open it.
export function formHere(n, enc = encOf(n)) {
  if (enc && !keyOf(n, enc)) return;
  n.enc = enc;
  if (enc !== 2 && n.cipher && !n.sealed) { delete n.cipher; holds.delete(toRaw(n)); }
}
export function relocked(test) {
  // (not one whose words aren't on this device now: it would go empty. It's sent once they are read: encryptLeftOvers)
  for (const n of notebook.notes) if (!n.gone && !n.sealed && !n.thin && !unwritten(n) && test(n)) { Object.assign(n, { dirty: true, reform: true }); formHere(n); keep(n); }
  setTrashSealed(false);
  relockHere();
  // (and folders whose names are kept the other way now, M-7)
  for (const f of notebook.folders) if (!f.gone && !f.sealedName && !!f.enc !== folderSealed(f)) { f.dirty = true; keepFolder(f); }
  notebook.state = "saving";
  later(200);
}
