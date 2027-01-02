import { clockOf } from "../lib/when.js";
import { deviceName } from "../core/device.js";
import { computed, reactive, toRaw } from "vue";
import { dev, deviceOnly, withoutDevice, takeOver, tookOver, setDevice } from "../core/deviceSets.js";
import { canNest, levelOf } from "../lib/folders.js";
import { api, call, sendFile, noServer, session, token } from "../core/server.js";
import { SPOOL, TYPED, nameNow, openNotebookDb } from "../core/notebookDb.js";
import { PICTURE, byEdited, nameOf, pictureIds, settle } from "../lib/notebook.js";
import { bookIds, bookOf, bookBody, titleFromName, sniff, zipKind, cantSay, MAX_BOOK, kindOfName, KINDS } from "../lib/books.js";
import { RangeFile, urlReader, sealPieces } from "../core/rangeFile.js";
import { seal as sealBytes } from "../core/crypto.js";
import { ACCOUNT, DEVICE_KEYS, cleanAccount, effective, chainOf } from "../lib/settings.js";
import { ownFor, vault, sealWith, openWith, sealFile, loadKey, watchAway, bioCheck, checkGen, remembers, openNotesText, openAnyFile, allKeys, ownKeys, ownMoved, saltOf, recOf, isOff, openLeft, leftLocks, leaveLock, dropLeft, stopRemembering, pastShut } from "../core/vault.js";
import { toast, dismissToast } from "./notes.js";
import { logError } from "../core/errorLog.js";
// (a write to this device's database that failed: not a reason to stop, but kept in Settings > About > Problems, BP-8)
const noted = (what) => (e) => logError(what, e);

// The notes (stores/notes.js is the pop-ups). Every change is kept on this device first, then
// sent to the server a moment later. Without a connection it waits here and goes out by itself when the server is back;
// on a phone's own account there is no server and this device's copy is the only one.
// A note: { id, title, body (Markdown), type "rich" | "plain", folder, pinned, at, created } and, for the sending:
// rev (the server's version this copy started from, 0: not there yet), base (that version), dirty, gone (deleted here).
// state: "saving", "saved", "here" (kept on this device, not on the server yet) or "failed" (kept nowhere but on screen).
// settings: the account's (src/lib/settings.js), sent like a note. A folder: { id, name, parent (the folder a subfolder is
// in), set (its own settings) }. A note's own settings: set. thin: a note not kept on this device (its folder's
// "Keep offline" is off): its text is read from the server when it's opened, and isn't kept here.
// All notes' settings as this device uses them: its own (core/deviceSets.js) over encryption and the lock, which
// come with the notes from the server.
export const accountNow = computed(() => ({ ...ACCOUNT, ...withoutDevice(notebook.settings), ...dev.account }));
export const notebook = reactive({ loaded: false, firstPull: false, notes: [], folders: [], state: "saved", away: 0, syncError: null, unread: 0, caps: [], settings: cleanAccount({}), settingsDirty: false, vault: null, off: false, unsure: false, lowered: [], waiting: [], past: [], prefs: null });
// (off: the Notes password is being turned off, as this device was told to or agreed to: core/vault.js isOff. unsure: the
// server says it was turned off, and lowered: that encryption is off for all notes or a folder ({ id, name }); this device
// wasn't told by its own person yet: askOff)
const checkOff = async () => { notebook.off = isAllowed("v:" + notebook.vault?.salt) && (await isOff(notebook.vault)); };
const setPast = (list) => { notebook.past = list; vault.records = list; };
const UNSENT = "notes:notebook-unsent";
const FIELDS = ["title", "body", "type", "folder", "pinned", "set", "lock", "link"];
const plain = (n) => JSON.parse(JSON.stringify(n));
const copyOf = (n) => Object.fromEntries(FIELDS.map((k) => [k, k === "set" ? { ...(n.set ?? {}) } : n[k] ?? null]));
const sameVal = (a, b) => (a && typeof a === "object") || (b && typeof b === "object") ? JSON.stringify(a ?? {}) === JSON.stringify(b ?? {}) : (a ?? null) === (b ?? null);
const differs = (n, sent) => FIELDS.some((k) => !sameVal(n[k], sent[k]));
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
const ownLocked = (n, folders = notebook.folders) => n?.enc === 2 || (lockOf(n, folders).value === "own" && !!lockOf(n, folders).rec);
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
const isAllowed = (k) => allowed().includes(k);
function allow(k, on = true) { if (db && isAllowed(k) !== on) mark(ALLOWED(), JSON.stringify([...allowed().filter((x) => x !== k), ...(on ? [k] : [])].slice(-500))); }
// (a Notes password that never encrypted anything here has nothing to ask about)
const inUse = () => !!vault.key || notebook.notes.some((n) => n.enc === 1);
// The folders from this one down whose notes are encrypted or locked before they go
function covered(id, folders = notebook.folders) {
  const all = new Set([id]);
  for (const x of all) for (const f of folders) if (f.parent === x && !f.gone) all.add(f.id);
  return [...all].filter((x) => encOf({ folder: x, set: {} }, folders));
}
// A change that came from the server (fn) never takes a note's protection with it
function staying(n, fn) {
  const was = n.gone || n.link ? 0 : encOf(n), l = was ? lockOf(n) : null, f = n.stay ? n.stay.of : n.folder;
  delete n.stay;
  fn();
  if (!was || encOf(n) || isAllowed("n:" + n.id) || (was === 1 && !inUse())) return;
  n.stay = { lock: l.value === "none" ? null : { value: l.value, owner: l.owner, rec: l.rec ?? null }, of: f, name: notebook.folders.find((x) => x.id === f)?.name ?? "" };
}
const stays = () => notebook.notes.filter((n) => n.stay && !n.gone);
export const askedOff = () => notebook.unsure || notebook.lowered.length > 0 || stays().length > 0;
// What the question is about: { password, all, folders (their names), notes (how many) }
export const offNow = () => ({ password: notebook.unsure, all: notebook.lowered.some((x) => !x.id), folders: notebook.lowered.filter((x) => x.id).map((x) => x.name), notes: stays().length });
// (a key that was made for another password than the lock has now is not its key: what it locked couldn't be opened)
const keyOf = (n, enc = encOf(n)) => (enc === 2 ? ownFor(lockOf(n)) : enc === 1 ? vault.key : null);
// How a note is kept on the server now: { enc, key (null: not here), rec (the record of the password of its own), tag (the
// same lock: the same tag) }. rec goes with everything locked with that password, so it can be opened with it wherever it
// is, whatever became of the folder (N-61).
const tagOf = (enc, rec) => (enc === 2 ? "2:" + saltOf(rec) : String(enc ?? 0));
function formOf(n) {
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
async function settleLeft(under) {
  await openLeft(notebook.vault);
  for (const x of leftLocks()) {
    if (under && !under.includes(saltOf(x.rec))) { await dropLeft(x); continue; }
    const f = notebook.folders.find((y) => y.id === x.of && !y.gone), n = f ?? noteById(x.of), now = n && formUnder(f ? "folder" : "note", n, n.set ?? {}, n.lock ?? null);
    if (!now || now.tag === x.tag) continue;
    if (!now.enc || now.key) await leaveLock(x.of, null, now); else if (x.tag === "0") await dropLeft(x);
  }
}
// A note as the server gives it: the record of the password it is locked with beside it (rec); lock is only its own
const fromServer = (n) => ({ ...n, rec: n.enc === 2 ? n.lock ?? null : null, lock: n.set?.lock === "own" ? n.lock ?? null : null });
// Which words a note's locked copy (cipher) holds: an older one is never taken for the words as they are now (N-73)
const holds = new WeakMap(); // note → { c, t, b }
const hold = (n, c, t, b) => { n.cipher = c; holds.set(toRaw(n), { c, t: t ?? "", b: b ?? "" }); };
const held = (n, t = n.title, b = n.body) => { const h = holds.get(toRaw(n)); return !!h && h.c === n.cipher && h.t === (t ?? "") && h.b === (b ?? ""); };
// Its words leave the page: only the locked copy stays. (unsent: words the server never had. Opened or deleted later, that
// can't be told from them any more.) What was sent of it and not answered holds its words too: known by its name (ownSend).
function shutNote(n) {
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
const atRest = (n) => !n.sealed && !n.link && encOf(n) === 1 && !!vault.key && !remembers();
// A folder whose notes go to the server encrypted (or locked) has its name encrypted there too (security audit M-7:
// "Divorce lawyer" was readable on the server), when the server can keep it so (caps). Read with the notes' key.
const newWords = (n) => !!n.unsent || !n.base || ["title", "body"].some((k) => (n[k] ?? "") !== (n.base[k] ?? ""));
export const LOCKED_FOLDER = "Encrypted folder"; // its name, on a device that doesn't have the key yet
const folderSealed = (f) => !!notebook.vault && !notebook.off && notebook.caps.includes("folder-names") && !f.link && encOf({ folder: f.id, set: {} }) > 0;
/** @returns {Promise<{ name: string, sealedName: string | null, old?: boolean }>} */
async function folderName(f) {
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
async function unsealed(n) {
  const read = (text, old) => { const { t, b } = JSON.parse(text); return { title: String(t ?? ""), body: String(b ?? ""), ...(old ? { old: true } : {}) }; };
  if (n.enc !== 2) { try { const got = await openNotesText(notebook.vault, n.cipher ?? n.body, n.id); return read(got.text, got.old); } catch { return null; } }
  // (a password of its own: the one its lock has now, else any that is open: locked again with the one it has now)
  const key = keyOf(n, 2);
  for (const k of new Set([...(key ? [key] : []), ...ownKeys()])) { try { return read(await openWith(k, n.cipher ?? n.body, n.id), !!key && k !== key); } catch { /* the next */ } }
  return null;
}
// After the Notes password (or a lock's own) is given: the notes that were waiting for it are read.
export async function unsealAll() {
  toMend = true;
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
function encryptLeftOvers() {
  if (noServer() || !pulled || askedOff()) return;
  let n0 = 0;
  // (one in a folder that was given a password of its own on another device, sent there readable meanwhile, too)
  for (const n of notebook.notes) if (!n.gone && !n.sealed && !n.thin && !n.link && n.rev && !n.dirty && (n.enc ?? 0) < encOf(n) && keyOf(n)) { n.dirty = true; keep(n); n0++; }
  if (vault.key) for (const f of notebook.folders) if (!f.gone && !f.dirty && !f.enc && !f.sealedName && folderSealed(f)) { f.dirty = true; keepFolder(f); n0++; }
  if (n0) { notebook.state = "saving"; later(200); }
}
// The Notes password is gone: what is still locked with its key, and open here, goes back readable. (Sent by this device or
// another while it hadn't heard yet, or opened just now with the password it had.)
function openLeftOvers() {
  if (notebook.vault || noServer()) return;
  const left = (n) => !n.gone && !n.sealed && !n.thin && !n.link && n.enc === 1;
  if (notebook.notes.some(left) || notebook.folders.some((f) => !f.gone && f.enc && !f.sealedName && !f.dirty)) relocked(left);
}
// About to lock, the keys still here: what isn't in the database yet is kept now, locked with them.
addEventListener("notes:locking", () => {
  handIn();
  if (db) for (const id of [...waiting.keys()]) { const n = notebook.notes.find((x) => x.id === id); if (n) keep(n); }
});
// Locked again: notes with a password of their own are shut (their words leave the page); the rest stay readable.
addEventListener("notes:relock", () => {
  freeLockedPictures(); // (first: the words emptied below are what name them)
  // (not a linked note: its words are its file's, and ones typed a moment ago may still be on their way there)
  const shut = () => { for (const n of notebook.notes) if (n.enc === 2 && !n.sealed && !n.link && held(n) && !keyOf(n, 2)) shutNote(n); };
  shut();
  // (and ones typed in a moment ago, once their locked copy is kept: it holds their last words, and goes to the server as it is)
  writes.then(() => { shut(); for (const k of waitsSaid.keys()) sayWaits(k); });
  for (const r of undos) { const was = r.deref(); if (was) shutCopy(was); else undos.delete(r); }
});
// A lock or encryption changed (a folder's or a note's): what's in it goes to the server again, locked the new way.
// How it's locked here, said only when it can be: with the new key not here yet, its locked copy is still under the old one,
// and under another name nothing would open it.
function formHere(n, enc = encOf(n)) {
  if (enc && !keyOf(n, enc)) return;
  n.enc = enc;
  if (enc !== 2 && n.cipher && !n.sealed) { delete n.cipher; holds.delete(toRaw(n)); }
}
export function relocked(test) {
  // (not one whose words aren't on this device now: it would go empty. It's sent once they are read: encryptLeftOvers)
  for (const n of notebook.notes) if (!n.gone && !n.sealed && !n.thin && !unwritten(n) && test(n)) { Object.assign(n, { dirty: true, reform: true }); formHere(n); keep(n); }
  trashSealed = false;
  relockHere();
  // (and folders whose names are kept the other way now, M-7)
  for (const f of notebook.folders) if (!f.gone && !f.sealedName && !!f.enc !== folderSealed(f)) { f.dirty = true; keepFolder(f); }
  notebook.state = "saving";
  later(200);
}

// Is this note kept on this device? (A phone's own account keeps everything: it's the only copy.)
export const keptHere = (n) => noServer() || !!n.dirty || effective("offline", { note: n, folder: n.folder, folders: notebook.folders, account: notebook.settings }).value;
const page = crypto.randomUUID(); // this page, so it knows its own changes when the server announces them
// (held while this page is open: another page of Notes on this device can tell that this one is gone, S-2)
const TAB_LOCK = "notes-page-";
globalThis.navigator?.locks?.request(TAB_LOCK + page, () => new Promise(() => {})).catch(() => {});
export const noteById = (id) => notebook.notes.find((n) => n.id === id && !n.gone);

let db = null, loading = null, watching = false;
export function ensureNotebook() {
  return (loading ??= (async () => {
    db = await openNotebookDb();
    let read = true;
    const [notes, folders] = await Promise.all([db.all("notes"), db.all("folders")]).catch(() => { read = false; return [[], []]; });
    for (const n of notes) { fromDb(n); keptAs.set(n.id, n.thin ? "thin" : "full"); stamps.set(n.id, n.w); if (!(n.dirty && n.tab && n.tab !== page)) saw(n.id, n.at); }
    // typed in the last moment before the page closed, when the database had no time left (see leave())
    // (one with a password of its own isn't put in readable: it waits for its key, unsealAll; only older versions kept those here)
    const last = readLast();
    if (last && !ownLocked(last, folders)) {
      const i = notes.findIndex((n) => n.id === last.id);
      if (i < 0 || last.at >= notes[i].at) { if (i < 0) notes.push(last); else notes[i] = last; saw(last.id, last.at); await db.put("notes", last).then(() => dropLast(last.id)).catch(noted("The last words typed couldn't be moved into the device's database (they stay kept beside it)")); }
      else dropLast(last.id);
    }
    await claimLeft(notes);
    lastKept = localStorage.getItem(SETTINGS());
    const kept = JSON.parse(lastKept ?? "null");
    if (kept) Object.assign(notebook, { settings: cleanAccount(kept.settings), settingsDirty: !!kept.dirty, vault: kept.vault ?? null, caps: Array.isArray(kept.caps) ? kept.caps : [] });
    setPast(Array.isArray(kept?.past) ? kept.past : []);
    // the notes' key, if this device keeps it (core/vault.js); Notes starts locked when it's set to
    await loadKey(db.name);
    await checkGen(kept?.vault);
    await checkOff();
    vault.appLocked = notebook.settings.lock === "app" && !!notebook.vault;
    takeOver({ settings: kept?.settings, folders, notes });
    if (noServer()) tookOver();
    if (!watching) { watching = true; watchAway(() => accountNow.value.autolock, () => notebook.settings.lock === "app" && !!notebook.vault); bioCheck(); }
    // (R1-6) a device with nothing saved yet waits for the server's first answer before it says "No notes yet"
    Object.assign(notebook, { notes, folders, loaded: true, firstPull: !notes.length && !folders.length && !noServer() && session.status !== "out" });
    listen();
    unsealAll();
    if (notes.some((n) => n.dirty)) notebook.state = noServer() ? "saved" : "here";
    if (!noServer()) for (const n of notebook.notes) if (n.dirty && !n.gone && waitsBare(n)) waitsFor(n, lockOf(n).rec); // (said at each start, also with no server to ask)
    clearSpool();
    if (read) dropPictures(); // a list that couldn't be read says nothing about which pictures are used
    setTimeout(sendWaitingBooks, 4000);
    // (this device's copy is the only one, with no server: the browser is asked never to clear it to make room, BP-4)
    if (noServer()) globalThis.navigator?.storage?.persist?.().catch(() => {});
    syncNotebook();
  })());
}

// ---- keeping on this device ----
const LAST = () => "notes:notebook-last:" + db.name;
const readLast = () => { try { return JSON.parse(localStorage.getItem(LAST()) ?? "null"); } catch { return null; } };
const dropLast = (id) => { try { if (readLast()?.id === id) localStorage.removeItem(LAST()); } catch {} };
// localStorage can be full (it's small, and Safari's smaller still): a mark that doesn't fit must never stop the note
// itself from being kept (best-practice audit BP-1). Says whether it was written.
function mark(key, value) {
  try { localStorage.setItem(key, value); if (localStorage.getItem(key) !== value) throw Object.assign(new Error(`"${key}" didn't fit`), { name: "QuotaExceededError" }); return true; }
  catch (e) { logError("localStorage is full", e); return false; }
}
const SETTINGS = () => "notes:notebook-settings:" + db.name;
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
// known once the notes are read. What's typed until then stays on the page only (NotesApp.vue holdEarly).
export const maySoon = () => !notebook.loaded && !mayAsk() && !!settingsKept()?.vault;
let lastKept = null; // the settings as this window read or kept them last
function keepSettings() {
  // (without a server, another window may have made, changed or taken off the Notes password since: that one stays)
  const there = noServer() ? localStorage.getItem(SETTINGS()) : null;
  if (there && lastKept && there !== lastKept && JSON.stringify(notebook.vault) === JSON.stringify(JSON.parse(lastKept).vault)) notebook.vault = JSON.parse(there).vault ?? null;
  const now = JSON.stringify({ settings: notebook.settings, dirty: notebook.settingsDirty, vault: notebook.vault, past: notebook.past, caps: notebook.caps });
  if (mark(SETTINGS(), now)) lastKept = now;
}
const waiting = new Map(); // note id → timer
let writes = Promise.resolve();
// a note's own setting on this device (Keep offline): kept here, never sent (core/deviceSets.js)
export function setNoteHere(n, key, v) { setDevice("note", n.id, key, v); keep(n); }
// What this device keeps of a note: its words ("full") or only what the list needs ("thin")
const keptAs = new Map(); // note id → "full" | "thin", as last written here
// note id → the newest edit time of a copy this page has had: read from the database when it opened, or written there.
// A dirty copy in the database that's no newer is this page's own (from before a restart, or before a conflict was
// settled, when the note took the other device's older time): never taken back in as another tab's edit, which made a
// conflict copy every round (review of hard1).
const seenAt = new Map();
const hadIt = (cur) => (cur.at ?? 0) <= (seenAt.get(cur.id) ?? 0);
const saw = (id, at) => { if ((at ?? 0) > (seenAt.get(id) ?? 0)) seenAt.set(id, at ?? 0); };
// A note as written to the database: its base (the server's copy it started from) without its words when they are
// the note's own, which they usually are; read back by fromDb (best-practice audit P-H6: every note was kept twice)
const thinHere = (n) => !!n.link || !(keptHere(n) || n.thin) || !!n.thin;
export function toDb(n) {
  const v = n.link ? { ...plain(n), body: "", thin: true } : n.type === "book" ? { ...plain(n), thin: false } : keptHere(n) || n.thin ? plain(n) : { ...plain(n), body: "", thin: true };
  if (v.thin) { v.body = ""; if (v.base) v.base = { ...v.base, body: "" }; }
  else if (v.base && v.base.body === v.body) v.base = { ...v.base, body: null, sameBody: true };
  return v;
}
export function fromDb(v) {
  if (v?.base?.sameBody) { v.base = { ...v.base, body: v.body }; delete v.base.sameBody; }
  return v;
}
// What was just typed and the editor still holds (a long note is written out a moment after the keys, NoteEditor's send)
// comes into its note now, at once: asked before a note's words are replaced or go away, so they count as changed here.
const putAtRest = async (v, key, files) => Object.assign(v, { rest: await sealWith(key, JSON.stringify({ t: v.title, b: v.body, base: v.base })), title: "", body: "", base: null, sealed: true, ...files });
const handIn = () => dispatchEvent(new CustomEvent("notes:hand-in"));
function keep(n) {
  clearTimeout(waiting.get(n.id));
  waiting.delete(n.id);
  // (a blank note nothing was written in stays on the page: kept here, it came back as an empty note at the next start)
  if (unwritten(n)) return writes;
  // a note this device doesn't keep: only what the list needs (its name stays, its text goes)
  // (a linked note: its file is the copy; this device keeps only where it is)
  // (R) a book's words are only what names its file: always kept (its file is kept here, or not, on its own)
  const v = toDb(n); saw(v.id, v.at);
  if (v.dirty) v.tab = page; // (which page kept this unsent edit: another page takes it over once this one is closed, S-2)
  keptAs.set(n.id, v.thin ? "thin" : "full");
  // (decided now, with the words as they are now; a locked record keeps which pictures it shows, so they aren't let go
  // of while its words can't be read: dropPictures)
  // own: one with a password of its own, or still locked with one and open now: kept locked here too, its words only ever
  // on the page. (The words and the key are taken now: it may be locked again before its turn to be written.)
  const f = formOf(n), own = !n.sealed && !n.link && (f.enc === 2 || (n.enc === 2 && (!n.dirty || n.gone))), t = n.title ?? "", b = n.body ?? "", words = copyOf(n);
  const unsent = own && !!n.dirty && newWords(n);
  const rest = atRest(n) || (own && !remembers() && vault.key) ? vault.key : null;
  const pics = own || rest ? pictureIds(b) : undefined, bks = own || rest ? bookIds(b) : undefined;
  writes = writes.then(async () => {
    let restNow = own ? null : rest;
    if (own) {
      if (f.enc === 2 && f.key) { const c = await sealWith(f.key, JSON.stringify({ t, b }), n.id); if (!n.sealed) { hold(n, c, t, b); Object.assign(n, { enc: 2, rec: f.rec, waits: undefined }); } Object.assign(v, { cipher: c, rec: f.rec }); }
      else if (held(n, t, b)) Object.assign(v, { cipher: n.cipher, rec: n.rec ?? null });
      // (N-60) its words are in no locked copy, and the password isn't given: never kept without them. They stay on this
      // device as they were before, and are locked and sent once it is given (unsealAll)
      else { delete v.cipher; n.waits = v.waits = true; restNow = rest; }
      // (unsent: words the server never had. Opened again locked, that can't be told from them, and deleted then, the
      // newest would be left behind)
      if (v.cipher) { Object.assign(v, { title: "", body: "", base: null, enc: 2, sealed: true, pics, bks, ...(unsent ? { unsent: true } : {}) }); delete v.waits; }
    }
    if (restNow) await putAtRest(v, restNow, { pics, bks });
    // (another tab of Notes on this device may have kept an edit here that it couldn't send yet: a copy of this page
    // that isn't changed itself never goes over it; this page takes that edit in instead, and sends it, S-2)
    if (!v.dirty && !v.gone) {
      const cur = await db.get("notes", v.id).catch(() => null);
      // (this page's own older copy, from before a restart or a settled conflict, is written over: left, it came back at
      // the next start and made another conflict copy, review of hard1)
      if (cur?.dirty && !cur.gone && cur.tab !== page && (cur.at ?? 0) > (v.at ?? 0) && !sameNote(cur, v) && !hadIt(cur)) { takeInLeft(n, cur); return; }
    }
    return store(n, v, words);
  }).then(() => {
    if (!db.kept) notebook.state = noServer() ? "failed" : notebook.state;
    else if (noServer()) notebook.state = "saved";
  }).catch((e) => { notebook.state = "failed"; logError("A note couldn't be kept on this device", e); });
  return writes;
}
export const keepNow = (id) => keep(noteById(id));
// ---- (N-64) two windows of Notes on one device ----
// Each note is kept with a stamp (w), and a window knows the stamp of the copy it read or kept last. Another stamp there:
// another window kept the note since. A change made here is then settled with that one, as with another device's.
const stamps = new Map(); // note id → the stamp of the copy here that this window knows
const before = new Map(); // note id → the note as it was kept, before the changes made in this window
const touchNote = (n) => { if (n && !before.has(n.id)) before.set(n.id, copyOf(n)); };
let stampNo = 0, windows = null;
const tell = (what) => { if (noServer()) windows?.postMessage(what); };
async function store(n, v, words) {
  v.w = `${page}:${++stampNo}`;
  for (;;) {
    const cur = v.dirty || noServer() ? await db.swap("notes", v, stamps.get(v.id)) : (await db.put("notes", v), null);
    if (!cur) break;
    stamps.set(v.id, cur.w);
    if (await fromOther(n, v, cur, words)) continue;
    return;
  }
  stamps.set(v.id, v.w);
  if (waiting.has(v.id)) before.set(v.id, words); else before.delete(v.id);
  tell({ note: v.id });
}
// A copy another window kept, readable: null when it's locked and its key isn't here
async function readHere(cur) {
  const got = fromDb({ ...cur });
  if (!got.sealed) return got;
  if (got.rest) { try { const { t, b, base } = JSON.parse((await openNotesText(notebook.vault, got.rest)).text); return { ...got, title: t, body: b, base, rest: undefined, sealed: false }; } catch { return null; } }
  const words = await unsealed(got);
  return words && { ...got, title: words.title, body: words.body, sealed: false };
}
// Says whether this window's copy (v) may go over it
async function fromOther(n, v, cur, words) {
  const was = before.get(n.id), theirs = await readHere(cur);
  if (!theirs && v.sealed && v.cipher && v.cipher === cur.cipher) return true;
  if (theirs && !differs(words, theirs) && !!v.gone === !!cur.gone) return true;
  if (theirs && was && !differs(was, theirs) && !cur.gone) return true;
  // (with one, the server settles what has reached it; only words that never did are settled here)
  if (!noServer() && !cur.dirty) return true;
  if (!was || v.gone) { handIn(); take(n, cur, theirs); return false; }
  const label = `${n.by?.edited ?? deviceName}, ${new Date(n.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  const settled = /** @type {any} */ (theirs ? settle(was, words, copyOf(theirs), { label }) : { copy: { title: nameOf(words), body: words.body, folder: words.folder, type: words.type, pinned: false, set: words.set, lock: words.lock } });
  if (cur.gone) Object.assign(n, { gone: false, deleted: undefined, dirty: true });
  else if (theirs) Object.assign(n, settled.note, { dirty: true, at: Math.max(n.at, cur.at), rev: cur.rev ?? n.rev, base: theirs.base ?? n.base });
  else take(n, cur, null);
  before.delete(n.id);
  if (settled.copy && !cur.gone) {
    const c = aside(n, settled.copy, { at: n.at });
    toast("This note was also changed in another window", { message: `What you wrote here is next to it, as “${c.title}”.`, level: "warn", key: "conflict:" + n.id });
  }
  if (theirs) { touchNote(n); keep(n); }
  return false;
}
// What was written here, as a note of its own beside n
function aside(n, copy, more) {
  const c = noteById(newNote(copy));
  Object.assign(c, copy, { dirty: true, ...more });
  // (locked as n is: the password n is open with opens it too)
  if (c.set?.lock === "own" && ownFor(lockOf(n))) vault.own = new Map([...vault.own, [c.id, ownFor(lockOf(n))]]);
  keep(c);
  return c;
}
// The copy another window kept, shown here too
function take(n, cur, theirs) {
  for (const k of ["cipher", "rest", "waits", "gone", "deleted"]) delete n[k];
  Object.assign(n, theirs ?? cur);
  if (theirs?.cipher) hold(n, theirs.cipher, n.title, n.body); else holds.delete(toRaw(n));
}
function listen() {
  if (!noServer() || !globalThis.BroadcastChannel) return;
  windows = new BroadcastChannel("notes-windows:" + db.name);
  windows.unref?.(); // (the tests' Node would wait for it)
  windows.onmessage = ({ data }) => { hear(data).catch((e) => logError("A change in another window couldn't be read", e)); };
}
async function hear({ note, folder }) {
  if (folder) {
    const cur = await db.get("folders", folder), f = notebook.folders.find((x) => x.id === folder);
    if (!cur) { notebook.folders = notebook.folders.filter((x) => x.id !== folder); return; }
    ownMoved(folder, cur.lock);
    if (f) { for (const k of Object.keys(f)) if (!(k in cur)) delete f[k]; Object.assign(f, cur); } else notebook.folders.push(cur);
    return;
  }
  handIn();
  const cur = await db.get("notes", note), n = notebook.notes.find((x) => x.id === note);
  if (n && (waiting.has(note) || before.has(note))) return; // (changed here too: settled as it's kept)
  if (!cur) { notebook.notes = notebook.notes.filter((x) => x.id !== note); return; }
  if (cur.w === stamps.get(note)) return;
  const theirs = await readHere(cur);
  if (waiting.has(note) || before.has(note)) return;
  stamps.set(note, cur.w);
  if (n) take(n, cur, theirs); else notebook.notes.push(theirs ?? cur);
}
// (the settings and the Notes password's record are in localStorage)
addEventListener("storage", (e) => {
  if (!db || !noServer() || e.key !== SETTINGS() || !e.newValue) return;
  const k = JSON.parse(e.newValue);
  lastKept = e.newValue;
  Object.assign(notebook, { settings: cleanAccount(k.settings), vault: k.vault ?? null });
  setPast(k.past ?? []);
  checkOff();
});
const sameNote = (a, b) => FIELDS.every((k) => sameVal(a[k], b[k]));
// another tab's unsent copy of a note, taken in by this page (S-2)
// (only an edit made after what this page has: a dirty copy this page itself left in the database, in an earlier
// session or before a conflict was settled, is older or the same, and is never taken back in)
function takeIn(n, cur) {
  handIn();
  if (n.dirty || n.sealed || cur.sealed || cur.tab === page || (cur.at ?? 0) <= (n.at ?? 0) || hadIt(cur)) return;
  const got = fromDb({ ...cur });
  // (a linked note is kept here without its file's words: the ones on the page stay)
  if (n.link) { got.body = n.body; if (got.base) got.base.body = n.body; }
  // (with the version it started from, so the server settles it with anything newer instead of it going over that)
  Object.assign(n, { ...Object.fromEntries(FIELDS.map((k) => [k, got[k] ?? (k === "set" ? {} : null)])), at: got.at, by: got.by ?? n.by, rev: got.rev ?? n.rev, base: got.base ?? n.base, dirty: true });
  notebook.state = "saving";
  later(100);
}
// Another page's unsent copy found while keeping a note: taken in only once that page is gone, under the claim lock
// (adoptOrphans), as the copy's own page sends it while it's open. Taken in at once, a second open tab of Notes sent
// it as well when it got the server back first, and made a second conflict copy (found with the computer busy).
// (with no locks in this browser: as before, taken in here)
let adoptT = null;
function takeInLeft(n, cur) {
  if (!globalThis.navigator?.locks?.query) return takeIn(n, cur);
  clearTimeout(adoptT); adoptT = setTimeout(() => adoptOrphans(), 50);
}
// Many notes kept at once (from the server): one write to the database for all of them. One with a password of its
// own is locked first, as keep() does.
function keepAll(list) {
  const plainOnes = [];
  for (const n of list) {
    if (((encOf(n) === 2 || n.enc === 2) && !n.sealed) || atRest(n)) { keep(notebook.notes.find((x) => x.id === n.id) ?? n); continue; }
    clearTimeout(waiting.get(n.id)); waiting.delete(n.id);
    const v = toDb(n); saw(v.id, v.at);
    keptAs.set(n.id, v.thin ? "thin" : "full");
    v.w = `${page}:${++stampNo}`;
    plainOnes.push(v);
  }
  if (!plainOnes.length) return writes;
  writes = writes.then(async () => {
    // (never over another tab's unsent edit: S-2)
    const unsent = new Map((await db.all("notes").catch(() => [])).filter((x) => x.dirty && !x.gone).map((x) => [x.id, x]));
    const go = plainOnes.filter((v) => !unsent.has(v.id) || v.dirty);
    // (this page's own older copy is written over, as in keep())
    for (const v of plainOnes.filter((v) => unsent.has(v.id) && !v.dirty)) { const cur = unsent.get(v.id); if (hadIt(cur)) { go.push(v); continue; } const n = noteById(v.id); if (n) takeInLeft(n, cur); }
    await db.putMany("notes", go);
    for (const v of go) stamps.set(v.id, v.w);
  }).catch((e) => { notebook.state = "failed"; logError("Notes from the server couldn't be kept on this device", e); });
  return writes;
}
const edits = new WeakMap(); // note → how many times it was changed on this page
const editsOf = (n) => edits.get(toRaw(n)) ?? 0;
function changed(n) {
  edits.set(toRaw(n), editsOf(n) + 1);
  notebook.state = "saving";
  // the note is kept first: nothing after this may stop that (BP-1)
  if (!waiting.has(n.id)) waiting.set(n.id, setTimeout(() => keep(n), 250)); // not started over by each key: at most 250 ms behind
  later(900);
  if (!noServer()) mark(UNSENT, "1");
}
// The page is going away: what isn't in the database yet goes in localStorage too, which is written at once.
function leave() {
  handIn();
  if (!db) return;
  for (const id of [...waiting.keys()]) {
    const n = notebook.notes.find((x) => x.id === id);
    if (!n) continue;
    // (never one with a password of its own: its words are only ever kept locked, M-2; the database write is usually in time)
    if (!ownLocked(n) && !atRest(n) && !(n.waits && !remembers())) mark(LAST(), JSON.stringify(n)); // (too long for it: the database write below is usually in time)
    keep(n).then(() => dropLast(n.id));
  }
  if (!noServer()) syncNotebook();
}
addEventListener("pagehide", leave);
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && leave());

// ---- words typed in a linked file that its file doesn't have yet (core/linked.js) ----
// A linked note's words are kept in its file, not here. Until the file has what was typed, it waits on this device, so
// closing Notes (or a server that is away) never loses it: kept among the versions, each page of Notes its own, and
// locked as the note is (rec: the record of the password of its own it's locked with), and again when the note's lock
// changes (relockTyped). rec given: what core/linked.js needs to put it in the file later.
const LAST_TYPED = () => "notes:linked-last:" + db.name;
const lastTyped = () => { try { return JSON.parse(localStorage.getItem(LAST_TYPED()) ?? "{}"); } catch { return {}; } };
const dropLastTyped = (id, at = Infinity) => { const all = lastTyped(); if (!all[id] || all[id].at > at) return; delete all[id]; if (Object.keys(all).length) mark(LAST_TYPED(), JSON.stringify(all)); else localStorage.removeItem(LAST_TYPED()); };
const typedId = (id) => `${TYPED}${id}:${page}`;
// How they're kept as the note is now: { enc (0: readable, as the notes' key is on this device too), key, rec, tag }
function typedForm(n) {
  const e = encOf(n), enc = e === 1 && remembers() ? 0 : e, rec = enc === 2 ? lockOf(n).rec : null;
  return { enc, key: keyOf(n, enc), rec, tag: tagOf(enc, rec) };
}
export const typedTag = (n) => { const f = typedForm(n); return `${n.id}:${f.tag}:${!!f.key}`; };
// closing: the page is going away, so it goes in localStorage too, which is written at once (as leave() does)
// Gives true once it's on this device to stay (not where the browser gives no database, or has no room)
export function keepTypedHere(n, rec, closing = false) {
  const { enc, key, rec: lock } = typedForm(n);
  if (!db || (enc && !key)) return Promise.resolve(false);
  const v = { id: typedId(n.id), of: n.id, tab: page, at: Date.now(), enc, rec: lock, pics: pictureIds(rec.body) }, text = JSON.stringify(rec);
  if (closing && !enc) mark(LAST_TYPED(), JSON.stringify({ ...lastTyped(), [v.id]: { ...v, text } }));
  const done = writes.then(async () => {
    await db.put("versions", { ...v, text: enc ? await sealWith(key, text, n.id) : text });
    if (closing && db.kept) dropLastTyped(v.id, v.at);
    return db.kept;
  }).catch((e) => { noted("Words typed in a linked file couldn't be kept on this device")(e); return false; });
  writes = done;
  return done;
}
// Such words, read: with the key their lock had, if it's open here
async function typedText(x, keys = ownKeys()) {
  if (!x.enc) return x.text;
  if (x.enc === 1) return (await openNotesText(notebook.vault, x.text, x.of)).text;
  for (const k of keys) { try { return await openWith(k, x.text, x.of); } catch { /* the next */ } }
  throw new Error("locked");
}
// A note's lock changed, or this device forgets the notes' key: the words this page has waiting are kept the way the
// note is now. Ones that can't be opened, or whose new key isn't here yet, stay as they are.
const taken = new Set(); // (rows of pages that are closed, now this page's: takeTyped)
export function relockTyped() {
  if (!db) return writes;
  const now = new Map(notebook.notes.filter((n) => n.link).map((n) => [n.id, typedForm(n)])), keys = ownKeys();
  return (writes = writes.then(async () => {
    const last = lastTyped(), rows = new Map((await db.all("versions")).filter((x) => x.id.startsWith(TYPED)).map((x) => [x.id, x]));
    for (const x of Object.values(last)) if (!(rows.get(x.id)?.at > x.at)) rows.set(x.id, x);
    for (const x of rows.values()) {
      const f = now.get(x.of);
      if ((x.tab !== page && !taken.has(x.id)) || !f || (f.enc && !f.key) || tagOf(x.enc, x.rec) === f.tag) continue;
      const text = await typedText(x, keys).catch(() => null);
      if (text === null) continue;
      const row = { ...x, tab: page, enc: f.enc, rec: f.rec, text: f.enc ? await sealWith(f.key, text, x.of) : text };
      const put = await db.put("versions", row).then(() => db.kept, () => false);
      if (put) dropLastTyped(x.id); else mark(LAST_TYPED(), JSON.stringify({ ...lastTyped(), [x.id]: row }));
    }
  }).catch(noted("Words typed in a linked file couldn't be locked again")));
}
addEventListener("notes:locking", relockTyped); // (while the keys are here)
export function dropTyped(row) {
  if (!db) return writes;
  const id = row.row ?? typedId(row);
  dropLastTyped(id);
  return (writes = writes.then(() => db.remove("versions", id)).catch(noted("Words typed in a linked file, now saved, couldn't be cleared")));
}
// What other pages of Notes left (ones that are closed; one still open saves its own). Called under the claim lock.
async function typedRows() {
  const locks = globalThis.navigator?.locks, held = new Set(locks?.query ? ((await locks.query()).held ?? []).map((l) => l.name) : []);
  const rows = new Map((await db.all("versions")).filter((x) => x.id.startsWith(TYPED)).map((x) => [x.id, x]));
  for (const x of Object.values(lastTyped())) if (!(rows.get(x.id)?.at > x.at)) rows.set(x.id, x);
  return [...rows.values()].filter((x) => !x.id.endsWith(":" + page) && (x.tab === page || !held.has(TAB_LOCK + x.tab))).sort((a, z) => z.at - a.at);
}
const claimed = (fn) => (globalThis.navigator?.locks?.query ? navigator.locks.request(CLAIM(), fn) : fn());
// The notes that have such words waiting
export async function typedWaiting() { await writes; return db ? [...new Set((await claimed(typedRows)).map((x) => x.of))] : []; }
// A note's, newest first, now this page's to put in the file (dropTyped once they're safe). n: the note, or only its id
// when it has left Notes. { left, shut }: shut are the ones locked with a key that isn't here, which stay as they are.
export async function takeTyped(n) {
  await writes;
  const rows = await claimed(async () => {
    const mine = (await typedRows()).filter((x) => x.of === n.id);
    for (const x of mine) {
      taken.add(x.id);
      if (x.tab === page) continue;
      // (no database, or no room in it: the copy in localStorage is the only one that lasts, and stays)
      try { await db.put("versions", { ...x, tab: page }); if (db.kept) dropLastTyped(x.id, x.at); } catch (e) { noted("Words typed in a linked file couldn't be moved into the device's database (they stay kept beside it)")(e); }
    }
    return mine;
  });
  const left = [], shut = [];
  for (const x of rows) { try { left.push({ ...JSON.parse(await typedText(x)), row: x.id }); } catch { shut.push(x); } }
  if (rows.length) relockTyped();
  return { left, shut };
}
// A note is on this device to stay, or on the server
export async function keptSafe(id) {
  await keepNow(id);
  if (db.kept && await db.get("notes", id).catch(() => null)) return true;
  await syncNotebook().catch(() => {});
  return !!noteById(id)?.rev;
}

// ---- changing ----
export function editNote(id, patch, { touch = true } = {}) {
  const n = noteById(id);
  if (!n || (n.thin && !n.link) || n.sealed || Object.keys(patch).every((k) => sameVal(n[k], patch[k]))) return;
  if (noServer() && ("body" in patch || "title" in patch)) keepVersionHere(n);
  // a linked note's words go to its file (src/core/linked.js), not to the server
  // (thin: its file hasn't been read into it, so what's on the page isn't the file's text and never goes over it)
  if (n.link && n.thin && "body" in patch) { const { body: _, ...rest } = patch; patch = rest; if (!Object.keys(patch).length) return; }
  if (n.link && "body" in patch) { n.body = patch.body; dispatchEvent(new CustomEvent("notes:linked-edit", { detail: n.id })); delete patch.body; if (!Object.keys(patch).length) return; }
  touchNote(n);
  if ("folder" in patch || "set" in patch) delete n.stay; // (moved or set by the person here: that counts)
  Object.assign(n, patch, { dirty: true }, touch ? { at: Date.now(), by: { made: n.by?.made ?? null, edited: deviceName } } : {});
  changed(n);
}
export function newNote({ type = null, folder = null } = {}) {
  type ??= effective("type", { folder, folders: notebook.folders, account: notebook.settings }).value;
  const n = { id: crypto.randomUUID(), title: "", body: "", type, folder, pinned: false, set: {}, at: Date.now(), created: Date.now(), by: { made: deviceName, edited: deviceName }, rev: 0, base: null, dirty: false };
  notebook.notes.push(n); // kept once something is written in it
  return n.id;
}
// No title and no words, as far as can be told here: a locked note, one whose words aren't on this device and a linked one
// look empty too and aren't (a locked note went to Recently deleted when its tab was left).
export const wordless = (n) => !n.sealed && !n.thin && !n.link && !n.title?.trim() && !n.body?.trim();
// A new note nothing was written in yet: only on the page, neither kept on this device nor sent.
export const unwritten = (n) => !!n && !n.rev && !n.dirty && wordless(n);
// A note left without a word in it was never one.
export function dropEmpty(id) {
  handIn();
  const n = noteById(id);
  if (n && wordless(n)) deleteNote(id);
}
export function deleteNote(id) {
  const n = noteById(id);
  if (!n) return;
  if (!n.rev && !n.dirty) { notebook.notes = notebook.notes.filter((x) => x !== n); return; }
  // without a server there is nobody to tell: the note stays here, deleted, for Recently deleted (30 days)
  touchNote(n);
  // (unsent: written in here and locked before it was sent: those words go first, unsentWords)
  Object.assign(n, { gone: true, dirty: true, deleted: Date.now() }, n.dirty && n.sealed ? { unsent: true } : {});
  changed(n);
}
// (R) a linked note or folder (a file or folder that stays where it is, on a device or the server, shown in Notes):
// "Unlink" takes it out of Notes and never touches the file. It doesn't wait in Recently deleted, as nothing of it was
// Notes' own. A linked folder goes with the links inside it; anything of Notes' own inside is moved out first (NotesApp).
export async function unlinkNote(id) {
  const n = noteById(id);
  if (!n?.link) return;
  hideInLinked(n.folder, n.link.path);
  deleteNote(id);
  await forgetGone([{ id, kind: "note" }]);
}
export async function unlinkFolder(id) {
  const f = notebook.folders.find((x) => x.id === id);
  if (!f) return;
  if (f.link) hideInLinked(f.parent, f.link.path);
  const below = notebook.folders.filter((x) => !x.gone && x.link && isUnder(x.id, id));
  const ids = new Set([id, ...below.map((x) => x.id)]);
  const notes = notebook.notes.filter((n) => !n.gone && n.link && ids.has(n.folder));
  for (const n of notes) deleteNote(n.id);
  // the deepest first, so nothing is moved up into a folder that's about to go
  for (const x of below.sort((a, b) => depthOf(b.id) - depthOf(a.id))) deleteFolder(x.id);
  deleteFolder(id);
  await forgetGone([...notes.map((n) => ({ id: n.id, kind: "note" })), ...below.map((x) => ({ id: x.id, kind: "folder" })), { id, kind: "folder" }]);
}
// a file or folder unlinked from inside a linked folder stays out of it: the folder lists what's on the disk each time
// it's opened, and would bring it back (src/core/linked.js skips what's in link.hide)
function hideInLinked(folderId, p) {
  const up = notebook.folders.find((x) => x.id === folderId && !x.gone);
  if (!up?.link || !p) return;
  const hide = [...new Set([...(up.link.hide ?? []), p])].slice(-500);
  saveFolder(up.name, up.id, { link: { ...up.link, hide } });
}
const parentOfId = (id) => notebook.folders.find((x) => x.id === id)?.parent ?? null;
function isUnder(id, top) { for (let p = parentOfId(id), k = 0; p && k < 50; p = parentOfId(p), k++) if (p === top) return true; return false; }
function depthOf(id) { let d = 0; for (let p = parentOfId(id); p && d < 50; p = parentOfId(p)) d++; return d; }
async function forgetGone(items) {
  if (!noServer()) await push().catch(() => {});
  for (const it of items) await forgetTrash(it).catch(() => {});
}
// A note as it is, for the Undo of its deletion. One with a password of its own goes with its locked copy: after Notes locked
// again its words leave this copy too, and Undo brings the note back locked.
const undos = new Set(); // (only held weakly: each goes with the pop-up that has its Undo)
export function forUndo(n) {
  const f = formOf(n), was = plain(n), t = n.title ?? "", b = n.body ?? "";
  if (n.sealed || n.link || f.enc !== 2 || !f.key) return was;
  Object.assign(was, { enc: 2, rec: f.rec });
  if (!held(n)) { delete was.cipher; sealWith(f.key, JSON.stringify({ t, b }), n.id).then((c) => { was.cipher = c; }).catch(noted("A deleted note couldn't be locked for its Undo")); }
  undos.add(new WeakRef(was));
  return was;
}
// Such a copy, without its words when its password isn't given now
function shutCopy(was) {
  if (was.sealed || was.link || was.enc !== 2 || !was.cipher || ownKeys().some((k) => saltOf(recOf(k)) === saltOf(was.rec))) return was;
  return Object.assign(was, { sealed: true, unsent: true, pics: pictureIds(was.body), bks: bookIds(was.body), title: "", body: "", base: null });
}
export function undelete(n) {
  const have = notebook.notes.find((x) => x.id === n.id);
  // the server has let go of it: it goes there as a new one
  if (have) { touchNote(have); Object.assign(have, { gone: false, dirty: true }); delete have.deleted; changed(have); }
  else { const back = { ...shutCopy({ ...n }), gone: false, dirty: true, rev: 0, base: null }; notebook.notes.push(back); changed(notebook.notes.at(-1)); }
}

const keepFolder = (f) => (writes = writes.then(() => db.put("folders", plain(f))).then(() => tell({ folder: f.id })).catch(() => { notebook.state = "failed"; }));
// Folders change (fn: moved, deleted, their lock changed): the notes whose lock is another one then go to the server again,
// locked the new way (N-61). One that isn't open now stays locked as it is, with the record of its password (rec), and
// opens with that.
function relocking(fn) {
  const was = new Map();
  for (const n of notebook.notes) if (!n.link && !unwritten(n)) { if (n.sealed && n.enc === 2 && !n.rec) n.rec = lockOf(n).rec ?? null; was.set(n, formOf(n).tag); }
  const got = fn();
  for (const [n, tag] of was) {
    if (n.sealed) { if (n.enc === 2) keep(n); continue; }
    if (n.gone || formOf(n).tag === tag) continue;
    touchNote(n);
    if (!n.thin) Object.assign(n, { dirty: true, reform: true }); // (reform: its lock was changed here, so it's sent so, also over a newer copy)
    keep(n);
  }
  if (was.size && notebook.notes.some((n) => n.dirty)) later(100);
  relockHere();
  return got;
}
// A new folder, or a change to one: { name, parent, set, lock }. A subfolder's folder must be a top one (one level).
/** @param {string} [id] @param {Record<string, any>} [more] */
export function saveFolder(name, id = crypto.randomUUID(), more = {}) {
  let f = notebook.folders.find((x) => x.id === id);
  if (!f && name == null) return null; // (a change to one that was deleted on another device meanwhile)
  const parentOk = (p) => p && canNest(notebook.folders, id, p);
  if ("parent" in more) more.parent = parentOk(more.parent) ? more.parent : null;
  // this device's own settings stay here; only encryption and the lock go with the folder (core/deviceSets.js)
  if ("set" in more) {
    const mine = deviceOnly(more.set);
    if (Object.keys(mine).length) dev.folders[id] = mine; else delete dev.folders[id];
    more.set = { ...deviceOnly(f?.set), ...withoutDevice(more.set) };
    if (f && Object.keys(more).every((k) => JSON.stringify(f[k] ?? null) === JSON.stringify(more[k] ?? null)) && (name == null || name === f.name)) { rekeep(); return id; }
  }
  if (f) {
    const now = { name: name ?? f.name, ...more, dirty: true }, was = covered(id);
    if (("parent" in more && more.parent !== (f.parent ?? null)) || "set" in more || "lock" in more) relocking(() => Object.assign(f, now)); else Object.assign(f, now);
    if (was.length || isAllowed("f:" + id)) allow("f:" + id, was.some((x) => !encOf({ folder: x, set: {} })) || (isAllowed("f:" + id) && !covered(id).length));
  }
  else { notebook.folders.push({ id, name, parent: null, set: {}, ...more, dirty: true }); f = notebook.folders.at(-1); }
  keepFolder(f);
  if (!noServer()) mark(UNSENT, "1");
  later(100);
  if ("set" in more || "parent" in more) rekeep();
  return id;
}
// A folder's or the account's "Keep offline" changed: each note is kept here, or let go of, again.
// (only the notes whose kept form changes: a folder renamed on another device rewrote every note here, P-M5)
function rekeep() { for (const n of notebook.notes) if (!n.gone && keptAs.get(n.id) !== (thinHere(n) ? "thin" : "full")) keep(n); }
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
let vaultSaves = 0; // (a notebook asked for while this was saved says nothing about the record: pull)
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

// The folder goes. Its subfolders move up to the top; its notes stay, in the folder it was in (or in none). The server
// does the same with its copies.
export function deleteFolder(id) {
  const f = notebook.folders.find((x) => x.id === id);
  if (!f) return;
  const up = f.parent ?? null;
  allow("f:" + id);
  relocking(() => dropFolder(f, id, up));
  if (noServer()) return;
  mark(UNSENT, "1");
  keepFolder(f);
  later(100);
}
function dropFolder(f, id, up) {
  const movedUp = { folders: notebook.folders.filter((c) => c.parent === id).map((c) => c.id), notes: notebook.notes.filter((n) => n.folder === id && !n.gone).map((n) => n.id) };
  for (const c of notebook.folders) if (c.parent === id) { c.parent = up; keepFolder(c); }
  for (const n of notebook.notes) if (n.folder === id) { touchNote(n); n.folder = up; if (n.base) n.base.folder = up; keep(n); }
  Object.assign(f, { gone: true, dirty: true });
  if (noServer()) {
    const was = localTrash(); was.unshift({ id, name: f.name, parent: up, set: f.set ?? {}, lock: f.lock ?? null, link: f.link ?? null, order: f.order ?? null, recs: f.recs ?? [], deleted: Date.now(), folders: notebook.folders.filter((c) => c.parent === up && movedUp.folders.includes(c.id)).map((c) => c.id), notes: movedUp.notes });
    localStorage.setItem(TRASH_FOLDERS, JSON.stringify(was.filter((x) => Date.now() - x.deleted <= KEEP_DELETED).slice(0, 200))); notebook.folders = notebook.folders.filter((x) => x !== f); writes = writes.then(() => db.remove("folders", id)).then(() => tell({ folder: id })).catch(noted("Something deleted couldn't be cleared from this device"));
  }
}

// Undo of a folder's deletion (Flatten): the same folder comes back. A deletion already sent is taken back on the
// server first (it waits in Recently deleted, and the server refuses to have it made again), then here. was: a copy of
// the folder from before it was deleted. Throws when the server has the deletion and can't be asked.
export async function reviveFolder(was) {
  const find = () => notebook.folders.find((f) => f.id === was.id);
  if (noServer()) localStorage.setItem(TRASH_FOLDERS, JSON.stringify(localTrash().filter((x) => x.id !== was.id)));
  else {
    // a round under way may be sending the deletion: it finishes first
    while (running) await running.catch(() => {});
    const waiting = find();
    // (taken out meanwhile, so no round sends the deletion while the server is asked)
    if (waiting?.gone) notebook.folders = notebook.folders.filter((f) => f !== waiting);
    try { await call("notebook/trash/restore", { method: "POST", body: { id: was.id, kind: "folder", from: page } }); }
    // (404: the server never had the deletion. Still waiting here: it may well not have, and is told again either way)
    catch (e) { if (e.status !== 404 && !waiting) throw e; }
  }
  const have = find(), back = { ...was, gone: false, dirty: !noServer() };
  if (have) Object.assign(have, back); else notebook.folders.push(back);
  keepFolder(find());
  if (!noServer()) { mark(UNSENT, "1"); later(100); }
  rekeep();
}

// Undo of deleting a folder with what is in it: the folders come back (given outermost first), then each note in its
// folder. false: a folder couldn't be put back (reviveFolder), and so none inside it; the notes come back all the same.
export async function reviveDeleted(folders, notes) {
  const left = new Set(); // (a folder whose parent stayed deleted would be inside nothing)
  for (const f of folders) if (left.has(f.parent)) left.add(f.id); else await reviveFolder(f).catch(() => left.add(f.id));
  for (const n of notes) {
    undelete(n);
    if (!notebook.folders.some((f) => f.id === n.folder && !f.gone)) continue;
    const x = noteById(n.id);
    // (one still shut under a password of its own goes back as it is, locked)
    if (x?.sealed) { touchNote(x); relocking(() => Object.assign(x, { folder: n.folder, dirty: true })); changed(x); }
    else editNote(n.id, { folder: n.folder }, { touch: false });
  }
  return !left.size;
}

// ---- (R) Where imported and linked notes go when no folder was chosen: a folder "Imported" and one "Linked", made when
// first needed. Each has a known id (not a random one), so two devices that make it while offline make the same folder,
// and it's found again under another name or inside another folder. A top folder with that name already there is used
// as it is. Deleted, it stays in Recently deleted, and the next import makes a new one, with the next id. ----
const ARRIVALS = { import: { name: "Imported", no: 1 }, link: { name: "Linked", no: 2 } };
const arrivalId = (kind, k) => `00000000-0000-4000-8000-0000000${ARRIVALS[kind].no}${k.toString(16).padStart(4, "0")}`;
const isArrival = (kind, id) => id.slice(0, 32) === arrivalId(kind, 0).slice(0, 32);
// The one in use, in a list of folders: by its name at the top first, else by its id
function arrivalIn(list, kind) {
  const live = list.filter((f) => !f.gone && !f.link), own = (f) => isArrival(kind, f.id);
  const named = live.filter((f) => !f.parent && f.name.trim().toLowerCase() === ARRIVALS[kind].name.toLowerCase());
  const first = (l) => l.sort((a, b) => +own(b) - +own(a) || (a.id < b.id ? -1 : 1))[0];
  return first(named) ?? first(live.filter(own)) ?? null;
}
export const arrivalFolder = (kind) => arrivalIn(notebook.folders, kind);
export const arrivalName = (kind) => arrivalFolder(kind)?.name ?? ARRIVALS[kind].name;
export function makeArrival(kind) {
  const have = arrivalFolder(kind);
  if (have) return have.id;
  const used = new Set([...notebook.folders, ...(noServer() ? localTrash() : [])].map((f) => f.id));
  let k = 0;
  while (used.has(arrivalId(kind, k))) k++;
  // fresh: not checked against the server yet (settleArrivals)
  return saveFolder(ARRIVALS[kind].name, arrivalId(kind, k), { fresh: true });
}
// A folder given as it is, or as a function that gives it once something really goes in it (core/arrive.js)
export const placeOf = (folder) => (typeof folder === "function" ? folder() : folder);
// What's in a folder goes to another one (the same folder, as the server knows it)
function rehome(from, to) {
  if (from === to) return;
  for (const n of notebook.notes) if (n.folder === from) { n.folder = to; n.dirty = true; keep(n); }
  for (const c of notebook.folders) if (c.parent === from) { c.parent = to; c.dirty = true; keepFolder(c); }
  if (vault.own.has(from)) vault.own = new Map([...vault.own].map(([o, key]) => [o === from ? to : o, key]));
  if (dev.folders[from]) { dev.folders[to] ??= dev.folders[from]; delete dev.folders[from]; }
}
// Before a fresh one is sent: the server may have it already (from another device), renamed, locked or with settings of
// its own, which a plain new folder must not write over. Then that one is used. What was changed on this one here
// (a name, a lock) is kept on top. One that waits in the server's Recently deleted stays there: this one takes the next id.
async function settleArrivals() {
  const fresh = notebook.folders.filter((f) => f.fresh && !f.gone);
  if (!fresh.length) return;
  const there = await Promise.all((await call("notebook")).folders.map(async (f) => ({ id: f.id, ...(await folderAsHere(f)) })));
  const deleted = new Set(((await call("notebook/trash").catch(() => null))?.folders ?? []).map((f) => f.id));
  for (const f of fresh) {
    const kind = Object.keys(ARRIVALS).find((k) => isArrival(k, f.id)), was = f.id;
    const own = withoutDevice(f.set ?? {}), named = f.name !== ARRIVALS[kind].name;
    const touched = named || !!f.parent || !!f.lock || Number.isFinite(f.order) || Object.keys(own).length > 0;
    let k = parseInt(f.id.slice(32), 16);
    while (deleted.has(arrivalId(kind, k)) || notebook.folders.some((x) => x !== f && x.id === arrivalId(kind, k) && x.gone)) k++;
    const id = arrivalId(kind, k), same = touched ? there.find((x) => x.id === id) : arrivalIn(there, kind);
    const to = same?.id ?? id, here = notebook.folders.find((x) => x !== f && x.id === to);
    rehome(was, to);
    if (here) notebook.folders = notebook.folders.filter((x) => x.id !== was); // (read from the server before)
    else {
      if (same) {
        if (same.lock && f.lock) vault.own = new Map([...vault.own].filter(([o]) => o !== to)); // the server's password holds
        const { old: _old, ...kept } = same;
        Object.assign(f, kept, touched ? { ...(named ? { name: f.name, sealedName: null } : {}), parent: f.parent ?? same.parent, order: f.order ?? same.order,
          set: { ...same.set, ...own, ...(same.lock ? { lock: same.set.lock } : {}) }, lock: same.lock ?? f.lock ?? null } : {}, { dirty: touched });
      }
      f.id = to;
      if (!f.dirty) delete f.fresh; // (the server's, as it is; one that goes there stays fresh until it's sent: push)
      keepFolder(notebook.folders.find((x) => x.id === to));
    }
    if (to !== was) writes = writes.then(() => db.remove("folders", was)).catch(noted("Something deleted couldn't be cleared from this device"));
  }
  rekeep();
}

// ---- (R) Templates: the notes in a top folder named Templates. A new note can start from one; a folder (or Settings)
// can choose the one its new notes start from (this device's own, like every setting). {{date}}, {{time}},
// {{weekday}} and {{title}} are filled in. ----
export const templatesFolder = () => notebook.folders.find((f) => !f.gone && !f.parent && f.name.trim().toLowerCase() === "templates") ?? null;
export const templateNotes = () => { const f = templatesFolder(); return f ? notebook.notes.filter((n) => !n.gone && n.folder === f.id && !n.sealed && !n.thin).sort((a, z) => (a.title || "").localeCompare(z.title || "")) : []; };
const pad = (v) => String(v).padStart(2, "0");
export const todayName = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function fillTemplate(text, { title = "" } = {}) {
  const d = new Date();
  const vals = { date: todayName(d), time: clockOf(d), weekday: d.toLocaleDateString(undefined, { weekday: "long" }), title };
  return String(text ?? "").replace(/\{\{\s*(date|time|weekday|title)\s*\}\}/gi, (m, k) => vals[k.toLowerCase()] ?? m);
}
// A new note from a template, in this folder: the template's kind, title (without the word "template") and text
export function noteFromTemplate(t, folder = null) {
  const id = newNote({ type: t.type, folder });
  // (review) a note from a template starts with no title (its box says "Title"), unless the template's title is a
  // pattern to fill in, like {{date}}: then it's filled in
  const raw = String(t.title ?? "");
  const title = /\{\{[^}]+\}\}/.test(raw) ? fillTemplate(raw.replace(/\s*\btemplate\b\s*/i, " ").trim()) : "";
  editNote(id, { title, body: fillTemplate(t.body, { title }) });
  return id;
}
// A note saved as a template: a copy in the Templates folder (made if there's none yet)
export function saveAsTemplate(n) {
  const f = templatesFolder()?.id ?? saveFolder("Templates");
  const id = newNote({ type: n.type, folder: f });
  editNote(id, { title: n.title || "Template", body: n.body });
  return id;
}

// ---- (R) Recently deleted: deleted notes and folders wait 30 days and can be put back (the server keeps them; without
// a server, this device does) ----
export const KEEP_DELETED = 30 * 86_400_000;
// ---- (R, Round B) Version history: a note's earlier versions. With a server it keeps them (one per sitting, the note as
// it was before a save that comes a sitting later: server/notebook.js); on a phone's own account this device does the
// same. A locked note's versions are read here with its key, as the note is.
export const SESSION = 10 * 60_000;
const KEEP_HERE = 30;
function keepVersionHere(n) {
  if (!n.created || Date.now() - (n.at ?? 0) < SESSION || (!n.title?.trim() && !String(n.body ?? "").trim())) return;
  const v = { id: `${n.id}:${n.at}`, note: n.id, at: n.at, by: n.by?.edited ?? null, title: n.title ?? "", body: n.body ?? "", type: n.type, enc: 0, size: String(n.body ?? "").length }, f = versionForm(n);
  writes = writes.then(async () => {
    await db.put("versions", await lockVersion(v, f));
    const mine = (await db.all("versions")).filter((x) => x.note === n.id).sort((a, z) => z.at - a.at);
    for (const x of mine.slice(KEEP_HERE)) await db.remove("versions", x.id);
  }).catch(noted("A version of a note couldn't be kept on this device"));
}
// How this device keeps a note's earlier versions: as the note itself, so one with a password of its own (or kept locked
// here: atRest) has no readable version either
function versionForm(n) {
  if (n.sealed) return n.rest ? { enc: 1, key: vault.key } : { enc: n.enc ?? 0, rec: n.rec, key: n.enc === 2 ? ownKeys().find((k) => recOf(k) && saltOf(recOf(k)) === saltOf(n.rec)) ?? null : vault.key };
  const f = formOf(n);
  return f.enc === 2 ? f : atRest(n) ? { enc: 1, key: vault.key } : { enc: 0, key: null };
}
// (pics: what it shows, which can't be read from it any more: dropPictures)
const lockVersion = async (v, f) => (f.enc && f.key ? { ...v, title: "", body: await sealWith(f.key, JSON.stringify({ t: v.title, b: v.body }), v.note), enc: f.enc, lock: f.enc === 2 ? f.rec : null, pics: pictureIds(v.body) } : { ...v, enc: 0, lock: null });
// A lock changed, or its password was given: the versions kept here follow (with a server they are there: relockVersions)
function relockHere() {
  if (!db || !noServer()) return writes;
  return (writes = writes.then(async () => {
    const notes = new Map(toRaw(notebook.notes).map((n) => [n.id, n]));
    for (const v of await db.all("versions")) {
      const n = v.id.startsWith(TYPED) ? null : notes.get(v.note), f = n && versionForm(n);
      if (!f || (f.enc && !f.key) || ((v.enc ?? 0) === f.enc && (f.enc !== 2 || saltOf(v.lock) === saltOf(f.rec)))) continue;
      const got = v.enc ? await unsealed({ id: v.note, enc: v.enc, cipher: v.body, folder: null, set: {} }) : v;
      if (got) await db.put("versions", await lockVersion({ ...v, title: got.title ?? "", body: got.body ?? "" }, f));
    }
  }).catch(noted("A note's earlier versions couldn't be locked as the note is")));
}
// A note gone for good from a device without a server: its versions go with it
const dropVersions = (gone) => { writes = writes.then(async () => { for (const v of await db.all("versions")) if (!v.id.startsWith(TYPED) && gone(v.note)) await db.remove("versions", v.id); }).catch(noted("Something deleted couldn't be cleared from this device")); return writes; };
export async function versionList(n) {
  if (noServer()) return (await db.all("versions").catch(() => [])).filter((x) => x.note === n.id).sort((a, z) => z.at - a.at).map(({ body, ...v }) => v);
  if (n.dirty) await push().catch(() => {});
  return (await call(`notebook/versions?id=${n.id}`)).versions ?? [];
}
// A version's words. One from a list the server had to make again (its own was lost) may say the other kind of lock: the
// server can't tell them apart, so both are tried.
const versionWords = async (v) => (await unsealed(v)) ?? (await unsealed({ ...v, enc: v.enc === 2 ? 1 : 2 }));
// One version with its words: { title, body, type } or { shut: true } when this device has no key for it
export async function versionOf(n, at) {
  const v = noServer() ? await db.get("versions", `${n.id}:${at}`) : await call(`notebook/version?id=${n.id}&at=${at}`);
  if (!v) throw new Error("gone");
  if (!v.enc) return { title: v.title ?? "", body: v.body ?? "", type: v.type ?? n.type, at: v.at, by: v.by };
  const open = await versionWords({ ...n, enc: v.enc, cipher: v.body, body: v.body });
  return open ? { ...open, type: v.type ?? n.type, at: v.at, by: v.by } : { shut: true, at: v.at, by: v.by, type: v.type, enc: v.enc, rec: v.lock ?? null, id: n.id, cipher: v.body };
}
// Back to an earlier version: it becomes the note's words (what was there becomes a version itself, as any change).
// With a server the versions are there, so words it doesn't have yet go first; false: they couldn't, and nothing changes
// (put over them, they'd be in no version). Ones it never takes (too long) go in a note of their own beside it.
export async function restoreVersion(n, v) {
  handIn();
  const unsent = () => n.dirty && !n.link && newWords(n);
  for (let k = 0; k < 3 && !noServer() && unsent() && !n.stuck; k++) { await syncNotebook(); handIn(); }
  if (!noteById(n.id) || n.sealed) return false;
  if (!noServer() && unsent()) {
    if (!n.stuck) return false;
    aside(n, { ...copyOf(n), title: `${nameOf(n)} (before going back)`.slice(0, 200), pinned: false }, { at: n.at });
  }
  if (noServer()) keepVersionHere({ ...n, at: Math.min(n.at, Date.now() - SESSION - 1) });
  else n.keepWas = true;
  // (a linked note's versions are only its name's: its words are in its file, which stays as it is)
  editNote(n.id, { title: v.title, ...(n.link ? {} : { body: v.body }), ...(v.type && v.type !== n.type ? { type: v.type } : {}) });
  return true;
}
const TRASH_FOLDERS = "notes:trash-folders";
const localTrash = () => { try { return JSON.parse(localStorage.getItem(TRASH_FOLDERS) ?? "[]").filter((x) => Date.now() - x.deleted <= KEEP_DELETED); } catch { return []; } };
const startOf = (n) => String(n.body ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
// What a deleted item's encrypted parts say, opened with the keys this device has: its title and first line, and the
// name of the folder it was in (common-sense audit CS-3: Recently deleted showed "Locked note" on an unlocked device)
async function openTrashNote(n) {
  const out = { ...n };
  if (n.folderNameEnc && n.folderName) out.folderName = (await folderName({ enc: 1, name: n.folderName })).name;
  if (n.enc) {
    let cipher = n.cipher;
    if (cipher == null && (await allKeys(notebook.vault)).length) cipher = (await call(`notebook/trash/note?id=${encodeURIComponent(n.id)}`).catch(() => null))?.cipher ?? null;
    const got = cipher ? await unsealed({ id: n.id, enc: n.enc, cipher, folder: n.folder ?? null, set: n.set ?? {}, lock: n.lock ?? null }) : null;
    if (got) Object.assign(out, { enc: 0, title: got.title, start: startOf({ body: got.body }), body: got.body });
    else if (n.enc === 2) out.rec = n.lock ?? null; // (which password opens it)
  }
  delete out.cipher; delete out.set; delete out.lock; delete out.folderNameEnc;
  return out;
}
// A deleted note the server has no room for (too long, or too many notes) waits in Recently deleted on this device only;
// so does one whose newest words can't be sent before the Notes password is given.
const waitsHere = () => notebook.notes.filter((n) => n.gone && !n.forget && (n.stuck || waitsKey(n)));
export async function trashList() {
  if (noServer()) {
    const notes = notebook.notes.filter((n) => n.gone).map((n) => ({ id: n.id, title: n.title, type: n.type, enc: 0, folder: n.folder, folderName: notebook.folders.find((f) => f.id === n.folder)?.name ?? null, deleted: n.deleted ?? n.at, start: startOf(n) }));
    return { notes: notes.sort((a, z) => z.deleted - a.deleted), folders: localTrash().map((f) => ({ ...f, notes: f.notes.length, folders: f.folders.length })) };
  }
  // a note deleted a moment ago may not have reached the server yet: send what's waiting first, so it's in the list
  if (notebook.notes.some((n) => n.gone && n.dirty) || notebook.folders.some((f) => f.gone && f.dirty)) await push().catch(() => {});
  const list = await call("notebook/trash");
  const notes = [];
  const here = waitsHere();
  for (const n of here) notes.push({ id: n.id, title: n.title, type: n.type, enc: n.sealed ? n.enc || 1 : 0, folder: n.folder, folderName: notebook.folders.find((f) => f.id === n.folder)?.name ?? null, deleted: n.deleted ?? n.at, start: startOf(n) });
  for (const n of list.notes ?? []) if (!here.some((x) => x.id === n.id)) notes.push(await openTrashNote(n));
  if (here.length) notes.sort((a, z) => z.deleted - a.deleted);
  const folders = [];
  for (const f of list.folders ?? []) folders.push(f.enc ? { ...f, ...(await folderName(f)), sealedName: undefined, enc: undefined } : f);
  return { ...list, notes, folders };
}
// (security audit M-7) Notes that were in Recently deleted when encryption was turned on wait there as they were: the
// device with the key encrypts them where they wait (their pictures too), once a visit, and again after a change of
// lock or encryption. Their readable versions go with it (server/notebook.js).
let trashSealed = false, trashDone = false;
async function sealTrash() {
  if (trashSealed || askedOff() || !(await allKeys(notebook.vault)).length || noServer() || !notebook.caps.includes("trash-seal")) return;
  trashSealed = true; trashDone = false;
  const { notes = [] } = await call("notebook/trash");
  for (const n of notes) {
    const folder = notebook.folders.some((f) => f.id === n.folder && !f.gone) ? n.folder : null;
    const here = !n.folder || !!folder, want = formOf({ id: n.id, folder, set: n.set ?? {}, lock: n.set?.lock === "own" ? n.lock ?? null : null });
    // (one locked with the notes' key or a password of its own, and its folder's lock or encryption is another one now:
    // locked again that way, or readable again. Not when its folder is gone: it comes back as it went, M-6, N-65, N-71)
    if (n.enc) {
      const same = n.enc === want.enc && (n.enc === 1 || saltOf(n.lock) === saltOf(want.rec));
      if ((n.enc === 2 && same) || (want.enc && !want.key) || (!here && want.enc !== n.enc && notebook.vault && !notebook.off)) continue;
      if (!here && n.enc === 2) continue;
      const cipher = n.cipher ?? (await call(`notebook/trash/note?id=${encodeURIComponent(n.id)}`).catch(() => null))?.cipher;
      const got = cipher ? await unsealed({ id: n.id, enc: n.enc, cipher, folder, set: n.set ?? {}, lock: n.lock ?? null }) : null;
      if (!got || (same && !got.old)) continue;
      const name = n.folderNameEnc && n.folderName ? await openNotesText(notebook.vault, n.folderName).catch(() => null) : null;
      const text = JSON.stringify({ t: got.title, b: got.body }), body = want.key ? await sealWith(want.key, text, n.id) : got.body;
      const folderName = name ? { folderName: vault.key && notebook.vault && !notebook.off ? await sealWith(vault.key, name.text) : name.text } : {};
      if (!notebook.caps.includes("relock")) { if (n.enc === 1 && want.enc === 1) await call("notebook/trash/seal", { method: "POST", body: { id: n.id, body, rekey: true, ...folderName, from: page } }); continue; }
      await relockVersions(n.id, want);
      owe([...pictureIds(got.body), ...bookIds(got.body)], want);
      await giveFiles(await call("notebook/trash/seal", { method: "POST", body: { id: n.id, relock: true, enc: want.enc, lock: want.rec, title: got.title, body, pictures: pictureIds(got.body), books: bookIds(got.body), ...folderName, from: page } }), want, bookOf(got.body));
      continue;
    }
    if (want.enc !== 1 || !vault.key) continue;
    const { title = "", body = "" } = await call(`notebook/trash/note?id=${encodeURIComponent(n.id)}`), pics = pictureIds(body);
    if (!hasForms()) for (const id of pics) await sendPicture(id, want);
    const name = n.folderName && !n.folderNameEnc && notebook.caps.includes("folder-names") ? await sealWith(vault.key, n.folderName) : undefined;
    await relockVersions(n.id, want); // (its versions too, before the readable ones go: review of hard1)
    await giveFiles(await call("notebook/trash/seal", { method: "POST", body: { id: n.id, body: await sealWith(vault.key, JSON.stringify({ t: title, b: body }), n.id), pictures: pics, ...(name ? { folderName: name } : {}), from: page } }), want, bookOf(body));
  }
  trashDone = true;
}
// ---- (security audit M-6) a new key for the notes, after the Notes password changed ----
// Everything locked with the notes' key goes to the server again with the new one: the notes kept here (sent again),
// encrypted folders' names, their pictures, and Recently deleted. Notes not kept here, and anything another device
// sends later with the earlier key, are found as they're read (unsealed: old) and sent again the same way. Nothing is
// lost if it stops halfway: the earlier keys stay in the vault's record, so every copy opens with one of them; the
// mark below (with the key's generation) starts the pass again at the next start, and the notes it marked stay marked
// (kept on this device as waiting to be sent). Older versions keep the key they had (they open with the earlier key).
const REKEY = () => "notes:rekey:" + (db?.name ?? "");
export const markRekey = (gen) => mark(REKEY(), String(gen));
let rekeying = null;
export function resumeRekey() {
  const want = Number(localStorage.getItem(REKEY()) ?? NaN);
  if (!Number.isFinite(want) || !vault.key || !notebook.vault || rekeying) return rekeying;
  // (the new record never reached the server: nothing to do, the old key is still the key)
  if ((notebook.vault.gen ?? 0) < want) { if (!noServer()) localStorage.removeItem(REKEY()); return null; }
  return (rekeying = rekeyNotes().catch(noted("The notes couldn't all be locked with the new key yet (tried again later)")).finally(() => { rekeying = null; }));
}
async function rekeyNotes() {
  let n0 = 0;
  for (const n of notebook.notes) if (!n.gone && !n.sealed && !n.thin && !n.link && n.rev && encOf(n) === 1) { if (!hasForms()) n.redo = true; if (!n.dirty) { n.dirty = true; n0++; } keep(n); } // (redo: its files too; a newer server asks for them)
  for (const n of notebook.notes) if (!n.gone && !n.sealed && atRest(n)) keep(n); // (locked here again with the new key)
  for (const f of notebook.folders) if (!f.gone && f.enc && !f.sealedName && !f.dirty) { f.dirty = true; keepFolder(f); n0++; }
  trashSealed = false;
  await writes;
  if (n0) { notebook.state = "saving"; later(100); }
  if (noServer()) { localStorage.removeItem(REKEY()); return; }
  // versions too, of the notes and of Recently deleted's (review of hard1: the earlier keys go in time, the history stays)
  const ids = notebook.notes.filter((n) => !n.gone && !n.link && n.rev && encOf(n) === 1).map((n) => n.id);
  if (notebook.caps.includes("version-seal")) for (const t of (await call("notebook/trash").catch(() => null))?.notes ?? []) if (t.enc === 1) ids.push(t.id);
  for (const id of ids) await sealVersions(id);
  // (the pass is done: the notes it marked are kept as waiting to be sent; a stop before here starts it again)
  localStorage.removeItem(REKEY());
}
// (review of hard1, N-65, N-70, N-71) A note's versions on the server, kept there the way the note is now (f: formOf):
// before the note itself goes encrypted, so turning encryption on keeps its history, and after its lock changed. One that
// none of the keys here opens stays as it is, with the record of its password. Done again, it changes nothing.
const canRelock = () => notebook.caps.includes("relock");
async function relockVersions(id, f) {
  if (noServer() || (f.enc && !f.key) || !(canRelock() || (f.enc === 1 && notebook.caps.includes("version-seal")))) return;
  const gone = (e) => { if (e.status === 404) return null; throw e; };
  for (const v of (await call(`notebook/versions?id=${id}`).catch(gone))?.versions ?? []) {
    if ((!f.enc && !v.enc) || (v.enc === 2 && (!canRelock() || (f.enc === 2 && saltOf(v.lock) === saltOf(f.rec))))) continue;
    const got = await call(`notebook/version?id=${id}&at=${v.at}`).catch(gone);
    if (!got) continue;
    const words = got.enc ? await versionWords({ id, enc: got.enc, cipher: got.body, folder: null, set: {} }) : { title: got.title ?? "", body: got.body ?? "" };
    if (!words || (got.enc === 1 && f.enc === 1 && !("old" in words && words.old))) continue;
    const body = f.key ? await sealWith(f.key, JSON.stringify({ t: words.title, b: words.body }), id) : words.body;
    owe([...pictureIds(words.body), ...bookIds(words.body)], f);
    await giveFiles(await call("notebook/version/seal", { method: "POST", body: { id, at: v.at, body, ...(canRelock() ? { relock: true, enc: f.enc, lock: f.rec, title: words.title, pictures: pictureIds(words.body), books: bookIds(words.body) } : {}), from: page } }), f, bookOf(words.body));
  }
}
const notesForm = () => ({ enc: 1, key: vault.key, rec: null, tag: "1" });
const sealVersions = (id) => relockVersions(id, notesForm());
// A note that went to the server under another lock than before (redo): its versions follow.
// Each opens with the keys it had until it's done (so do its files: giveFiles), and the mark stays on the note, so a stop halfway is
// finished at the next start.
const redone = new Set(); // (on a server that can't keep them another way: once a visit)
async function relockRest() {
  if (noServer()) return;
  for (const n of notebook.notes.filter((x) => x.redo && !x.dirty && !x.gone && !x.sealed && !x.thin && !x.link && x.rev && (canRelock() || !redone.has(x.id)))) {
    const f = formOf(n);
    if (f.enc && !f.key) continue;
    await relockVersions(n.id, f);
    // (a newer server says which of them it still lacks. One that can't be had here yet, as it's only there under a lock that
    // isn't open here: it goes once that password is given, giveNeeds)
    const give = async (id, send) => { const k = `${id} ${f.tag}`; if ((!hasForms() || lacking.has(k)) && (await send())) lacking.delete(k); };
    for (const id of pictureIds(n.body)) await give(id, () => sendPicture(id, f));
    const book = bookOf(n.body);
    if (book && book.file in bookState.sending) continue; // (on its way now: the notes don't wait for it, sendBook)
    if (book) await give(book.file, () => giveBook(book, f));
    if (!canRelock()) { redone.add(n.id); continue; }
    if (!n.dirty && formOf(n).tag === f.tag) { delete n.redo; keep(n); }
  }
}
// (had: it was on the server before. A note kept by an earlier version of Notes doesn't say how it was locked there: taken as
// changed, so its history and files are looked at once)
const formNow = (n, tag, had) => { if (had && n.form !== tag) n.redo = true; n.form = tag; };
// ---- turning the Notes password off (N-65) ----
// Everything goes back to the server readable while the key is still there, and only then does the vault's record go. The
// record says it's going off (off), so it can stop anywhere: this device, or another that has the key, finishes it at its
// next sync, and until then the password still opens what is left.
export async function finishOff() {
  if (!notebook.off || !vault.key) return !notebook.vault;
  const left = (x) => !x.gone && !x.link && !x.dirty && !x.sealed && !x.thin && x.enc === 1;
  if (notebook.notes.some(left) || notebook.folders.some((f) => !f.gone && !f.dirty && !f.sealedName && f.enc)) relocked(left);
  await writes;
  if (notebook.state === "failed") return false;
  if (!noServer()) {
    if (notebook.notes.some((n) => !n.gone && !n.link && !n.stuck && (n.rest || (n.dirty && !blocked.has(n.id)) || (n.redo && !n.sealed))) || notebook.folders.some((f) => !f.gone && (f.enc || (f.dirty && !f.stuck)))) return false;
    if (!trashDone) return false; // (what no key here opens stays locked, and the server keeps the record of its password)
  } else { if (notebook.notes.some((n) => n.rest)) return false; await relockHere(); }
  await saveVault(null, notebook.vault.check);
  return true;
}

// (R) a deleted note's words (Recently deleted's preview); a folder's: what was in it, by name (they stay where they are)
export async function trashNote(item) {
  if (noServer()) { const n = notebook.notes.find((x) => x.id === item.id); return { id: item.id, title: n?.title, type: n?.type, enc: 0, body: n?.body ?? "" }; }
  const here = waitsHere().find((x) => x.id === item.id);
  if (here) return { id: here.id, title: here.title, type: here.type, enc: here.sealed ? here.enc || 1 : 0, body: here.body };
  const n = await call(`notebook/trash/note?id=${encodeURIComponent(item.id)}`);
  return n.enc ? openTrashNote(n) : n;
}
export function trashFolderKids(item) {
  const rec = noServer() ? localTrash().find((x) => x.id === item.id) : { folders: item.folderIds, notes: item.noteIds };
  return { folders: (rec?.folders ?? []).map((id) => notebook.folders.find((f) => f.id === id)).filter(Boolean).map((f) => ({ id: f.id, name: f.name })),
    notes: (rec?.notes ?? []).map((id) => notebook.notes.find((n) => n.id === id)).filter(Boolean).map((n) => ({ id: n.id, title: n.title })) };
}
export async function restoreTrash(item) {
  if (noServer()) {
    if (item.kind === "folder") {
      const rec = localTrash().find((x) => x.id === item.id); if (!rec) return;
      const parent = rec.parent && notebook.folders.some((f) => f.id === rec.parent && !f.gone) ? rec.parent : null;
      notebook.folders.push({ id: rec.id, name: rec.name, parent, set: rec.set ?? {}, lock: rec.lock ?? null, link: rec.link ?? null, order: rec.order ?? null, recs: rec.recs ?? [], dirty: false }); keepFolder(notebook.folders.at(-1));
      relocking(() => {
      for (const c of notebook.folders) if (rec.folders.includes(c.id) && (c.parent ?? null) === parent) { c.parent = rec.id; keepFolder(c); }
      for (const n of notebook.notes) if (rec.notes.includes(n.id) && (n.folder ?? null) === parent) { touchNote(n); n.folder = rec.id; keep(n); }
      });
      localStorage.setItem(TRASH_FOLDERS, JSON.stringify(localTrash().filter((x) => x.id !== rec.id)));
    } else {
      const n = notebook.notes.find((x) => x.id === item.id && x.gone); if (!n) return;
      touchNote(n);
      Object.assign(n, { gone: false, folder: n.folder && notebook.folders.some((f) => f.id === n.folder) ? n.folder : null }); delete n.deleted; keep(n);
    }
    return;
  }
  const here = item.kind === "folder" ? null : waitsHere().find((x) => x.id === item.id);
  if (here) { Object.assign(here, { gone: false, stuck: undefined, unsent: undefined }); delete here.deleted; keep(here); return syncNotebook(); }
  await call("notebook/trash/restore", { method: "POST", body: { id: item.id, kind: item.kind, from: page } });
  await syncNotebook();
}
export async function forgetTrash(item) {
  if (noServer()) {
    const going = new Set(notebook.notes.filter((x) => x.gone && (item === "all" || (item.kind !== "folder" && x.id === item.id))).map((x) => x.id));
    if (going.size) dropVersions((id) => going.has(id));
    if (item === "all") { for (const n of notebook.notes.filter((x) => x.gone)) db.remove("notes", n.id).catch(noted("Something deleted couldn't be cleared from this device")); notebook.notes = notebook.notes.filter((x) => !x.gone); localStorage.removeItem(TRASH_FOLDERS); return; }
    if (item.kind === "folder") localStorage.setItem(TRASH_FOLDERS, JSON.stringify(localTrash().filter((x) => x.id !== item.id)));
    else { notebook.notes = notebook.notes.filter((x) => x.id !== item.id); db.remove("notes", item.id).catch(noted("Something deleted couldn't be cleared from this device")); }
    return;
  }
  for (const n of waitsHere()) if (item === "all" || (item.kind !== "folder" && item.id === n.id)) { n.forget = true; await sendNote(n); }
  await call("notebook/trash/empty", { method: "POST", body: item === "all" ? { all: true, from: page } : { id: item.id, kind: item.kind, from: page } });
}

// ---- pictures ----
const BIGGEST = 10_000_000, SIDE = 2400;
// A phone's photo is made smaller first (2400 px is sharp on any screen). A moving GIF stays as it is.
async function smaller(file) {
  if (file.type === "image/gif") return file;
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const k = Math.min(1, SIDE / Math.max(bmp.width, bmp.height));
  if (k === 1 && file.size < 1_500_000 && /^image\/(png|jpeg|webp)$/.test(file.type)) { bmp.close(); return file; }
  const c = Object.assign(document.createElement("canvas"), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const as = (type) => new Promise((ok) => c.toBlob(ok, type, 0.86));
  const webp = await as("image/webp");
  return webp?.type === "image/webp" ? webp : as("image/jpeg"); // Safari can't write WebP
}
const seen = new Map(); // picture id → its address on this page
let relocks = 0;
// …if it's known already: a print copy can't wait (null: not yet)
export const pictureNow = (id) => seen.get(id) ?? null;
// Locked again: the addresses of locked notes' pictures are freed, and asked for anew with the key.
function freeLockedPictures() {
  relocks++;
  // (all but the ones an unlocked note shows: one taken out of a locked note before locking is in no note's words)
  const open = new Set(notebook.notes.filter((n) => !n.gone && !n.enc && !n.sealed).flatMap((n) => pictureIds(n.body)));
  for (const [id, url] of seen) if (!open.has(id)) { URL.revokeObjectURL(url); seen.delete(id); }
}
// Keeps a picked, pasted or dropped picture and gives its address for the note ("note-image:…"), or null (and says why).
export async function addPicture(file, { quiet = false } = {}) {
  const no = (message) => { if (quiet) return null; toast(`${file.name || "The picture"} wasn't added`, { message, level: "error" }); return null; };
  let blob;
  try { blob = await smaller(file); } catch { return no("This kind of picture can't be shown. Use a JPEG, PNG, WebP or GIF."); }
  if (!blob || blob.size > BIGGEST) return no("It's larger than 10 MB.");
  const id = crypto.randomUUID();
  try { await db.put("pictures", { id, blob, at: Date.now(), sent: false }); } catch { return no("There's no room left on this device."); }
  seen.set(id, URL.createObjectURL(blob));
  return PICTURE + id;
}
// A picture put back from a backup, under its own id (the notes that show it name it so). Kept here, sent with them.
export async function putPicture(id, blob) {
  await ensureNotebook();
  if (await db.get("pictures", id).catch(() => null)) return;
  await db.put("pictures", { id, blob, at: Date.now(), sent: false });
}
// A note put back or added from a file: a new note with these words, kept and sent like one written here.
export function addNote({ title = "", body = "", type = "plain", folder = null, pinned = false, at = Date.now(), created = at, link = null, set = {}, lock = null } = {}) {
  const id = newNote({ type, folder }), n = noteById(id);
  Object.assign(n, { title: String(title).slice(0, 200), body: String(body), pinned: !!pinned, at, created, dirty: true, set: { ...set }, ...(lock ? { lock } : {}) }, link ? { link, thin: true } : {});
  changed(n);
  return id;
}
// A picture itself: from this device, else from the server (opened with its note's key when it's locked there, and
// kept here when a note kept here shows it). { blob, ownLocked } or null: can't be had now.
async function pictureBlobOf(id) {
  await ensureNotebook();
  let blob = (await ownPicture(id))?.blob;
  if (blob || noServer()) return blob ? { blob } : null;
  const shows = notebook.notes.filter((n) => !n.gone && !n.sealed && pictureIds(n.body).includes(id)), got = await pictureFrom(id, shows.length ? formOf(shows[0]).tag : null).catch(() => null);
  if (!got) return null;
  ({ blob } = got);
  if (got.key && (!shows.length || shows.some((n) => n.enc === 2))) return { blob, ownLocked: true }; // never kept here unlocked
  // kept here only when a note that's kept here shows it (sentLocked: the server's copy is locked already, S-9)
  if (notebook.notes.some((n) => !n.gone && keptHere(n) && pictureIds(n.body).includes(id))) db.put("pictures", { id, blob, at: Date.now(), sent: true, sentLocked: !!got.key }).catch(noted("A picture couldn't be kept on this device"));
  return { blob };
}
// The picture as a Blob (Settings > Backup reads it so: a page address can't be read back, S-4)
export async function pictureBlob(id) { return (await pictureBlobOf(id))?.blob ?? null; }
// A picture's address on this page: from this device, else from the server (and then kept here). null: can't be had now.
export async function pictureUrl(id) {
  if (seen.has(id)) return seen.get(id);
  const was = relocks, got = await pictureBlobOf(id);
  // (one with a password of its own, opened while Notes was locking again, isn't kept)
  if (!got || (got.ownLocked && was !== relocks)) return null;
  if (!seen.has(id)) seen.set(id, URL.createObjectURL(got.blob));
  return seen.get(id);
}
// A picture as the server has it. (With a time limit: one that never comes would hold up everything that waits to be sent.
// A page in the server's place, as a Wi-Fi's sign-in, is no picture: null, as with no answer.)
const pictureThere = (id, form = "") => fetch(api("notebook/picture?id=" + id + form), { cache: "no-store", headers: token() ? { authorization: "Bearer " + token() } : {}, signal: AbortSignal.timeout?.(180_000) }).then((r) => (/^text\/html/i.test(r.headers?.get?.("content-type") ?? "") ? null : r)).catch(() => null);
// ---- one file, several locks ----
// A picture or book never belongs to one note: other notes, earlier versions and deleted notes show it too, each under a
// lock of its own. So the server keeps a file once for each of those locks, never puts one over another, and says which it
// still needs: in its answer to a note, a version or a deleted note (giveFiles), and with the notebook (giveNeeds), for what
// was left half-way, or sent by an earlier version of Notes. A file is only ever sent by sendPicture and giveBook, under the
// lock (f: formOf) of what shows it: from this device's own copy, or from any copy the server has that opens here.
// A server that can't (up to 0.1.27) has one copy of each, readable or locked.
const OPEN = { enc: 0, key: null, rec: null, tag: "0" };
const hasForms = () => notebook.caps.includes("file-forms");
const formName = (f) => (hasForms() ? `${f.enc ? "&enc=1" : ""}&as=${encodeURIComponent(f.tag)}${f.enc === 1 ? `&key=${encodeURIComponent(`${notebook.vault?.salt}:${notebook.vault?.gen ?? 0}`)}` : ""}` : f.enc ? "&enc=1&rekey=1" : "");
// The copies of a file on the server that this answer says there are, this one first
const copiesIn = (res) => [null, ...(res.headers?.get?.("x-file-have") ?? "").split(",").filter((v) => v && v !== res.headers.get("x-file-v"))];
// This copy opened with f's key, and the server doesn't know which lock it's under: it's told, and nothing is sent
const sayForm = (kind, id, got, f) => call("notebook/file/form", { method: "POST", body: { kind, id, v: got.v, as: f.tag, key: f.enc === 1 ? `${notebook.vault?.salt}:${notebook.vault?.gen ?? 0}` : null } });
const formIn = (res) => ({ v: res.headers?.get?.("x-file-v") ?? null, form: res.headers?.get?.("x-file-form") ?? null });
// Do these first bytes look like a picture or a book? What doesn't is never shown, kept or sent as one: an earlier server could
// hand out a locked file as a readable one
const isPicture = (b) => (b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x89 && b[1] === 0x50) || (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) || (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45);
const isBook = (b) => { const k = sniff(b); return !!k && !k.cant; };
const begins = async (blob, n = 4096) => new Uint8Array(await blob.slice(0, n).arrayBuffer());
const ownPicture = async (id) => { const p = await db.get("pictures", id).catch(() => null); return p?.blob && !isPicture(await begins(p.blob, 16)) ? { ...p, blob: null } : p; };
const ownBook = async (id) => { const b = await db.get("books", id).catch(() => null); return b?.blob && !isBook(await begins(b.blob)) ? { ...b, blob: null } : b; };
// A picture from the server, opened: { blob, key (what opened it; null: it was readable), v, form }. null: it isn't there, or
// nothing here opens it. tag: the lock of what shows it
async function pictureFrom(id, tag = null) {
  let res = await pictureThere(id, tag ? "&as=" + encodeURIComponent(tag) : "");
  if (!res) throw new TypeError("Failed to fetch");
  if (!res.ok) return null;
  for (const v of copiesIn(res)) {
    if (v) res = await pictureThere(id, "&v=" + v);
    if (!res) throw new TypeError("Failed to fetch");
    if (!res.ok) continue;
    const blob = await res.blob(), got = res.headers.get("content-type")?.startsWith("application/octet-stream") ? await openAnyFile(notebook.vault, blob) : { blob, key: null };
    if (got && isPicture(await begins(got.blob, 16))) return { ...got, ...formIn(res) };
  }
  return null;
}
const refused = new Set(); // pictures the server had no room for: asked again when Notes is next opened, not at every save
async function sendPicture(id, f) {
  if (refused.has(id) || (f.enc && !f.key)) return;
  const p = await ownPicture(id);
  let blob = p?.blob;
  if (!blob || (!hasForms() && p.sent && p.sentLocked)) {
    const got = await pictureFrom(id, f.tag);
    if (!got && !blob) return;
    if (got && got.key === f.key) { if (got.form === "?") await sayForm("picture", id, got, f); return true; }
    blob ??= got.blob;
  }
  // a picture the server won't take (too many of them) must not hold back the words around it
  try { await call(`notebook/picture?id=${id}${formName(f)}`, { method: "POST", body: f.key ? await sealFile(f.key, blob) : blob }); }
  catch (e) {
    if (e.status === 409) return; // (the Notes password is another one now: told by the notebook, and asked for again then)
    if (e.status !== 413 && e.status !== 415) throw e;
    refused.add(id);
    if (!p) return;
    if (!p.refused) toast("A picture stays on this device only", { message: "Your notes have no room left for pictures on the server.", level: "warn" });
    await db.put("pictures", { ...p, sent: false, refused: true }).catch(noted("A picture couldn't be kept on this device"));
    return;
  }
  if (p) await db.put("pictures", { ...p, sent: true, refused: false, sentLocked: !!f.key }).catch(noted("A picture couldn't be kept on this device"));
  return true;
}
// A note's pictures, before the note itself goes: those the server never had (the rest it asks for, once it has the note)
async function sendNewPictures(ids, f) {
  for (const id of ids) {
    const p = await db.get("pictures", id).catch(() => null);
    if (p ? !p.sent || (!hasForms() && f.key && !p.sentLocked) : !hasForms() && f.key) await sendPicture(id, f);
  }
}
// The files this device itself sent a note, an earlier version or a deleted note readable for, until the server has them so.
// Kept apart from the note, which may be deleted, and back, before they could go. Only this lets a file go readable while
// something locked shows it too: the server's word alone doesn't
const OWED = () => "notes:owed:" + db.name;
const owed = () => new Set(JSON.parse(localStorage.getItem(OWED()) ?? "[]"));
function keepOwed(ids) { if (ids.size) mark(OWED(), JSON.stringify([...ids])); else localStorage.removeItem(OWED()); }
function owe(ids, f) {
  if (!ids.length || !hasForms()) return;
  const all = owed(), had = all.size, open = f.enc ? new Set(notebook.notes.filter((n) => !n.gone && !n.link && !n.sealed && !formOf(n).enc).flatMap((n) => [...pictureIds(n.body), ...bookIds(n.body)])) : null;
  for (const id of ids) if (!open) all.add(id); else if (!open.has(id)) all.delete(id); // (locked from now on, and nothing readable shows it)
  if (all.size !== had) keepOwed(all);
}
// What the server's answer says it hasn't got under this lock (book: what names the book, lib/books.js bookOf)
async function giveFiles({ missing = [], missingBooks = [] } = {}, f, book = null) {
  for (const id of missing) await sendPicture(id, f);
  if (hasForms()) for (const id of missingBooks) if (book?.file === id) await giveBook(book, f);
}
// The lock the server asks a file under, when it can be given here. Readable: only if what this device itself knows agrees,
// never on the server's word (a note shows it that is readable here, and none that is locked)
function askedForm({ as, kind, id }) {
  if (as === "1") return notebook.vault && !notebook.off && !notebook.unsure && vault.key ? notesForm() : null;
  if (as !== "0") { const key = ownKeys().find((k) => "2:" + saltOf(recOf(k)) === as); return key ? { enc: 2, key, rec: recOf(key), tag: as } : null; }
  if (askedOff()) return null;
  const list = /** @type {[string, (words: string) => string[]]} */ (kind === "book" ? ["bks", bookIds] : ["pics", pictureIds]), shows = notebook.notes.filter((n) => !n.link && (n.sealed ? n[list[0]] ?? [] : list[1](n.body)).includes(id)), open = shows.filter((n) => !n.sealed && !n.enc && !formOf(n).enc);
  return owed().has(id) || (open.length === shows.length && (open.length || !notebook.vault)) ? OPEN : null;
}
let needsRun = null;
const needsTried = new Map(); // (each a few times in a visit, and again once another key is here)
let lacking = new Set(); // (what the server said last that it lacks, less what went since: "file lock")
function giveNeeds(list) {
  lacking = new Set(list.map((x) => `${x.id} ${x.as}`));
  const due = owed(), still = new Set([...due].filter((id) => lacking.has(`${id} 0`)));
  if (still.size !== due.size) keepOwed(still);
  if (!list.length) sayShut(new Map());
  if (!list.length || needsRun) return;
  needsRun = (async () => {
    const keys = (await allKeys(notebook.vault)).length, shut = new Map();
    // (none of the keys here opens it: one of the passwords it's under is asked for. Its note has another lock by now)
    const isShut = (x) => { const open = new Set(ownKeys().map((k) => saltOf(recOf(k)))), rec = [...(x.recs ?? []), ...notebook.folders.flatMap((f) => f.recs ?? [])].find((r) => !open.has(saltOf(r))); if (x.recs?.length && rec) shut.set(saltOf(rec), rec); };
    for (const x of list) {
      const mine = x.kind === "book" ? await db.get("books", x.id).catch(() => null) : null;
      const f = askedForm(x), k = `${x.kind} ${x.id} ${formName(f ?? OPEN)} ${keys}`, tries = needsTried.get(k) ?? 0;
      if (f && tries >= 3) isShut(x);
      if (!f || tries >= 3 || (x.kind === "book" && x.id in bookState.sending)) continue;
      needsTried.set(k, tries + 1);
      try { if (x.kind !== "book") { if (await sendPicture(x.id, f)) lacking.delete(`${x.id} ${x.as}`); else isShut(x); } else {
        // (no size: the server never had it, and only a device that has the file can give it)
        const size = x.size ?? mine?.blob?.size;
        if (size && (await giveBook({ file: x.id, size }, f))) { lacking.delete(`${x.id} ${x.as}`); if (mine && !mine.sent) { await db.put("books", { ...mine, sent: true }); saySent(x.id, true); } } else isShut(x);
      } }
      catch (e) { if (e instanceof TypeError || e.status >= 500) { needsTried.set(k, tries); return; } noted("A picture or book couldn't be locked as its note is yet (tried again later)")(e); }
    }
    sayShut(shut);
  })().finally(() => { needsRun = null; });
}
// Pictures and books still under a password their note no longer has (its lock was taken off, and that was stopped half-way):
// said once for each password, until it's given or a device that has the files sent them
const shutSaid = new Map(); // (its salt → the pop-up)
function sayShut(recs) {
  for (const [k, t] of shutSaid) if (!recs.has(k)) { shutSaid.delete(k); dismissToast(t); }
  for (const [k, rec] of recs) if (!shutSaid.has(k)) shutSaid.set(k, toast("Some pictures or books wait for their password", { message: "They're still locked with a password their note or folder had before. Type it once, and they open in their notes again.", level: "warn", life: 864e5, key: "shut:" + k,
    action: { label: "Unlock", run: async () => { dismissToast(shutSaid.get(k)); shutSaid.delete(k); if (await (await import("../core/locks.js")).openLock({ value: "own", owner: "rec:" + k, rec }, "these pictures and books", "Type the password their note or folder had before.")) later(50); } } }));
}
// (an older server doesn't say what it needs: what waits here goes once a visit)
let retried = false;
async function retryPictures() {
  if (retried || hasForms()) return;
  for (const p of await db.all("pictures").catch(() => [])) if (p.refused || !p.sent) {
    const n = notebook.notes.find((x) => !x.gone && !x.sealed && !x.dirty && x.rev && pictureIds(x.body).includes(p.id));
    if (n) await sendPicture(p.id, formOf(n));
  }
  retried = true;
}
// Pictures in no note any more go a day later, when the app is next opened.
async function dropPictures() {
  // without a server, a deleted note waits here 30 days (Recently deleted), then goes with its pictures
  if (noServer()) for (const n of notebook.notes.filter((x) => x.gone && Date.now() - (x.deleted ?? 0) > KEEP_DELETED)) { notebook.notes = notebook.notes.filter((x) => x !== n); dropVersions((id) => id === n.id); db.remove("notes", n.id).catch(noted("Something deleted couldn't be cleared from this device")); }
  // (with one, a deleted note waits here only if the server has no room for it: as long)
  else for (const n of waitsHere()) if (Date.now() - (n.deleted ?? n.at) > KEEP_DELETED) { n.forget = true; keep(n); }
  const live = notebook.notes.filter((n) => !n.gone || n.dirty || noServer()); // (dirty: deleted, and its words or pictures may still have to go)
  // (R) a book's file in no note any more goes a day later too. A note locked on this device names its books beside it
  // (bks); one whose books aren't known (locked by an older version) says nothing about which are used: none go
  if (!live.some((n) => n.sealed && !Array.isArray(n.bks))) {
    const books = new Set(live.flatMap((n) => (n.sealed ? n.bks : bookIds(n.body))));
    for (const b of await db.all("books").catch(() => [])) await dropFile("books", b, books.has(b.id));
  }
  // (N-75) what the earlier versions kept on this device show is used too: going back to one shows it again
  const versions = await db.all("versions").catch(() => null);
  if (!versions) return;
  const has = new Set(live.map((n) => n.id));
  // a locked note whose pictures aren't known (kept by an older version) says nothing about which are used: none go
  if (live.some((n) => n.sealed && !Array.isArray(n.pics))) return;
  const used = new Set(live.flatMap((n) => (n.sealed ? n.pics : pictureIds(n.body))).concat(versions.filter((v) => has.has(v.note)).flatMap((v) => v.pics ?? pictureIds(v.body))));
  for (const v of versions) if (v.id.startsWith(TYPED)) for (const id of v.pics ?? []) used.add(id);
  for (const p of await db.all("pictures").catch(() => [])) await dropFile("pictures", p, used.has(p.id));
}
// One of them: a day after it came, when the server has it. One the server never had is the only copy, and its note may be in
// Recently deleted there: it stays as long as that note can come back, from when this device first saw it unused (free)
async function dropFile(store, x, used) {
  if (used) { if (x.free) await db.put(store, { ...x, free: undefined }).catch(() => {}); return; }
  const only = !noServer() && (x.sent === false || x.refused);
  if (only && !x.free) return db.put(store, { ...x, free: Date.now() }).catch(() => {});
  if (Date.now() - (only ? x.free + KEEP_DELETED : x.at) > 86_400_000) db.remove(store, x.id).catch(noted("Something deleted couldn't be cleared from this device"));
}

// ---- (R) books: a note of type "book" whose words name its file (lib/books.js). The file is kept on this device in its
// own store (as it came, up to 500 MB) and sent to the server after the note, by itself and one at a time; a device that
// doesn't have it reads it from the server in pieces (core/rangeFile.js), and keeps a copy once it's opened when the
// note is kept on this device. In an encrypted folder the file goes locked, in pieces, and is opened here piece by piece.
// unsent: file id → true while it's only on this device, and its server hasn't got it yet
export const bookState = reactive({ sending: {}, keeping: {}, unsent: {} }); // file id → 0..1 while it's being sent / kept here
const saySent = (id, sent) => { if (sent || noServer()) delete bookState.unsent[id]; else bookState.unsent[id] = true; };
// Is a book's file only on this device so far? (its note says so)
export const bookWaits = (n) => n?.type === "book" && !n.link && !n.sealed && !!bookState.unsent[bookOf(n.body)?.file];
// What a file is (null: not a book): { kind } | { drm } | { cant }. Zips are looked into.
export async function bookKind(file) {
  const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  let got = /** @type {any} */ (sniff(head, file.name));
  if (got?.zip) {
    const { ZipReader, BlobReader, TextWriter, configure } = await import("foliate-js/vendor/zip.js");
    configure({ useWebWorkers: false });
    const z = new ZipReader(new BlobReader(file));
    const entries = await z.getEntries();
    const words = async (name) => { const e = entries.find((x) => x.filename === name); return e ? e.getData(new TextWriter()) : ""; };
    got = zipKind(entries.map((e) => e.filename), { byName: got.byName, encryption: await words("META-INF/encryption.xml"), mimetype: await words("mimetype") });
    await z.close().catch(() => {});
  }
  return got;
}
// A file as a new book in this folder: { id } or { error } (what to tell the person)
export async function addBook(file, { folder = null, kind = null } = {}) {
  const kept = await keepBookFile(file, kind);
  if (kept.error) return kept;
  const id = addNote({ title: titleFromName(file.name), body: bookBody(kept), type: "book", folder: placeOf(folder) });
  describeBook(id, kept.blob, kept.kind, file.name);
  return { id, kind: kept.kind };
}
// A book whose file is gone (put back from a backup without its books) gets it again: {} or { error }. Its name stays.
// { other: true }: the file is of another kind or size than the book's own was, and nothing is done unless sure.
/** @returns {Promise<any>} */
export async function giveBookFile(id, file, { sure = false } = {}) {
  const was = bookOf(noteById(id)?.body);
  if (!was) return { error: "This book isn't in Notes any more." };
  const got = file?.size ? await bookKind(file).catch(() => null) : null;
  if (!sure && got?.kind && ((was.kind && got.kind !== was.kind) || (was.size && file.size !== was.size))) return { other: true };
  const kept = await keepBookFile(file);
  if (kept.error) return kept;
  editNote(id, { body: bookBody({ ...was, file: kept.file, kind: kept.kind, size: kept.size }) }, { touch: false });
  if (!was.cover) describeBook(id, kept.blob, kept.kind, file.name, { title: false });
  return {};
}
// Keeps a picked file as a book's: { file (its id), kind, size, blob } or { error }
/** @returns {Promise<any>} */
async function keepBookFile(file, kind = null) {
  await ensureNotebook();
  if (!file?.size) return { error: "The file is empty." };
  if (file.size > MAX_BOOK) return { error: "It's larger than 500 MB." };
  const got = kind ? { kind } : await bookKind(file).catch(() => null);
  if (!got?.kind) return { error: cantSay(got) };
  const fileId = crypto.randomUUID();
  // (kept as a Blob of its own, not the picked file, which can go when the page forgets it)
  const blob = file instanceof RangeFile ? await file.blob() : new Blob([file], { type: KINDS[got.kind].mime });
  try { await db.put("books", { id: fileId, blob, kind: got.kind, size: blob.size, at: Date.now(), sent: false }); saySent(fileId, false); } catch { return { error: "There's no room left on this device." }; }
  return { file: fileId, kind: got.kind, size: blob.size, blob };
}
// ---- books in a backup (core/backup.js) ----
// A book's file as a Blob that is on the disk, not in memory: this device's own, or the server's, kept here for the
// while (clearSpool: once the backup is saved or failed, when Notes locks, and when it starts). One that is kept here only
// locked is never put there readable: it stays in memory.
export async function bookForBackup(n) {
  const f = await bookFile(n, { keep: false });
  if (!(f instanceof RangeFile)) return f;
  const blob = await f.blob();
  if (n.enc === 2 || typedForm(n).enc) return blob;
  const id = SPOOL + crypto.randomUUID();
  await db.put("books", { id, blob, size: f.size, at: Date.now(), sent: true });
  return (await db.get("books", id))?.blob ?? blob;
}
addEventListener("notes:locking", () => clearSpool());
export async function clearSpool() { if (db) for (const b of await db.all("books").catch(() => [])) if (b.id.startsWith(SPOOL)) await db.remove("books", b.id).catch(() => {}); }
// Is a book's file anywhere it can be read from? true, false, or null: the server can't say now
export async function bookThere(fileId) {
  await ensureNotebook();
  if ((await ownBook(fileId))?.blob) return true;
  if (noServer()) return false;
  const res = await bookAsked(fileId);
  return res?.ok ? true : res?.status === 404 ? false : null;
}
// A book's file put back from a backup, under its own id (as putPicture). It's sent after the note that names it.
export async function putBookFile(id, blob, kind) {
  await db.put("books", { id, blob, kind, size: blob.size, at: Date.now(), sent: false }); saySent(id, false);
  sendWaitingBooks();
}
// The book's own title, author and cover, read from the file (the note keeps them, as a name, a line and a picture)
async function describeBook(id, blob, kind, name, { title = true } = {}) {
  try {
    const { bookInfo } = await import("../lib/bookOpen.js");
    const info = await bookInfo(blob, kind, name);
    const n = noteById(id), b = n && bookOf(n.body);
    if (!b) return;
    let cover = null;
    if (info.cover) { const src = await addPicture(new File([info.cover], "Cover", { type: info.cover.type || "image/jpeg" }), { quiet: true }); cover = src ? src.slice(PICTURE.length) : null; }
    editNote(id, { ...(title && info.title ? { title: info.title.slice(0, 200) } : {}), body: bookBody({ ...b, cover, author: info.author }) }, { touch: false });
  } catch { /* the name of the file stays */ }
}
// The book's file, to read: from this device, else from the server in pieces (null: not here and no server now)
export async function bookFile(n, { keep = true } = {}) {
  await ensureNotebook();
  // (R) a linked book: read where it is (core/linked.js)
  if (n?.link) return (await import("../core/linked.js")).linkedBook(n.id);
  const b = bookOf(n?.body);
  if (!b) return null;
  const name = `${n.title || "Book"}.${KINDS[b.kind]?.ext[0] ?? "book"}`, type = KINDS[b.kind]?.mime ?? "";
  const here = await ownBook(b.file);
  if (here?.blob) return new File([here.blob], name, { type });
  if (noServer()) throw Object.assign(new Error("This book's file isn't on this device. If you have the file, add it here."), { cant: true, missing: true });
  const got = await bookFrom(b.file, b.size, formOf(n).tag, { name, type });
  // (it came, and none of the keys here opens it)
  if (!got) throw Object.assign(new Error("This book's file on your server is locked with a password that isn't typed here, so it can't be opened now. If you have the file, add it here."), { cant: true, missing: true });
  if (got.status) throw Object.assign(new Error(got.status === 404 ? "This book's file is missing on the server, so it can't be opened here. It may still be on the device that added it. If you have the file, add it here." : "The server can't be reached now, so this book can't be opened here."), { cant: true, missing: got.status === 404 });
  const f = got.file;
  // kept here once it's opened, when the note is kept on this device (never one with a password of its own, unlocked)
  if (keep && keptHere(n) && (n.enc || encOf(n)) !== 2) keepBook(b.file, f, b.kind);
  return f;
}
// A book's file from the server, as one to read from: { file, key (what opens it; null: it's readable), v, form }, { status }
// when it isn't there (404) or the server can't be reached (-1), or null: nothing here opens it. tag: the lock of what shows it
async function bookFrom(fileId, size, tag = null, { name = "book", type = "" } = {}) {
  let res = await bookAsked(fileId, tag ? "&as=" + encodeURIComponent(tag) : "");
  if (!res?.ok) return { status: res?.status === 404 ? 404 : -1 };
  const keys = await allKeys(notebook.vault);
  for (const other of copiesIn(res)) {
    if (other) res = await bookAsked(fileId, "&v=" + other);
    if (!res?.ok) continue;
    // (an older server doesn't say whether it's locked: as its note is)
    const e = res.headers?.get?.("x-book-enc") ?? null, locked = e === null ? tag !== "0" : e === "1", { v, form } = formIn(res);
    if (locked && !keys.length) continue;
    const file = new RangeFile({ size, name, type, key: locked ? keys : null, read: bookReader(fileId, v, e === null ? null : locked) });
    try { if (!isBook(await file.slice(0, Math.min(4096, size || 1)).bytes())) continue; } catch (err) { if (err instanceof TypeError || (err.status && !err.changed)) return { status: err.status === 404 ? 404 : -1 }; continue; }
    return { file, key: locked ? file.sealedKey : null, v, form };
  }
  return null;
}
// (v: this very copy. Another device may send it under another lock while it's read here: other bytes are never taken for it)
const bookReader = (fileId, v, locked) => {
  const read = urlReader(new URL(api(`notebook/book?id=${fileId}${v ? "&v=" + v : ""}`), location.href).href, () => (token() ? { authorization: "Bearer " + token() } : {}),
    (res) => { const e = res.headers?.get?.("x-book-enc"); return locked === null || e == null || (e === "1") === locked; });
  return (a, z) => read(a, z).catch((e) => { if (v && e.status === 404) e.changed = true; throw e; });
};
const bookAsked = (fileId, form = "") => fetch(api("notebook/book?id=" + fileId + form), { headers: { ...(token() ? { authorization: "Bearer " + token() } : {}), range: "bytes=0-0" }, cache: "no-store" }).catch(() => null);
// A book's file to the server under this lock (f: formOf), as sendPicture a picture's. b: { file, size }. True once the
// server has it so
/** @type {Promise<any>} */
let booksRun = Promise.resolve();
const giveBook = (b, f, mark = (_done) => {}) => { const run = booksRun.then(() => giveBookNow(b, f, mark)); booksRun = run.catch(() => {}); return run; }; // (one at a time: they can be big)
async function giveBookNow(b, f, mark) {
  if (f.enc && !f.key) return;
  const rec = await ownBook(b.file);
  let blob = rec?.blob;
  if (!blob || (!hasForms() && rec.sent)) {
    const got = await bookFrom(b.file, b.size, f.tag);
    if (got?.status === -1) throw new TypeError("Failed to fetch");
    if (got?.file && got.key === f.key) { if (got.form === "?") await sayForm("book", b.file, got, f); return true; }
    blob ??= got?.file ? await got.file.blob() : null;
  }
  if (!blob || blob.size !== b.size) return;
  const body = f.key ? await sealPieces(sealBytes, f.key, blob, (p) => mark(p * 0.2)) : blob;
  const r = await sendFile(`notebook/book?id=${b.file}&size=${b.size}${formName(f)}`, body, { onprogress: (p) => mark((f.key ? 0.2 : 0) + p * (f.key ? 0.8 : 1)) });
  if (r.status === 409) return; // (the Notes password is another one now: told by the notebook, and asked for again then)
  if (!r.ok || r.data?.ok !== true) throw Object.assign(new Error("not sent"), { status: r.status });
  return true;
}
// Is the book's file on this device?
export async function bookHere(n) { const b = bookOf(n?.body); return !!(b && (await ensureNotebook(), await ownBook(b.file))?.blob); }
async function keepBook(fileId, f, kind) {
  if (bookState.keeping[fileId] != null) return;
  bookState.keeping[fileId] = 0;
  try {
    const parts = [], step = 4 * 1024 * 1024;
    for (let at = 0; at < f.size; at += step) { parts.push(await f.slice(at, Math.min(f.size, at + step)).bytes()); bookState.keeping[fileId] = Math.min(1, (at + step) / f.size); }
    await db.put("books", { id: fileId, blob: new Blob(parts, { type: KINDS[kind]?.mime ?? "" }), kind, size: f.size, at: Date.now(), sent: true });
  } catch { /* read from the server again next time */ }
  delete bookState.keeping[fileId];
}
// Sending, one book at a time, after the note that names it has gone
const bookQueue = [];
let bookRunning = false;
function queueBook(fileId, noteId) {
  if (!bookQueue.some((q) => q.fileId === fileId)) bookQueue.push({ fileId, noteId });
  if (!bookRunning) runBooks();
}
async function runBooks() {
  bookRunning = true;
  while (bookQueue.length) {
    const { fileId, noteId } = bookQueue.shift();
    try { await sendBook(fileId, noteId); } catch { setTimeout(() => queueBook(fileId, noteId), 30_000); }
  }
  bookRunning = false;
}
let booksWait = false; // (one couldn't be locked without its password: tried again at the next sync)
async function sendBook(fileId, noteId) {
  const rec = await ownBook(fileId);
  const n = notebook.notes.find((x) => x.id === noteId);
  // (not on this device: another copy the server has, under the lock its note has now)
  if (!rec?.blob && n && bookOf(n.body)?.file === fileId) return giveBook(bookOf(n.body), formOf(n)).catch((e) => { if (e.status !== 413 && e.status !== 415) throw e; });
  if (!rec?.blob || !n) return;
  const f = formOf(n);
  if (f.enc && !f.key) { booksWait = true; return; }
  bookState.sending[fileId] = 0;
  try {
    // (not taken, as the Notes password is another one now: it still has to go, and does at the next sync)
    if (!(await giveBook({ file: fileId, size: rec.blob.size }, f, (p) => (bookState.sending[fileId] = p)))) { booksWait = true; return; }
    await db.put("books", { ...rec, sent: true }); saySent(fileId, true);
    if (!n.gone && formOf(n).tag !== f.tag) queueBook(fileId, noteId); // (its lock changed while it went)
    else if (n.redo) later(50);
  } catch (e) {
    if (e.status === 413) toast("A book stays on this device only", { message: "Your server has no room left for it.", level: "warn" });
    else if (e.status === 415) toast("A book stays on this device only", { message: "The server didn't take it as a book.", level: "warn" });
    else throw e;
  } finally { delete bookState.sending[fileId]; }
}
// After the app opens: books still waiting to be sent go now
async function sendWaitingBooks() {
  if (noServer()) return;
  for (const b of await db.all("books").catch(() => [])) {
    if (!b.id.startsWith(SPOOL)) saySent(b.id, b.sent);
    if (b.sent || b.id in bookState.sending || bookQueue.some((q) => q.fileId === b.id)) continue;
    const n = notebook.notes.find((x) => !x.gone && x.rev && (x.sealed ? x.bks ?? [] : bookIds(x.body)).includes(b.id));
    if (n) queueBook(b.id, n.id);
  }
}
export { kindOfName };

// Notes the server has readable though their folder or they themselves are locked by now: two devices changed both at the same
// time, and each took it for the other's. Seen so at two syncs (another device may be sending them just now), they go again,
// locked, from a device that has the key
let bare = new Map(); // (note id → the rev it was seen so at)
async function lockBare() {
  if (askedOff()) return;
  const now = new Map();
  for (const n of toRaw(notebook.notes)) if (n.form === "0" && n.rev && !n.dirty && !n.gone && !n.sealed && !n.thin && !n.link && encOf(n) && formOf(n).key) now.set(n.id, n.rev);
  const left = [...now].filter(([id, rev]) => bare.get(id) === rev).map(([id]) => noteById(id));
  bare = now;
  for (const n of left) { Object.assign(n, { dirty: true, redo: true }); keep(n); }
  if (left.length) again = true; else if (now.size) later(5000);
}

// A build before 0.1.28 could write a picture's name as "undefined" when it was pasted into a note that had a copy of
// it. The copy's name was made from the picture's, the note's and the lock's, so it's found again that way.
let toMend = true; // (looked for once a visit, and again once a password is given)
const mended = new Set(), BROKEN = PICTURE + "undefined";
async function mendPictures() {
  if (!toMend) return;
  toMend = false;
  for (const n of notebook.notes.filter((x) => !x.gone && !x.sealed && !x.thin && !x.link && !mended.has(x.id) && x.body.includes(BROKEN))) {
    mended.add(n.id);
    const mine = new Set((await db.all("pictures").catch(() => [])).map((p) => p.id)), known = new Set([...mine, ...notebook.notes.flatMap((x) => (x.sealed ? x.pics ?? [] : pictureIds(x.body)))]), found = new Set();
    for (const id of known) for (const tag of new Set([formOf(n).tag, "0", "1"])) {
      const h = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${id}:${n.id}:${tag}`)))].map((x) => x.toString(16).padStart(2, "0")).join("");
      const name = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
      if (mine.has(name) || (await pictureThere(name))?.ok) found.add(name);
    }
    if (found.size === 1 && n.body.includes(BROKEN)) editNote(n.id, { body: n.body.replaceAll(BROKEN, PICTURE + [...found][0]) }, { touch: false });
  }
}

// ---- the server ----
let timer, running = null, again = false, wait = 0;
function later(ms) { if (noServer()) return; clearTimeout(timer); timer = setTimeout(syncNotebook, ms); }
// One round at a time: first what changed here, then what changed there. Something changed meanwhile: another round.
export async function syncNotebook() {
  if (noServer() || session.status === "out") return;
  await ensureNotebook();
  clearTimeout(timer);
  if (running) { again = true; return running; }
  running = (async () => {
    try {
      // (a note whose copy on the server this device can't open stops the sending: the Notes password may have been
      // changed on another device. The notebook is read anyway, which finds that out, forgets the old key and asks for
      // the new password; what waits here goes once it's given, and the rest goes now. Review of hard1.)
      let locked = null;
      blocked.clear();
      await openLeft(notebook.vault);
      try { await push(); } catch (e) { if (e?.message !== "locked" || e.status !== 0) throw e; locked = e; }
      await pull();
      await lockBare();
      await mendPictures();
      if (locked) await push(true);
      if (booksWait) { booksWait = false; sendWaitingBooks(); }
      if (notebook.notes.some((n) => n.redo)) await (needsRun ?? Promise.resolve()).then(relockRest).catch((e) => { if (e.status === 401) throw e; logError("A note's versions or pictures couldn't all be locked the new way yet (tried again later)", e); });
      await sealTrash().catch((e) => { trashSealed = false; logError("Recently deleted couldn't be encrypted", e); });
      if (notebook.off && vault.key) await finishOff();
      settleWaits();
      wait = 0; notebook.away = 0; notebook.syncError = null;
      if (!notebook.notes.some((n) => n.dirty && !n.stuck) && !notebook.folders.some((f) => f.dirty && !f.stuck) && !notebook.settingsDirty) {
        const stuck = [...notebook.notes, ...notebook.folders].some((x) => x.stuck);
        notebook.state = stuck ? "here" : "saved";
        if (!stuck) localStorage.removeItem(UNSENT);
      } else {
        const waits = (n) => blocked.has(n.id) || (n.gone ? waitsKey(n) : !canSend(n)), some = notebook.notes.some((n) => n.dirty && waits(n));
        if (some) notebook.state = "here";
        later(some && !notebook.settingsDirty && !notebook.notes.some((n) => n.dirty && !n.stuck && !waits(n)) ? 15_000 : 300); // (only waiting for a password: no hurry)
      }
    } catch (e) {
      if (notebook.state !== "failed") notebook.state = notebook.notes.some((n) => n.dirty) || notebook.folders.some((f) => f.dirty) ? "here" : "saved";
      if (e.status === 401) return;
      // not the server being away (no answer, or it's down) but something else: a mistake here or an answer that
      // wasn't expected. Said in the device's error log (Settings > About), not passed off as "waiting" (BP-7).
      const unreachable = e?.name === "AbortError" || e?.name === "TimeoutError" || (e instanceof TypeError && /fetch|network|load/i.test(e.message));
      const waitingForKey = e?.message === "locked" && e.status === 0;
      const away = unreachable || waitingForKey || e.status >= 500 || e.status === 429;
      notebook.syncError = away ? null : e.status ? `The server answered ${e.status}${e.data?.error ? ` (${e.data.error})` : ""}.` : String(e?.message ?? e);
      if (!away) logError("Sync failed", e);
      // the server can't be reached (no answer, or it's down): since when, for the line that says so
      if (unreachable || e.status >= 500) notebook.away ||= Date.now();
      // (tried again soon: it's back within seconds of a restart, and the notes kept here go as soon as it is)
      wait = Math.min((wait || 2500) * 2, 15_000);
      later(wait);
    }
  })();
  try { await running; } finally { running = null; notebook.firstPull = false; if (again) { again = false; later(50); } }
}
// ---- signing out (core/locks.js leave) ----
// What waits here is sent first, for as long as ms. Gives what is then still only on this device, or null: how many { notes,
// books, pictures }, lost: this browser keeps nothing, open: encrypted notes that can't be locked, as their key isn't here
export async function sendLast(ms = 10_000) {
  await ensureNotebook();
  handIn();
  for (const id of [...waiting.keys()]) { const n = notebook.notes.find((x) => x.id === id); if (n) keep(n); }
  let over = false;
  const sending = (async () => { for (let k = 0; k < 5 && !over && (k === 0 || (await onlyHere())); k++) { await syncNotebook(); await needsRun; if (notebook.away) break; } })();
  await Promise.race([sending, new Promise((ok) => setTimeout(ok, ms))]);
  over = true;
  return onlyHere();
}
async function onlyHere() {
  await writes;
  const [notes, folders, versions, pictures, books] = await Promise.all(["notes", "folders", "versions", "pictures", "books"].map((s) => db.all(s).catch(() => [])));
  const ids = new Set([...notes, ...notebook.notes].filter((n) => n.dirty && !n.gone).map((n) => n.id));
  for (const x of [...versions.filter((v) => v.id.startsWith(TYPED)), ...Object.values(lastTyped())]) ids.add(x.of);
  // (a picture pasted and taken out again is in no note, and isn't said)
  const shown = new Set(notebook.notes.filter((n) => !n.gone).flatMap((n) => (n.sealed ? n.pics ?? [] : pictureIds(n.body))));
  const out = { notes: ids.size, books: books.filter((b) => b.sent === false && !b.id.startsWith(SPOOL)).length, pictures: pictures.filter((p) => (p.sent === false || p.refused) && shown.has(p.id)).length };
  const more = [...notes, ...notebook.notes, ...folders, ...notebook.folders].some((x) => x.dirty);
  if (!more && !out.notes && !out.books && !out.pictures) return null;
  return { ...out, lost: !db.kept || notebook.state === "failed", open: vault.key ? 0 : notebook.notes.filter((n) => n.dirty && !n.gone && !n.sealed && !n.link && encOf(n) && !keyOf(n)).length };
}
// What stays here waits locked, as it does on a device that doesn't remember the notes' key (core/vault.js stopRemembering)
export async function lockLast() {
  stopRemembering();
  for (const n of notebook.notes) if (n.dirty && !n.sealed) keep(n);
  await relockTyped();
  // (another window's, which this one only has in the database)
  if (vault.key) for (const v of await db.all("notes")) if (v.dirty && !v.sealed && !v.link && encOf(v)) await db.put("notes", await putAtRest(v, vault.key, { pics: pictureIds(v.body), bks: bookIds(v.body) }));
}

// Notes that can't go in this round: each waits for a password, and the rest goes on without it (N-67)
const blocked = new Set();
// The ones that wait for a password of their own, said once for each password: its salt → { rec, ids, toast }
const waitsSaid = new Map();
// (its words are readable on this device: its folder got its password on another one, and it isn't given here yet)
const waitsBare = (n) => !n.sealed && !n.link && encOf(n) === 2 && !keyOf(n, 2);
function waitsFor(n, rec) {
  blocked.add(n.id);
  const k = saltOf(rec);
  if (!k || waitsSaid.get(k)?.ids.has(n.id)) return;
  waitsSaid.set(k, { rec, toast: null, ...waitsSaid.get(k), ids: new Set([...(waitsSaid.get(k)?.ids ?? []), n.id]) });
  sayWaits(k);
}
function sayWaits(k) {
  const w = waitsSaid.get(k), ns = notebook.notes.filter((n) => w.ids.has(n.id)), n = ns[0];
  if (!n) return;
  const l = lockOf(n), owner = saltOf(l.rec) === k ? l.owner : "rec:" + k, one = ns.length === 1, bare = ns.some(waitsBare);
  // (by its folder, never by its name: it's locked now, and shown so everywhere)
  const at = saltOf(l.rec) === k ? notebook.folders.find((f) => f.id === l.owner) : null, place = at && `“${(at.name || "Untitled").slice(0, 60)}”`;
  const what = `${one ? (at ? "A note" : "A locked note") : `${ns.length} notes`}${at ? ` in ${place}` : ""}`;
  w.toast = toast(`${what} ${one ? "waits for its password" : "wait for their password"}`, { message: `${one ? "It was" : "They were"} locked on another device. ${bare ? `Until you type the password, the words you wrote can still be read on this device and aren't sent.` : "What you wrote here stays on this device until you type the password."} Your other notes are sent as usual.`, level: "warn", life: 864e5, key: "waits:" + k,
    action: { label: "Unlock", run: async () => { waitsSaid.delete(k); if (await (await import("../core/locks.js")).openLock({ value: "own", owner, rec: w.rec }, place ?? (one ? "a locked note" : "these notes"))) later(50); } } });
}
// Said no longer than it's so: the password was given, or the notes went another way
function settleWaits() {
  for (const [k, w] of waitsSaid) {
    if ([...w.ids].some((id) => blocked.has(id) && notebook.notes.some((n) => n.id === id && n.dirty)) && !ownKeys().some((x) => saltOf(recOf(x)) === k)) continue;
    waitsSaid.delete(k); if (w.toast) dismissToast(w.toast);
  }
  notebook.waiting = notebook.unsure ? [] : [...blocked];
}
// What a note that isn't on the server yet waits for: "password" (its lock's, or the Notes password), "answer" (whether the
// Notes password was turned off: sayUnsure) or null (the server)
export const waitsOn = (n) => (!n?.dirty ? null : encOf(n) && !keyOf(n) ? "password" : notebook.unsure && encOf(n) === 1 ? "answer" : notebook.waiting?.includes(n.id) ? "password" : null);
// The server says encryption was turned off, and not by this device: nothing that was encrypted goes there readable until the
// person says it's right (core/locks.js settleOff).
let offSaid = null, changedSaid = null, vaultThere = null; // (the pop-up that asks, and the one about a changed password: not both. The record on the server now: its check)
function askOff() {
  if (!askedOff()) { if (offSaid) dismissToast(offSaid); offSaid = null; return; }
  if (offSaid) return;
  if (changedSaid) { dismissToast(changedSaid); changedSaid = null; }
  offSaid = toast(OFF_ASKED, { message: notebook.unsure ? "Until you answer, what you write in encrypted notes stays on this device." : "Until you answer, this device goes on encrypting your notes.", level: "warn", life: 864e5, key: "password-off",
    action: { label: "Answer", run: async () => { offSaid = null; await (await import("../core/locks.js")).settleOff(); if (askedOff()) askOff(); else later(50); } } });
}
export const OFF_ASKED = "Encryption was turned off on another device. Is that right?";
// Yes: what it was turned off for goes readable from now on (the settings themselves come with the next look at the server)
let opening = false; // (and then what was written here while it was asked goes back readable too: pull)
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

// What the server gives for a note is locked with a key that is open here, for a certain note (n2:, core/crypto.js), and
// doesn't open: it's another note's, or was changed (N-20)
async function swapped(raw) {
  if (!String(raw.body).startsWith("n2:")) return false;
  if (raw.enc === 2) return ownKeys().some((k) => saltOf(recOf(k)) === saltOf(raw.rec));
  return !!vault.key && !notebook.unsure && !(await pastShut(notebook.past)).length;
}
const swapSaid = new Set();
function saySwapped(id, have) {
  if (swapSaid.has(id)) return;
  swapSaid.add(id);
  const kept = have && !have.sealed;
  logError("A note from the server doesn't open", new Error(id));
  toast("The server sent the wrong text for a note", { message: `${kept ? `“${(have.title || "Untitled").slice(0, 60)}” stays as it is on this device` : "That note can't be opened"}. Its encrypted text on the server was changed or belongs to another note.`, level: "warn", life: 864e5, key: "swapped:" + id });
}
// on: a note whose copy on the server can't be opened is passed over (the notes' key is known to be the current one)
async function push(on = false) {
  if (notebook.settingsDirty) {
    const sent = JSON.stringify(notebook.settings);
    await call("notebook/settings", { method: "PUT", body: { settings: notebook.settings, from: page } });
    if (JSON.stringify(notebook.settings) === sent) { notebook.settingsDirty = false; keepSettings(); }
  }
  // notes deleted here go first: a folder's deletion moves its notes up on the server (a new version of each), and a
  // note deleted after it would then look changed there and come back (functionality audit S-1, S-14)
  // (one the server never had goes last, with the live ones: its folder is there by then)
  for (const n of notebook.notes.filter((x) => x.dirty && x.gone && x.rev)) try { await sendNote(n); } catch (e) { if (e?.message !== "locked" || e.status !== 0 || (e.enc === 1 && !on)) throw e; waitsFor(n, e.rec); }
  await settleArrivals();
  // top folders first: a subfolder's folder must be there before it
  for (const f of notebook.folders.filter((x) => x.dirty).sort((a, b) => levelOf(notebook.folders, a.id) - levelOf(notebook.folders, b.id))) {
    const name = f.name || "Untitled", was = JSON.stringify([f.name, f.parent, f.set, f.lock, f.link, f.order]);
    if (f.gone) {
      // (a fresh one was never sent: the server may have another device's under the same id, which stays)
      if (!f.fresh) await call("notebook/folder/delete", { method: "POST", body: { id: f.id, from: page } });
      notebook.folders = notebook.folders.filter((x) => x.id !== f.id);
      await db.remove("folders", f.id).catch(noted("Something deleted couldn't be cleared from this device"));
    } else {
      // (an encrypted name: sent encrypted, so it waits for the key; one this device couldn't read waits too, M-7)
      const sealName = folderSealed(f);
      if ((sealName || f.sealedName) && !vault.key) continue;
      const out = sealName ? await sealWith(vault.key, name) : name;
      // (N-63) what was changed here, against the copy it started from: only that goes over what the server has
      const b = f.base, set = f.set ?? {}, at = (o, k) => (o && Object.hasOwn(o, k) ? o[k] : null);
      const changed = b && [...["name", "parent", "link", "order"].filter((k) => JSON.stringify(f[k] ?? null) !== JSON.stringify(b[k] ?? null)), ...(sealName !== !!b.enc || sealName ? ["name"] : []),
        ...[...new Set([...Object.keys(set), ...Object.keys(b.set)])].filter((k) => at(set, k) !== at(b.set, k) || (k === "lock" && (f.lock ?? null) !== b.lock)).map((k) => "set." + k)];
      const sentAs = { ...folderBase(f), enc: sealName ? 1 : 0 };
      try { await call("notebook/folder", { method: "PUT", body: { ...(b ? { changed, wasLock: { value: at(b.set, "lock"), rec: b.lock } } : {}), id: f.id, name: out, ...(sealName ? { enc: 1 } : {}), parent: f.parent ?? null, set: f.set ?? {}, lock: f.lock ?? null, link: f.link ?? null, order: f.order ?? null, key: notebook.vault?.salt ?? null, from: page } }); f.enc = sealName ? 1 : 0; f.base = sentAs; }
      catch (e) {
        // deleted on another device meanwhile: it stays deleted (it's in Recently deleted), and leaves here too (S-15)
        if (e.status === 410) {
          notebook.folders = notebook.folders.filter((x) => x.id !== f.id);
          await db.remove("folders", f.id).catch(noted("Something deleted couldn't be cleared from this device"));
          toast(`“${f.name}” was deleted on another device`, { message: "It's in Recently deleted, with what was in it.", level: "warn", key: "folder-gone:" + f.id });
          continue;
        }
        if (e.status === 409 && e.data?.error === "no-vault") continue; // (told by the notebook, read next: pull)
        if (e.status !== 409 || e.data?.error !== "too-many") throw e;
        // it stays here and is tried again each round; the notes go out without it
        if (!f.stuck) toast("This folder stays on this device only", { message: "There are too many folders on the server. The notes in it are still sent.", level: "warn" });
        f.stuck = true;
        keepFolder(f);
        continue;
      }
      delete f.fresh;
      // the server has its notes in no folder: they are sent again, now that it knows the folder
      if (f.stuck) { delete f.stuck; for (const n of notebook.notes) if (n.folder === f.id && !n.gone && !unwritten(n)) { n.dirty = true; keep(n); } }
      if (JSON.stringify([f.name, f.parent, f.set, f.lock, f.link, f.order]) === was && !f.gone) f.dirty = false;
      keepFolder(f);
    }
  }
  // a locked note waits for its key (the Notes password, given on this device) before it can go
  // (one locked on this device only, atRest, waits for the key too: its words aren't on the page before that)
  for (const n of notebook.notes.filter((x) => x.dirty && !(x.sealed && x.rest && !x.gone))) {
    if (!n.gone && !canSend(n)) { waitsFor(n, waitsBare(n) ? lockOf(n).rec : null); continue; }
    try { await sendNote(n); } catch (e) { if (e?.message !== "locked" || e.status !== 0 || (e.enc === 1 && !on)) throw e; waitsFor(n, e.rec); }
  }
  await retryPictures();
}

// What was sent of a note and not answered yet: note id → [{ send, sent }]. Each send has a name (send), which the server
// keeps with the note; the names are kept with the note here too (n.tried), so one whose answer got lost is known as this
// device's own even after Notes was closed.
const unanswered = new Map();
// The server's copy is newer than the one this device started from. Is it this device's own earlier send, or made from it?
// Then that is what both started from, not another device's change. (An older server keeps no names: told by the words.)
function ownSend(n, theirs) {
  const mine = unanswered.get(n.id) ?? [], names = theirs.sends ?? [];
  const last = names.findLast((x) => n.tried?.includes(x));
  const known = mine.find((x) => (last ? x.send === last : !theirs.sends && !differs(theirs, x.sent)));
  return known?.sent ?? (last && last === names.at(-1) ? copyOf(theirs) : null);
}
const answered = (n) => { unanswered.delete(n.id); delete n.tried; };
// A deleted note with words the server never had goes there first, so they wait in Recently deleted as any other's do. Not
// a blank one, nor a linked one (its file stays where it is).
// (unsent: changed here and locked since, so that can't be seen from its words)
const unsentWords = (n) => n.gone && !n.forget && !n.link && (!!n.unsent || (n.sealed ? !n.rev : !!(n.title?.trim() || n.body?.trim()) && (!n.rev || (!!n.base && ["title", "body"].some((k) => !sameVal(n[k], n.base[k]))))));
// Is its locked copy locked the way it would be sent (f: formOf)? Said to be under another password than it is, nothing would
// ever open it
const fits = (n, f) => f.enc === n.enc && (!!n.sealed || f.enc !== 2 || saltOf(n.rec) === saltOf(f.rec));
const canSend = (n) => { const f = formOf(n); return !f.enc || !!f.key || (fits(n, f) && !!n.cipher && !(n.sealed && n.rest)); };
// Words that wait for a key before they can go: locked on this device (rest), or to be encrypted with a key not here now
const waitsKey = (n) => unsentWords(n) && (!canSend(n) || (!!n.sealed && !!n.rest));
async function sendNote(n) {
  for (let tries = 0; n.dirty && tries < 5; tries++) {
    const sent = copyOf(n), at = n.at, gone = n.gone, shut = !!n.sealed, first = gone && unsentWords(n), made = editsOf(n);
    try {
      if (first && waitsKey(n)) return; // (it waits for its key, as a live one does: deleted now, its newest words would be lost)
      if (gone && !first) {
        if (n.rev) await call("notebook/delete", { method: "POST", body: { id: n.id, base: n.rev, from: page } });
        if (!n.gone) { Object.assign(n, { rev: 0, base: null }); continue; } // brought back meanwhile
        notebook.notes = notebook.notes.filter((x) => x.id !== n.id);
        await db.remove("notes", n.id).catch(noted("Something deleted couldn't be cleared from this device"));
        return;
      }
      const f = formOf(n), { enc, key } = f;
      const pics = n.link ? [] : pictureIds(sent.body), books = n.link ? [] : bookIds(n.body);
      if (!enc || key) await sendNewPictures(pics, f);
      const went = n.form === f.tag && n.base ? [...pictureIds(n.base.body), ...bookIds(n.base.body)] : [];
      if (!n.link && !n.sealed) owe([...pics, ...books].filter((id) => !went.includes(id)), f);
      // locked: the title and text go as one locked piece (a note with a password of its own: as kept here)
      let out = /** @type {any} */ ({ ...sent, id: n.id, at, created: n.created, enc, by: n.by ?? null, ...(n.copyOf ? { copyOf: n.copyOf } : {}) });
      // a linked note's words are its file's (src/core/linked.js): the server only keeps where the file is
      if (n.link) out = { ...out, body: "", enc: 0 };
      if (enc) {
        if (!key) await writes; // (locked a moment ago: its last words are still being locked, in keep())
        // (N-73: only a locked copy that holds these very words)
        // (and only as it's locked: another device's copy may have come just now, under another lock than is known here yet)
        if (!key && !n.sealed && (!held(n, sent.title, sent.body) || !fits(n, f))) { blocked.add(n.id); return; }
        const cipher = key ? await sealWith(key, JSON.stringify({ t: sent.title ?? "", b: sent.body ?? "" }), n.id) : n.cipher;
        if (enc === 2 && key) { if (!n.sealed) hold(n, cipher, sent.title, sent.body); n.rec = f.rec; }
        out = { ...out, title: "", body: cipher, pictures: key || !n.pics ? pics : n.pics, books: key || !n.bks ? books : n.bks, lock: f.rec };
      }
      // (its words as the server has them, only locked again or moved: no new version of it, review of hard1)
      const sameWords = !!enc && n.enc === enc && !!n.base && !n.keepWas && n.base.title === sent.title && n.base.body === sent.body;
      if (key || !enc) formHere(n, enc);
      // keep: a version is going back in (Version history): what the server has now is kept as a version first
      // (sealsVersions: turning encryption on, the server first asks for the note's readable versions encrypted, below)
      const send = crypto.randomUUID().slice(0, 8);
      n.tried = [...(n.tried ?? []), send].slice(-10);
      // (an encrypted one's words too, only in memory, as the note itself is; one that's locked here has none to hold)
      if (!n.sealed) unanswered.set(n.id, [...(unanswered.get(n.id) ?? []), { send, sent }].slice(-10));
      keep(n);
      const r = await call("notebook/note", { method: "PUT", body: { note: out, base: n.rev, from: page, send, locks: true, forms: true, key: notebook.vault?.salt ?? null, sealsVersions: enc !== 2 || canRelock() || !!vault.key, ...(sameWords ? { sameWords: true } : {}), ...(n.keepWas ? { keep: true } : {}) } });
      // (the folder it was sent to was deleted on another device: the server put it in none, and so does this device, S-16)
      // (not a folder this device still has, waiting to go out: its notes go now, and again once it's there)
      if (r.folder !== undefined && (r.folder ?? null) !== (sent.folder ?? null) && !n.link && !notebook.folders.some((f) => f.id === sent.folder && !f.gone)) {
        if ((n.folder ?? null) === (sent.folder ?? null)) staying(n, () => { n.folder = r.folder; });
        sent.folder = r.folder;
      }
      answered(n);
      formNow(n, f.tag, !!n.rev);
      // (locked while it was on its way: its words can't be compared any more, only whether any were written since)
      const more = n.sealed ? editsOf(n) !== made || differs({ ...n, title: sent.title, body: sent.body }, sent) : differs(n, sent);
      Object.assign(n, { rev: r.rev, base: shut || n.sealed ? null : sent, stuck: undefined, keepWas: undefined, reform: undefined, unsent: n.sealed && more && !shut ? true : undefined });
      n.dirty = !!n.gone || more || (!n.sealed && formOf(n).tag !== f.tag);
      // (redo: marked until they're there, so a stop here is made up for at the next sync)
      if ((!enc || key) && (r.missing?.length || r.missingBooks?.length)) { if (!n.redo) { n.redo = true; keep(n); } await giveFiles({ missing: r.missing }, f); }
      // (R) a book's file goes after its note, on its own (it may be big): the note doesn't wait for it
      for (const id of r.missingBooks ?? []) queueBook(id, n.id);
    } catch (e) {
      if (e.status === 413 || (e.status === 409 && e.data?.error === "too-many")) {
        // it stays here; trying again won't help until it is shorter
        // (deleted here: it waits in this device's Recently deleted instead, waitsHere)
        if (!n.stuck && !n.gone) toast("This note stays on this device only", { message: e.status === 413 ? "It's too long for the server. Split it into two notes." : "There are too many notes on the server.", level: "warn" });
        n.stuck = true;
        break;
      }
      // (the note goes encrypted from now on, and has readable versions on the server: they're encrypted first, so its
      // history is kept, review of hard1)
      if (e.status === 409 && e.data?.error === "versions-readable") {
        const f = formOf(n);
        // (one deleted while locked goes as it is, without its key: its versions need it)
        f.key ??= f.enc === 2 ? ownFor({ value: "own", owner: n.id, rec: f.rec }) : vault.key;
        if (!f.key) { waitsFor(n, f.enc === 2 ? f.rec : null); return; }
        await relockVersions(n.id, f.enc === 2 && !canRelock() ? notesForm() : f); continue;
      }
      // (its folder has a password of its own now, or the Notes password is gone: told by the notebook, read next)
      if (e.status === 409 && ["folder-locked", "no-vault"].includes(e.data?.error)) { blocked.add(n.id); return; }
      if (e.status !== 409) throw e;
      let theirs = e.data?.note;
      if (!theirs) { answered(n); Object.assign(n, { rev: 0, base: null }); continue; } // deleted there, written in here: it stays
      let stale = false; // (theirs is locked with the notes' earlier key: what's settled goes with the current one, M-6)
      theirs = fromServer(theirs);
      const cipher = theirs.body, locked = (rec) => Object.assign(new Error("locked"), { status: 0, enc: theirs.enc || n.enc, rec });
      if (theirs.enc) { const { old, ...got } = (await unsealed({ ...theirs, cipher })) ?? {}; if (!("body" in got)) throw locked(theirs.rec); stale = !!old; theirs = { ...theirs, ...got }; }
      handIn();
      // (locked here: what was written in it can't be compared before its password is given; deleted here with words that
      // were never sent, neither: settled without them, they were lost)
      if (n.sealed && (!n.gone || unsentWords(n))) throw locked(n.rec ?? lockOf(n).rec);
      // (a linked note's words are its file's, and the server never has them: an empty text there is no change, and what's on
      // the page here stays)
      const fileWords = (x) => (n.link && x ? { ...x, body: n.body } : x);
      theirs = fileWords(theirs);
      const own = fileWords(ownSend(n, theirs));
      answered(n);
      // (redo: the answer to it never came here, so neither did which of its files are missing)
      if (own) { n.base = own; formNow(n, tagOf(theirs.enc, theirs.rec), true); if (!n.link && (pictureIds(own.body).length || bookIds(own.body).length)) n.redo = true; } else n.form = tagOf(theirs.enc, theirs.rec);
      if (n.link) n.base = fileWords(n.base ?? copyOf(theirs));
      if (n.gone && own && !differs(theirs, own)) { n.rev = theirs.rev; continue; } // (nobody else changed it: deleted it is)
      // (asked now, not as it was sent: deleted while that was on its way, its last words are still only here)
      if (n.gone && unsentWords(n)) n.gone = false; // (written in on both: both are kept, below)
      if (n.gone) { Object.assign(n, copyOf(theirs), { gone: false, forget: undefined, stuck: undefined, dirty: false, sealed: false, rest: undefined, enc: theirs.enc ?? 0, rec: theirs.rec, rev: theirs.rev, base: copyOf(theirs), at: theirs.at }); if (theirs.enc) hold(n, cipher, n.title, n.body); break; } // the other way round
      const mineAt = n.at, label = `${n.by?.edited ?? deviceName}, ${new Date(mineAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
      const { note, copy, wasNamed } = settle(n.base, copyOf(n), copyOf(theirs), { label });
      const { at: _, ...fields } = note;
      if (fields.lock !== (n.lock ?? null)) ownMoved(n.id, fields.lock);
      const shelter = encOf(n);
      staying(n, () => Object.assign(n, fields, { rev: theirs.rev, base: copyOf(theirs), at: copy ? theirs.at : Math.max(n.at, theirs.at) }, copy && theirs.by ? { by: theirs.by } : {}));
      n.enc = theirs.enc ?? 0; n.rec = theirs.rec;
      if (theirs.enc) hold(n, cipher, theirs.title, theirs.body);
      n.dirty = differs(n, n.base) || stale || (!n.link && formOf(n).tag !== tagOf(theirs.enc, theirs.rec) && (n.reform || formOf(n).enc >= n.enc));
      // both devices gave it another name: the other one is kept in its version history, and said
      if (wasNamed) {
        n.keepWas = true;
        toast("This note was also renamed on another device", { message: `It's called “${note.title}” now. The other name, “${wasNamed}”, is in its version history.`, level: "warn", key: "renamed:" + n.id });
      }
      if (copy) {
        // what was written here goes beside it, as a note of its own (CS-2), and the other devices are told (copyOf)
        aside(n, copy, { at: mineAt, copyOf: n.id, ...(n.stay && shelter ? { stay: { ...n.stay } } : {}) });
        toast("This note was also changed on another device", { message: `That version keeps the name. What you wrote here is next to it, as “${copy.title}”.`, level: "warn", key: "conflict:" + n.id });
        again = true;
      }
    }
  }
  // (locked while it was on its way: its words leave the page and this device now)
  if (n.enc === 2 && !n.sealed && !n.link && held(n) && !keyOf(n, 2) && ![...vault.own.values()].some((k) => saltOf(recOf(k)) === saltOf(n.rec))) shutNote(n);
  keep(n);
}

const folderBase = (f) => ({ name: f.name, parent: f.parent ?? null, set: { ...(f.set ?? {}) }, lock: f.lock ?? null, link: f.link ?? null, order: f.order ?? null, enc: f.enc ? 1 : 0 });
// A folder as the server gives it, as it's kept here (old: its name was locked with an earlier key)
const folderAsHere = async (f) => ({ ...(await folderName(f)), parent: f.parent ?? null, set: f.set ?? {}, lock: f.lock ?? null, link: f.link ?? null, order: f.order ?? null, enc: f.enc ? 1 : 0, recs: f.recs ?? [] });
const loose = new Set(); // notes the server itself has in a folder it doesn't have: read once, not at every sync
async function pull() {
  const saves = vaultSaves, { folders, notes, settings, vault: sent, retired, prefs, caps, need, under = [] } = await call("notebook");
  notebook.caps = Array.isArray(caps) ? caps : [];
  // how Notes looks and is laid out, the same on every device of this account (core/prefs.js); an older server has none
  // (R) every device is its own: the look and the layout are no longer read from the server. The first time, this
  // device keeps the server's nickname and these settings as they were (core/deviceSets.js, core/prefs.js).
  if (!dev.done) { takeOver({ settings, folders, notes }); if (prefs?.nick && !notebook.prefs?.nick) notebook.prefs = { ...(notebook.prefs ?? {}), nick: prefs.nick }; tookOver(); }
  const lowered = [];
  if (!notebook.settingsDirty && settings) {
    const next = cleanAccount(settings);
    if (next.encrypt) allow("all", false);
    else if (encOf({ folder: null, set: {} }) && inUse() && !isAllowed("all")) { next.encrypt = true; lowered.push({ id: null, name: "" }); }
    if (JSON.stringify(next) !== JSON.stringify(notebook.settings)) { notebook.settings = next; rekeep(); }
  }
  // (the Notes password was turned off on another device: its record stays here while something here is still locked with it)
  const wasVault = notebook.vault, got = saves === vaultSaves && !(saves % 2) ? sent ?? null : wasVault; // (changed here since it was asked: that holds)
  // (an earlier record than this device knows, of the same password's: put back from a backup of the server, or by someone who
  // wants its old password, or its turning off, to count again. Never taken: the newer one goes back there)
  const older = !!got && got.salt === wasVault?.salt && (got.gen ?? 0) < (wasVault.gen ?? 0), now = older ? plain(wasVault) : got;
  if (older) await call("notebook/vault", { method: "PUT", body: { vault: now, old: got.check, from: page } });
  setPast([...(retired ?? []), ...notebook.past, ...(wasVault && now?.salt !== wasVault.salt ? [wasVault] : [])].filter((x, i, a) => x.salt !== now?.salt && a.findIndex((y) => y.check === x.check) === i));
  if (!now && !retired?.length && !notebook.notes.some((n) => n.sealed && (n.rest || n.enc === 1))) setPast([]);
  if (got && got !== wasVault && typeof got.off !== "string") allow("v:" + got.salt, false);
  // (this device never had it on: nothing here was encrypted, so nothing is asked)
  if (got && !wasVault && typeof got.off === "string") allow("v:" + got.salt);
  // (gone, or going, and not by this device: the person is asked)
  const last = !now && wasVault ? retired?.find((x) => x.salt === wasVault.salt) ?? wasVault : null;
  const wasOff = notebook.off;
  notebook.unsure = last ? !isAllowed("v:" + last.salt) : !!now && !!wasVault && !isAllowed("v:" + now.salt) && (await isOff(now));
  notebook.vault = notebook.unsure ? last ?? now : now;
  vaultThere = now?.check ?? null;
  await checkOff();
  if (notebook.off && !wasOff) relocked((n) => n.enc === 1);
  // (what waited because of it goes in the next round, the way it is kept now)
  if (notebook.vault?.salt !== wasVault?.salt) { blocked.clear(); again = true; }
  // (the password was changed, or the recovery code used, on another device: the key kept here is forgotten, M-6)
  // (and this device sends its notes again with the new key once it's given: it may have sent some with the earlier one)
  if (await checkGen(notebook.vault)) {
    markRekey(notebook.vault?.gen ?? 0);
    if (!notebook.unsure) changedSaid = toast("The Notes password was changed on another device", { message: "Type the new one to open your encrypted notes. What you wrote here stays on this device and goes as soon as you do.", level: "warn", life: 60_000, key: "key-changed" });
  }
  if (notebook.unsure) askOff();
  keepSettings();
  // (looked up by id, on the plain array, not through Vue's watching: with 1,500 notes a find for each note was a second's
  // freeze on a phone after every save, best-practice audit P-C1)
  const there = new Map(notes.map((n) => [n.id, n.rev]));
  const ids = new Set(folders.map((f) => f.id));
  const folderAt = new Map(toRaw(notebook.folders).map((f, i) => [f.id, i]));
  let moved = false;
  for (const f of folders) {
    const have = folderAt.has(f.id) ? notebook.folders[folderAt.get(f.id)] : null;
    if (have?.dirty) continue;
    const { old, ...next } = /** @type {any} */ (await folderAsHere(f)), base = folderBase(next), mine = { folder: f.id, set: {} };
    if (have && (isAllowed("f:" + f.id) || covered(f.id).length)) {
      const then = [...notebook.folders.map((x) => (x.id === f.id ? { ...x, ...next } : x)), ...folders.filter((x) => !folderAt.has(x.id))];
      if (!isAllowed("f:" + f.id)) {
        const was = covered(f.id), l = lockOf(mine), on = (list) => effective("encrypt", { folder: f.id, folders: list, account: notebook.settings }).value;
        if (was.some((x) => !encOf({ folder: x, set: {} }, then)) && (inUse() || encOf(mine) === 2)) {
          next.set = { ...next.set, ...(on(notebook.folders) && !on(then) ? { encrypt: true } : {}) };
          if (l.value !== "none" && lockOf(mine, then).value === "none") { next.set.lock = l.value; next.lock = l.value === "own" ? l.rec : null; }
          lowered.push({ id: f.id, name: next.name });
        }
      } else if (encOf(mine, then)) allow("f:" + f.id, false);
    }
    if (old) { const it = have ?? null; if (it) { ownMoved(f.id, next.lock); Object.assign(it, next, { base, dirty: true }); keepFolder(it); moved = true; continue; } }
    const KEYS = ["name", "sealedName", "parent", "set", "lock", "link", "order", "enc", "recs"], now = (x) => JSON.stringify(KEYS.map((k) => x[k] ?? (k === "set" ? {} : k === "enc" ? 0 : k === "recs" ? [] : null)));
    if (have && now(have) === now(next)) { have.base = base; continue; }
    moved = true;
    next.base = base;
    ownMoved(f.id, next.lock);
    if (have) Object.assign(have, next); else notebook.folders.push({ id: f.id, ...next });
    keepFolder(have ?? notebook.folders.at(-1));
  }
  notebook.lowered = lowered;
  if (moved) rekeep();
  const goneFolders = toRaw(notebook.folders).filter((x) => !x.dirty && !ids.has(x.id));
  // (a note here in a folder deleted on another device is read again: the server has it somewhere else now, S-16. Told by
  // the note, not by the folders that go just now: if the reading fails, the next sync must still know.)
  const known = new Set([...ids, ...toRaw(notebook.folders).filter((x) => x.dirty).map((x) => x.id)]), noFolder = (n) => !!n.folder && !known.has(n.folder);
  const stray = new Set(toRaw(notebook.notes).filter((n) => !n.dirty && !n.gone && n.rev && noFolder(n) && !loose.has(n.id)).map((n) => n.id));
  if (goneFolders.length) {
    const gone = new Set(goneFolders.map((f) => f.id)), rest = notebook.folders.filter((x) => !gone.has(x.id));
    // (one of its notes is encrypted, or isn't there yet: it isn't readable in the next place either)
    const left = notebook.notes.filter((n) => gone.has(n.folder) && !n.stay && (n.enc || n.dirty) && !isAllowed("f:" + n.folder) && encOf(n) && !encOf(n, rest));
    const all = notebook.folders;
    for (const n of left) { notebook.folders = all; staying(n, () => { notebook.folders = rest; }); if (n.stay) keep(n); }
    notebook.folders = rest;
    for (const id of gone) db.remove("folders", id).catch(noted("Something deleted couldn't be cleared from this device"));
  }
  handIn();
  const goneNotes = toRaw(notebook.notes).filter((x) => x.rev && !x.dirty && !there.has(x.id));
  if (goneNotes.length) {
    const gone = new Set(goneNotes.map((n) => n.id));
    notebook.notes = notebook.notes.filter((x) => !gone.has(x.id));
    for (const id of gone) { keptAs.delete(id); db.remove("notes", id).catch(noted("Something deleted couldn't be cleared from this device")); }
  }
  // a note changed here meanwhile is left alone: sending it settles the two. One not kept here is read for this visit.
  let at = new Map(toRaw(notebook.notes).map((n, i) => [n.id, i]));
  const noteAt = (id) => (at.has(id) ? toRaw(notebook.notes)[at.get(id)] : null);
  let want = notes.filter((n) => { const have = noteAt(n.id); return !have || (!have.dirty && (have.rev !== n.rev || stray.has(n.id) || (have.thin && !have.link))); }).map((n) => n.id);
  const lost = new Set(); // (in the server's list, but it can't read them: never taken as empty)
  const staleIds = []; // (their versions are locked again with the current key too, below)
  while (want.length) {
    const { notes: got, unreadable = [] } = await call("notebook/read", { method: "POST", body: { ids: want.slice(0, 200) } });
    for (const id of unreadable) lost.add(id);
    want = want.filter((id) => !lost.has(id));
    if (!got.length) { if (unreadable.length) continue; break; }
    at = new Map(toRaw(notebook.notes).map((n, i) => [n.id, i])); // (the list may have changed while it was asked)
    const batch = [];
    for (const { pictures, ...sentRaw } of got) {
      const raw = fromServer(sentRaw);
      let n = raw;
      // locked on the server: read with its key, or kept shut until the key is given here
      let stale = false;
      if (raw.enc) {
        const { old, ...opened } = (await unsealed({ ...raw, cipher: raw.body })) ?? {};
        stale = !!old;
        n = "body" in opened ? { ...raw, ...opened, cipher: raw.enc === 2 ? raw.body : undefined, sealed: false } : { ...raw, title: "", body: "", cipher: raw.body, sealed: true };
      }
      // (stale: on the server with the notes' earlier key: sent again with the current one, M-6)
      const next = { set: {}, sealed: false, ...n, form: tagOf(raw.enc, raw.rec), ...(raw.enc ? {} : { cipher: undefined }), rest: undefined, waits: undefined, ...(n.sealed ? { pics: pictures ?? [], bks: raw.books ?? [] } : {}), base: n.sealed ? null : copyOf(n), dirty: stale, thin: !!n.link && !stale };
      if (stale) { notebook.state = "saving"; later(300); staleIds.push(n.id); }
      const have = at.has(n.id) ? notebook.notes[at.get(n.id)] : null;
      if (have) handIn();
      if (have?.dirty) continue;
      if (have?.link && (next.link || !next.body)) { next.body = have.body; next.thin = have.thin; } // its words are its file's, read here
      // (CS-2) a conflict copy another device just made of a note here: said on this device too
      if (!have && next.copyOf && at.has(next.copyOf) && notebook.loaded && !notebook.firstPull) {
        const of = notebook.notes[at.get(next.copyOf)];
        toast("A note was also changed on another device", { message: `“${of.title || "Untitled"}” keeps the words that reached the server first. The other device's are next to it, as “${next.title || "a copy"}”.`, level: "warn", key: "conflict:" + next.copyOf });
      }
      // (encrypted for this note, and bound to it: what its key can't open isn't what was saved. The words here stay)
      if (next.sealed && (await swapped(raw))) { saySwapped(n.id, have); if (have && !have.sealed) continue; }
      if (have) ownMoved(have.id, next.lock);
      // (one the server has readable by now was moved by a device that could read it)
      if (have) { if (raw.enc) staying(have, () => Object.assign(have, next)); else { delete have.stay; Object.assign(have, next); } } else { notebook.notes.push(next); at.set(next.id, notebook.notes.length - 1); if (next.link) dispatchEvent(new CustomEvent("notes:linked-back", { detail: next.id })); }
      const shown = notebook.notes[at.get(next.id)];
      holds.delete(toRaw(shown));
      if (shown.cipher && !shown.sealed) hold(shown, shown.cipher, shown.title, shown.body);
      batch.push(shown.stay ? { ...next, stay: plain(shown.stay) } : next);
    }
    // (kept on this device all together, in one go: one write for each note took 10 s on a phone the first time, P-H6)
    await keepAll(batch);
    for (const n of got) if (noFolder(n)) loose.add(n.id);
    const done = new Set(got.map((n) => n.id));
    want = want.filter((id) => !done.has(id));
  }
  for (const id of staleIds) await sealVersions(id).catch(noted("A note's versions couldn't be locked with the new key yet (tried again later)"));
  // (said in Settings > About: how many notes the server has in its list but can't read)
  if (lost.size !== notebook.unread) { notebook.unread = lost.size; if (lost.size) logError("Notes the server couldn't read", new Error(`${lost.size}`)); }
  pulled = true;
  askOff();
  encryptLeftOvers();
  openLeftOvers();
  if (opening && !askedOff()) { opening = false; if (notebook.notes.some((n) => !n.gone && n.enc && !encOf(n))) relocked((n) => n.enc && !encOf(n)); }
  resumeRekey();
  await settleLeft(under);
  giveNeeds(need ?? []);
  // (a folder got its password on another device just now: what was written here waits for it, and that's said at once)
  for (const n of notebook.notes) if (n.dirty && !n.gone && !unwritten(n) && waitsBare(n)) waitsFor(n, lockOf(n).rec);
}

// "Remember on this device" changed (core/vault.js): encrypted notes are kept here again, locked or readable (atRest)
addEventListener("notes:remember", () => { for (const n of notebook.notes) if (!n.gone && !n.sealed && encOf(n) === 1) keep(n); });
addEventListener("notes:notebook", (e) => { if (e.detail?.from !== page && notebook.loaded) later(50); });
addEventListener("online", () => { if (notebook.loaded) adoptOrphans().finally(() => later(50)); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && notebook.loaded) adoptOrphans(); });

// Edits another page of Notes on this device kept but couldn't send before it was closed (offline): this page takes
// them in and sends them, instead of them waiting until Notes is opened again (functionality audit S-2). Only a page
// that is gone: one still open sends its own.
async function adoptOrphans() {
  const locks = globalThis.navigator?.locks;
  if (!db || !locks?.query || noServer()) return;
  try {
    await locks.request(CLAIM(), async () => {
      const held = new Set(((await locks.query()).held ?? []).map((l) => l.name));
      const left = (await db.all("notes")).filter((x) => x.dirty && !x.gone && x.tab && x.tab !== page && !held.has(TAB_LOCK + x.tab));
      for (const cur of left) {
        const n = noteById(cur.id);
        if (n) { if ((cur.at ?? 0) > (n.at ?? 0) && !sameNote(cur, n) && !hadIt(cur)) { await db.put("notes", { ...cur, tab: page }); takeIn(n, cur); } }
        else if (!notebook.notes.some((x) => x.id === cur.id) && !cur.sealed) { await db.put("notes", { ...cur, tab: page }); notebook.notes.push({ set: {}, ...fromDb({ ...cur }), dirty: true }); notebook.state = "saving"; later(100); }
      }
    });
  } catch (e) { logError("Edits from another window couldn't be read", e); }
}
// (S-2) An unsent edit that another page of Notes on this device left is sent by one page only: while that page is
// open, by it; once it's closed, by the page that claims it (its tab set to this page), under a lock, so two pages
// never both send it and make two conflict copies (review of hard1). Called with the notes read as this page opens.
const CLAIM = () => "notes-claim:" + (db?.name ?? "");
async function claimLeft(list) {
  const theirs = list.filter((n) => n.dirty && !n.gone && n.tab && n.tab !== page);
  const locks = globalThis.navigator?.locks;
  if (!theirs.length) return;
  if (!locks?.query || noServer()) { for (const n of theirs) saw(n.id, n.at); return; } // (as before: this page sends them)
  await locks.request(CLAIM(), async () => {
    const held = new Set(((await locks.query()).held ?? []).map((l) => l.name));
    for (const n of theirs) {
      const cur = await db.get("notes", n.id).catch(() => null);
      // (its page is open: that page sends it; this one shows it and leaves it alone)
      if (cur?.dirty && cur.tab && cur.tab !== page && held.has(TAB_LOCK + cur.tab)) { n.dirty = false; continue; }
      if (cur?.dirty && !cur.gone) await db.put("notes", { ...cur, tab: page });
      saw(n.id, n.at);
    }
  }).catch((e) => { for (const n of theirs) saw(n.id, n.at); logError("Edits from another window couldn't be read", e); });
}

export const liveNotes = () => notebook.notes.filter((n) => !n.gone).sort(byEdited);
