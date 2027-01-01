import { clockOf } from "../lib/when.js";
import { deviceName } from "../core/device.js";
import { computed, reactive, toRaw } from "vue";
import { dev, deviceOnly, withoutDevice, takeOver, tookOver, setDevice } from "../core/deviceSets.js";
import { canNest, levelOf } from "../lib/folders.js";
import { api, call, sendFile, noServer, session, token } from "../core/server.js";
import { TYPED, hasUnsent, nameNow, openNotebookDb } from "../core/notebookDb.js";
import { PICTURE, byEdited, pictureIds, settle } from "../lib/notebook.js";
import { bookIds, bookOf, bookBody, titleFromName, sniff, zipKind, cantSay, MAX_BOOK, kindOfName, KINDS } from "../lib/books.js";
import { RangeFile, urlReader, sealPieces } from "../core/rangeFile.js";
import { seal as sealBytes } from "../core/crypto.js";
import { ACCOUNT, DEVICE_KEYS, cleanAccount, effective, chainOf } from "../lib/settings.js";
import { vault, sealWith, openWith, sealFile, openFile, loadKey, watchAway, bioCheck, checkGen, remembers, openNotesText, openNotesFile, oldKeys } from "../core/vault.js";
import { toast } from "./notes.js";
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
export const notebook = reactive({ loaded: false, firstPull: false, notes: [], folders: [], state: "saved", away: 0, syncError: null, unread: 0, caps: [], settings: cleanAccount({}), settingsDirty: false, vault: null, prefs: null });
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
export function encOf(n) {
  const l = lockOf(n);
  if (l.value === "own" && l.rec) return 2;
  if (!notebook.vault) return 0;
  return l.value === "app" || effective("encrypt", { folder: n.folder, folders: notebook.folders, account: notebook.settings }).value ? 1 : 0;
}
const keyOf = (n, enc = encOf(n)) => (enc === 2 ? vault.own.get(lockOf(n).owner) ?? null : enc === 1 ? vault.key : null);
// An encrypted note on a device that doesn't remember the key ("Remember on this device" off): kept locked here too,
// with the notes' key, and read in memory only once the password is given (security audit M-5: the device kept every
// encrypted note readable, whatever that setting said).
const atRest = (n) => !n.sealed && !n.link && encOf(n) === 1 && !!vault.key && !remembers();
// A folder whose notes go to the server encrypted (or locked) has its name encrypted there too (security audit M-7:
// "Divorce lawyer" was readable on the server), when the server can keep it so (caps). Read with the notes' key.
export const LOCKED_FOLDER = "Encrypted folder"; // its name, on a device that doesn't have the key yet
const folderSealed = (f) => !!notebook.vault && notebook.caps.includes("folder-names") && !f.link && encOf({ folder: f.id, set: {} }) > 0;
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
  return (l.value === "app" && !vault.open.has(l.owner)) || (l.value === "own" && !vault.own.has(l.owner));
}
// A note as the server has it (locked), read: { title, body } or null (no key for it here yet).
// old: it opened with one of the notes' earlier keys (the Notes password was changed since): it goes to the server
// again with the current key (security audit M-6).
async function unsealed(n) {
  const key = keyOf(n, n.enc);
  if (!key) return null;
  try {
    const got = n.enc === 1 ? await openNotesText(notebook.vault, n.cipher ?? n.body, n.id) : { text: await openWith(key, n.cipher ?? n.body, n.id), old: false };
    const { t, b } = JSON.parse(got.text);
    return { title: String(t ?? ""), body: String(b ?? ""), ...(got.old ? { old: true } : {}) };
  } catch { return null; }
}
// After the Notes password (or a lock's own) is given: the notes that were waiting for it are read.
export async function unsealAll() {
  for (const f of notebook.folders.filter((x) => x.sealedName)) {
    const { old, ...got } = await folderName({ enc: 1, name: f.sealedName });
    if (got.sealedName) continue;
    Object.assign(f, got); if (old) f.dirty = true; keepFolder(f);
  }
  for (const n of notebook.notes.filter((x) => x.sealed)) {
    if (n.rest) {
      // locked on this device only (atRest): its words, and the server's copy it started from, come back as they were
      if (!vault.key) continue;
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
    Object.assign(n, got, { sealed: false });
    // (one written in here and not sent yet: what it started from isn't known, and its own words aren't taken for that)
    if (!n.base && !n.dirty) n.base = copyOf(n);
    if (old && !n.dirty) { n.dirty = true; notebook.state = "saving"; later(300); }
    // (words typed just before the page closed, kept by an older version in localStorage: now that its key is here, they
    // go back into the note, locked again, and leave localStorage)
    const last = db && readLast();
    if (last?.id === n.id && last.at >= (n.at ?? 0)) { Object.assign(n, { title: last.title ?? "", body: last.body ?? "", at: last.at, dirty: true }); changed(n); keep(n).then(() => dropLast(n.id)); continue; }
    keep(n);
  }
  encryptLeftOvers();
  resumeRekey();
  // (a book added in an encrypted folder that couldn't be sent before the app closed: now that its key is here, it goes)
  if (notebook.loaded) sendWaitingBooks();
}
// A note that should go to the server encrypted but is there as it was (a folder locked with the Notes password before
// 0.1.25 was only hidden, M-4): sent again, encrypted, once its key is here. Only ever towards encryption, never back.
function encryptLeftOvers() {
  if (!notebook.vault || !vault.key || noServer()) return;
  let n0 = 0;
  for (const n of notebook.notes) if (!n.gone && !n.sealed && !n.thin && !n.link && n.rev && !n.dirty && !n.enc && encOf(n) === 1) { n.dirty = true; keep(n); n0++; }
  for (const f of notebook.folders) if (!f.gone && !f.dirty && !f.enc && !f.sealedName && folderSealed(f)) { f.dirty = true; keepFolder(f); n0++; }
  if (n0) { notebook.state = "saving"; later(200); }
  sealBooks();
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
  for (const n of notebook.notes) if (n.enc === 2 && !n.sealed && !n.dirty && !n.link) Object.assign(n, { sealed: true, title: "", body: "" });
});
// A lock or encryption changed (a folder's or a note's): what's in it goes to the server again, locked the new way.
export function relocked(test) {
  for (const n of notebook.notes) if (!n.gone && !n.sealed && !unwritten(n) && test(n)) { n.dirty = true; n.enc = encOf(n); keep(n); }
  trashSealed = false;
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
    for (const n of notes) { fromDb(n); keptAs.set(n.id, n.thin ? "thin" : "full"); if (!(n.dirty && n.tab && n.tab !== page)) saw(n.id, n.at); }
    // typed in the last moment before the page closed, when the database had no time left (see leave())
    // (one with a password of its own isn't put in readable: it waits for its key, unsealAll; only older versions kept those here)
    const last = readLast();
    if (last && !ownLocked(last, folders)) {
      const i = notes.findIndex((n) => n.id === last.id);
      if (i < 0 || last.at >= notes[i].at) { if (i < 0) notes.push(last); else notes[i] = last; saw(last.id, last.at); await db.put("notes", last).then(() => dropLast(last.id)).catch(noted("The last words typed couldn't be moved into the device's database (they stay kept beside it)")); }
      else dropLast(last.id);
    }
    await claimLeft(notes);
    const kept = JSON.parse(localStorage.getItem(SETTINGS()) ?? "null");
    if (kept) Object.assign(notebook, { settings: cleanAccount(kept.settings), settingsDirty: !!kept.dirty, vault: kept.vault ?? null, caps: Array.isArray(kept.caps) ? kept.caps : [] });
    // the notes' key, if this device keeps it (core/vault.js); Notes starts locked when it's set to
    await loadKey(db.name);
    await checkGen(kept?.vault);
    vault.appLocked = notebook.settings.lock === "app" && !!notebook.vault;
    takeOver({ settings: kept?.settings, folders, notes });
    if (noServer()) tookOver();
    if (!watching) { watching = true; watchAway(() => accountNow.value.autolock, () => notebook.settings.lock === "app" && !!notebook.vault); bioCheck(); }
    // (R1-6) a device with nothing saved yet waits for the server's first answer before it says "No notes yet"
    Object.assign(notebook, { notes, folders, loaded: true, firstPull: !notes.length && !folders.length && !noServer() && session.status !== "out" });
    unsealAll();
    if (notes.some((n) => n.dirty)) notebook.state = noServer() ? "saved" : "here";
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
  const k = notebook.loaded ? notebook : settingsKept();
  return !!k?.vault && (!vault.key || (!notebook.loaded && k.settings?.lock === "app"));
}
const keepSettings = () => mark(SETTINGS(), JSON.stringify({ settings: notebook.settings, dirty: notebook.settingsDirty, vault: notebook.vault, caps: notebook.caps }));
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
  const own = encOf(n) === 2 && !n.sealed, rest = !own && atRest(n) ? vault.key : null, pics = own || rest ? pictureIds(n.body) : undefined, bks = own || rest ? bookIds(n.body) : undefined;
  const ownKey = own ? keyOf(n, 2) : null; // (now too: it may be locked again before its turn to be written)
  writes = writes.then(async () => {
    // one with a password of its own is kept locked here too (its words only ever on the page, while it's unlocked)
    if (own) {
      const key = ownKey ?? keyOf(n, 2);
      if (key) { n.cipher = await sealWith(key, JSON.stringify({ t: n.title, b: n.body }), n.id); n.enc = 2; }
      Object.assign(v, { title: "", body: "", base: null, cipher: n.cipher, enc: 2, sealed: true, pics, bks });
    } else if (rest) {
      Object.assign(v, { title: "", body: "", base: null, rest: await sealWith(rest, JSON.stringify({ t: v.title, b: v.body, base: v.base })), sealed: true, pics, bks });
    }
    // (another tab of Notes on this device may have kept an edit here that it couldn't send yet: a copy of this page
    // that isn't changed itself never goes over it; this page takes that edit in instead, and sends it, S-2)
    if (!v.dirty && !v.gone) {
      const cur = await db.get("notes", v.id).catch(() => null);
      // (this page's own older copy, from before a restart or a settled conflict, is written over: left, it came back at
      // the next start and made another conflict copy, review of hard1)
      if (cur?.dirty && !cur.gone && cur.tab !== page && (cur.at ?? 0) > (v.at ?? 0) && !sameNote(cur, v) && !hadIt(cur)) { takeInLeft(n, cur); return; }
    }
    return db.put("notes", v);
  }).then(() => {
    if (!db.kept) notebook.state = noServer() ? "failed" : notebook.state;
    else if (noServer()) notebook.state = "saved";
  }).catch((e) => { notebook.state = "failed"; logError("A note couldn't be kept on this device", e); });
  return writes;
}
export const keepNow = (id) => keep(noteById(id));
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
    if ((encOf(n) === 2 && !n.sealed) || atRest(n)) { keep(n); continue; }
    clearTimeout(waiting.get(n.id)); waiting.delete(n.id);
    const v = toDb(n); saw(v.id, v.at);
    keptAs.set(n.id, v.thin ? "thin" : "full");
    plainOnes.push(v);
  }
  if (!plainOnes.length) return writes;
  writes = writes.then(async () => {
    // (never over another tab's unsent edit: S-2)
    const unsent = new Map((await db.all("notes").catch(() => [])).filter((x) => x.dirty && !x.gone).map((x) => [x.id, x]));
    const go = plainOnes.filter((v) => !unsent.has(v.id) || v.dirty);
    // (this page's own older copy is written over, as in keep())
    for (const v of plainOnes.filter((v) => unsent.has(v.id) && !v.dirty)) { const cur = unsent.get(v.id); if (hadIt(cur)) { go.push(v); continue; } const n = noteById(v.id); if (n) takeInLeft(n, cur); }
    return db.putMany("notes", go);
  }).catch((e) => { notebook.state = "failed"; logError("Notes from the server couldn't be kept on this device", e); });
  return writes;
}
function changed(n) {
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
    if (!ownLocked(n) && !atRest(n)) mark(LAST(), JSON.stringify(n)); // (too long for it: the database write below is usually in time)
    keep(n).then(() => dropLast(n.id));
  }
  if (!noServer()) syncNotebook();
}
addEventListener("pagehide", leave);
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && leave());

// ---- words typed in a linked file that its file doesn't have yet (core/linked.js) ----
// A linked note's words are kept in its file, not here. Until the file has what was typed, it waits on this device, so
// closing Notes (or a server that is away) never loses it: kept among the versions, each page of Notes its own, and
// locked as the note is. rec: what core/linked.js needs to put it in the file later.
const LAST_TYPED = () => "notes:linked-last:" + db.name;
const lastTyped = () => { try { return JSON.parse(localStorage.getItem(LAST_TYPED()) ?? "{}"); } catch { return {}; } };
const dropLastTyped = (id, at = Infinity) => { const all = lastTyped(); if (!all[id] || all[id].at > at) return; delete all[id]; if (Object.keys(all).length) mark(LAST_TYPED(), JSON.stringify(all)); else localStorage.removeItem(LAST_TYPED()); };
const typedId = (id) => `${TYPED}${id}:${page}`;
// closing: the page is going away, so it goes in localStorage too, which is written at once (as leave() does)
export function keepTypedHere(n, rec, closing = false) {
  const enc = encOf(n), key = keyOf(n, enc), readable = !enc || (enc === 1 && remembers());
  if (!db || (!readable && !key)) return writes;
  const v = { id: typedId(n.id), of: n.id, tab: page, at: Date.now(), enc: readable ? 0 : enc, pics: pictureIds(rec.body) }, text = JSON.stringify(rec);
  if (closing && readable) mark(LAST_TYPED(), JSON.stringify({ ...lastTyped(), [v.id]: { ...v, text } }));
  return (writes = writes.then(async () => {
    await db.put("versions", { ...v, text: readable ? text : await sealWith(key, text) });
    if (closing && db.kept) dropLastTyped(v.id, v.at);
  }).catch(noted("Words typed in a linked file couldn't be kept on this device")));
}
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
// A note's, newest first, now this page's to put in the file (dropTyped once they're safe). null: they're locked and the
// key isn't here. n: the note, or only its id when it has left Notes.
export async function takeTyped(n) {
  await writes;
  const rows = await claimed(async () => {
    const mine = (await typedRows()).filter((x) => x.of === n.id);
    for (const x of mine) { await db.put("versions", { ...x, tab: page }); dropLastTyped(x.id, x.at); }
    return mine;
  });
  const out = [];
  for (const x of rows) {
    try { out.push({ ...JSON.parse(!x.enc ? x.text : x.enc === 1 ? (await openNotesText(notebook.vault, x.text)).text : await openWith(keyOf(n, 2), x.text)), row: x.id }); }
    catch { return null; }
  }
  return out;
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
export function undelete(n) {
  const have = notebook.notes.find((x) => x.id === n.id);
  // the server has let go of it: it goes there as a new one
  if (have) { Object.assign(have, { gone: false, dirty: true }); delete have.deleted; changed(have); }
  else { const back = { ...n, gone: false, dirty: true, rev: 0, base: null }; notebook.notes.push(back); changed(notebook.notes.at(-1)); }
}

const keepFolder = (f) => (writes = writes.then(() => db.put("folders", plain(f))).catch(() => { notebook.state = "failed"; }));
// A new folder, or a change to one: { name, parent, set, lock }. A subfolder's folder must be a top one (one level).
export function saveFolder(name, id = crypto.randomUUID(), more = {}) {
  let f = notebook.folders.find((x) => x.id === id);
  const parentOk = (p) => p && canNest(notebook.folders, id, p);
  if ("parent" in more) more.parent = parentOk(more.parent) ? more.parent : null;
  // this device's own settings stay here; only encryption and the lock go with the folder (core/deviceSets.js)
  if ("set" in more) {
    const mine = deviceOnly(more.set);
    if (Object.keys(mine).length) dev.folders[id] = mine; else delete dev.folders[id];
    more.set = { ...deviceOnly(f?.set), ...withoutDevice(more.set) };
    if (f && Object.keys(more).every((k) => JSON.stringify(f[k] ?? null) === JSON.stringify(more[k] ?? null)) && (name == null || name === f.name)) { rekeep(); return id; }
  }
  if (f) Object.assign(f, { name: name ?? f.name, ...more, dirty: true });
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
  notebook.settingsDirty = !noServer();
  keepSettings();
  if ("offline" in patch) rekeep();
  later(100);
}
// The Notes password's record (core/vault.js): kept here, and on the server (where every device finds it). old: the
// record's check before, which the server wants, so only a device that knew the old password can change it.
export async function saveVault(record, old = null) {
  if (!noServer()) await call("notebook/vault", { method: "PUT", body: { vault: record, old, from: page } });
  notebook.vault = record;
  keepSettings();
}
export function vaultName() { return db?.name ?? null; }

// The folder goes. Its subfolders move up to the top; its notes stay, in the folder it was in (or in none). The server
// does the same with its copies.
export function deleteFolder(id) {
  const f = notebook.folders.find((x) => x.id === id);
  if (!f) return;
  const up = f.parent ?? null;
  const movedUp = { folders: notebook.folders.filter((c) => c.parent === id).map((c) => c.id), notes: notebook.notes.filter((n) => n.folder === id && !n.gone).map((n) => n.id) };
  for (const c of notebook.folders) if (c.parent === id) { c.parent = up; keepFolder(c); }
  for (const n of notebook.notes) if (n.folder === id) { n.folder = up; if (n.base) n.base.folder = up; keep(n); }
  Object.assign(f, { gone: true, dirty: true });
  if (noServer()) {
    const was = localTrash(); was.unshift({ id, name: f.name, parent: up, set: f.set ?? {}, deleted: Date.now(), folders: notebook.folders.filter((c) => c.parent === up && movedUp.folders.includes(c.id)).map((c) => c.id), notes: movedUp.notes });
    localStorage.setItem(TRASH_FOLDERS, JSON.stringify(was.filter((x) => Date.now() - x.deleted <= KEEP_DELETED).slice(0, 200))); notebook.folders = notebook.folders.filter((x) => x !== f); writes = writes.then(() => db.remove("folders", id)).catch(noted("Something deleted couldn't be cleared from this device")); return; }
  mark(UNSENT, "1");
  keepFolder(f);
  later(100);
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
// folder. false: a folder couldn't be put back (reviveFolder); the notes come back all the same.
export async function reviveDeleted(folders, notes) {
  let all = true;
  for (const f of folders) await reviveFolder(f).catch(() => { all = false; });
  for (const n of notes) {
    undelete(n);
    if (notebook.folders.some((f) => f.id === n.folder && !f.gone)) editNote(n.id, { folder: n.folder }, { touch: false });
  }
  return all;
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
  const first = (l) => l.sort((a, b) => own(b) - own(a) || (a.id < b.id ? -1 : 1))[0];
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
  const v = { id: `${n.id}:${n.at}`, note: n.id, at: n.at, by: n.by?.edited ?? null, title: n.title ?? "", body: n.body ?? "", type: n.type, enc: 0, size: String(n.body ?? "").length };
  writes = writes.then(async () => {
    await db.put("versions", v);
    const mine = (await db.all("versions")).filter((x) => x.note === n.id).sort((a, z) => z.at - a.at);
    for (const x of mine.slice(KEEP_HERE)) await db.remove("versions", x.id);
  }).catch(noted("A version of a note couldn't be kept on this device"));
}
export async function versionList(n) {
  if (noServer()) return (await db.all("versions").catch(() => [])).filter((x) => x.note === n.id).sort((a, z) => z.at - a.at).map(({ body, ...v }) => v);
  if (n.dirty) await push().catch(() => {});
  return (await call(`notebook/versions?id=${n.id}`)).versions ?? [];
}
// One version with its words: { title, body, type } or { shut: true } when this device has no key for it
export async function versionOf(n, at) {
  const v = noServer() ? await db.get("versions", `${n.id}:${at}`) : await call(`notebook/version?id=${n.id}&at=${at}`);
  if (!v) throw new Error("gone");
  if (!v.enc) return { title: v.title ?? "", body: v.body ?? "", type: v.type ?? n.type, at: v.at, by: v.by };
  const open = await unsealed({ ...n, enc: v.enc, cipher: v.body, body: v.body });
  return open ? { ...open, type: v.type ?? n.type, at: v.at, by: v.by } : { shut: true, at: v.at, by: v.by, type: v.type };
}
// Back to an earlier version: it becomes the note's words (what was there becomes a version itself, as any change)
export function restoreVersion(n, v) {
  if (noServer()) keepVersionHere({ ...n, at: Math.min(n.at, Date.now() - SESSION - 1) });
  else n.keepWas = true;
  // (a linked note's versions are only its name's: its words are in its file, which stays as it is)
  editNote(n.id, { title: v.title, ...(n.link ? {} : { body: v.body }), ...(v.type && v.type !== n.type ? { type: v.type } : {}) });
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
    if (cipher == null && keyOf({ ...n, set: n.set ?? {} }, n.enc)) cipher = (await call(`notebook/trash/note?id=${encodeURIComponent(n.id)}`).catch(() => null))?.cipher ?? null;
    const got = cipher ? await unsealed({ id: n.id, enc: n.enc, cipher, folder: n.folder ?? null, set: n.set ?? {}, lock: n.lock ?? null }) : null;
    if (got) Object.assign(out, { enc: 0, title: got.title, start: startOf({ body: got.body }), body: got.body });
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
let trashSealed = false;
async function sealTrash() {
  if (trashSealed || !notebook.vault || !vault.key || noServer() || !notebook.caps.includes("trash-seal")) return;
  trashSealed = true;
  const { notes = [] } = await call("notebook/trash");
  for (const n of notes) {
    const folder = notebook.folders.some((f) => f.id === n.folder && !f.gone) ? n.folder : null;
    // (one encrypted with the notes' earlier key: encrypted again with the current one, M-6)
    if (n.enc === 1) {
      const cipher = n.cipher ?? (await call(`notebook/trash/note?id=${encodeURIComponent(n.id)}`).catch(() => null))?.cipher;
      const got = cipher ? await openNotesText(notebook.vault, cipher, n.id).catch(() => null) : null;
      if (!got?.old) continue;
      const name = n.folderNameEnc && n.folderName ? await openNotesText(notebook.vault, n.folderName).catch(() => null) : null;
      await call("notebook/trash/seal", { method: "POST", body: { id: n.id, body: await sealWith(vault.key, got.text, n.id), rekey: true, ...(name ? { folderName: await sealWith(vault.key, name.text) } : {}), from: page } });
      continue;
    }
    if (n.enc || encOf({ id: n.id, folder, set: {} }) !== 1) continue;
    const { title = "", body = "" } = await call(`notebook/trash/note?id=${encodeURIComponent(n.id)}`);
    const pics = pictureIds(body);
    for (const id of pics) {
      const res = await pictureThere(id);
      if (res?.ok && !res.headers.get("content-type")?.startsWith("application/octet-stream")) await call("notebook/picture?id=" + id + "&enc=1", { method: "POST", body: await sealFile(vault.key, await res.blob()) });
    }
    const name = n.folderName && !n.folderNameEnc && notebook.caps.includes("folder-names") ? await sealWith(vault.key, n.folderName) : undefined;
    await sealVersions(n.id); // (its versions too, before the readable ones go: review of hard1)
    await call("notebook/trash/seal", { method: "POST", body: { id: n.id, body: await sealWith(vault.key, JSON.stringify({ t: title, b: body }), n.id), pictures: pics, ...(name ? { folderName: name } : {}), from: page } });
  }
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
  for (const n of notebook.notes) if (!n.gone && !n.sealed && !n.thin && !n.link && n.rev && encOf(n) === 1 && !n.dirty) { n.dirty = true; keep(n); n0++; }
  for (const n of notebook.notes) if (!n.gone && !n.sealed && atRest(n)) keep(n); // (locked here again with the new key)
  for (const f of notebook.folders) if (!f.gone && f.enc && !f.sealedName && !f.dirty) { f.dirty = true; keepFolder(f); n0++; }
  trashSealed = false;
  await writes;
  if (n0) { notebook.state = "saving"; later(100); }
  if (noServer()) { localStorage.removeItem(REKEY()); return; }
  // the pictures of encrypted notes, locked again (one at a time, after the words)
  const pics = new Set(notebook.notes.filter((n) => !n.gone && !n.sealed && encOf(n) === 1).flatMap((n) => pictureIds(n.body)));
  for (const id of pics) {
    const res = await pictureThere(id);
    if (!res?.ok || !res.headers.get("content-type")?.startsWith("application/octet-stream")) continue;
    const got = await openNotesFile(notebook.vault, await res.blob(), "image/webp").catch(() => null);
    if (got?.old) await rekeyPicture(id, got.blob);
  }
  // versions too, of the notes and of Recently deleted's (review of hard1: the earlier keys go in time, the history stays)
  const ids = notebook.notes.filter((n) => !n.gone && !n.link && n.rev && encOf(n) === 1).map((n) => n.id);
  if (notebook.caps.includes("version-seal")) for (const t of (await call("notebook/trash").catch(() => null))?.notes ?? []) if (t.enc === 1) ids.push(t.id);
  for (const id of ids) await sealVersions(id);
  // and the book files of encrypted notes
  await sealBooks(true);
  // (the pass is done: the notes it marked are kept as waiting to be sent; a stop before here starts it again)
  localStorage.removeItem(REKEY());
}
// (review of hard1) A note's versions on the server, encrypted there with the notes' current key: the readable ones
// (before the note itself goes encrypted, so turning encryption on keeps its history) and those locked with one of
// the earlier keys (M-6). One with a password of its own stays as it is. Done again, it changes nothing.
async function sealVersions(id) {
  if (noServer() || !vault.key || !notebook.caps.includes("version-seal")) return;
  const list = (await call(`notebook/versions?id=${id}`).catch((e) => { if (e.status === 404) return null; throw e; }))?.versions ?? [];
  for (const v of list) {
    if (v.enc === 2) continue;
    const got = await call(`notebook/version?id=${id}&at=${v.at}`).catch((e) => { if (e.status === 404) return null; throw e; });
    if (!got) continue;
    let text;
    if (!got.enc) text = JSON.stringify({ t: got.title ?? "", b: got.body ?? "" });
    else { const o = await openNotesText(notebook.vault, got.body, id).catch(() => null); if (!o?.old) continue; text = o.text; }
    await call("notebook/version/seal", { method: "POST", body: { id, at: v.at, body: await sealWith(vault.key, text, id), from: page } });
  }
}
async function rekeyPicture(id, blob) {
  if (noServer() || !vault.key) return;
  await call("notebook/picture?id=" + id + "&enc=1&rekey=1", { method: "POST", body: await sealFile(vault.key, blob) });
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
      notebook.folders.push({ id: rec.id, name: rec.name, parent, set: rec.set ?? {}, dirty: false }); keepFolder(notebook.folders.at(-1));
      for (const c of notebook.folders) if (rec.folders.includes(c.id) && (c.parent ?? null) === parent) { c.parent = rec.id; keepFolder(c); }
      for (const n of notebook.notes) if (rec.notes.includes(n.id) && (n.folder ?? null) === parent) { n.folder = rec.id; keep(n); }
      localStorage.setItem(TRASH_FOLDERS, JSON.stringify(localTrash().filter((x) => x.id !== rec.id)));
    } else {
      const n = notebook.notes.find((x) => x.id === item.id && x.gone); if (!n) return;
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
  for (const n of notebook.notes) if (n.enc) for (const id of pictureIds(n.body)) if (seen.has(id)) { URL.revokeObjectURL(seen.get(id)); seen.delete(id); }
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
  let blob = (await db.get("pictures", id).catch(() => null))?.blob;
  if (blob || noServer()) return blob ? { blob } : null;
  const res = await pictureThere(id);
  if (!res?.ok) return null;
  blob = await res.blob();
  const locked = !!res.headers.get("content-type")?.startsWith("application/octet-stream");
  // a locked note's picture: opened with the key of the note that shows it
  if (locked) {
    const shows = notebook.notes.find((n) => !n.gone && !n.sealed && pictureIds(n.body).includes(id));
    const key = shows ? keyOf(shows, shows.enc) : null;
    try {
      if (key && shows.enc === 1) {
        const got = await openNotesFile(notebook.vault, blob, "image/webp");
        // (locked with the notes' earlier key: locked again with the current one, M-6)
        if (got.old) rekeyPicture(id, got.blob).catch(noted("A picture couldn't be locked with the new key"));
        blob = got.blob;
      } else blob = key ? await openFile(key, blob, "image/webp") : null;
    } catch { blob = null; }
    if (!blob) return null;
    if (shows.enc === 2) return { blob, ownLocked: true }; // never kept here unlocked
  }
  // kept here only when a note that's kept here shows it (sentLocked: the server's copy is locked already, S-9)
  if (notebook.notes.some((n) => !n.gone && keptHere(n) && pictureIds(n.body).includes(id))) db.put("pictures", { id, blob, at: Date.now(), sent: true, sentLocked: locked }).catch(noted("A picture couldn't be kept on this device"));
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
const pictureThere = (id) => fetch(api("notebook/picture?id=" + id), { headers: token() ? { authorization: "Bearer " + token() } : {}, signal: AbortSignal.timeout?.(180_000) }).then((r) => (/^text\/html/i.test(r.headers?.get?.("content-type") ?? "") ? null : r)).catch(() => null);
const lockedThere = new Set(); // pictures known to be locked on the server already (this visit)
const refused = new Set(); // pictures the server had no room for: asked again when Notes is next opened, not at every save
// key: the picture is in a locked note, so it goes locked too
async function sendPicture(id, again = false, key = null) {
  if (refused.has(id)) return;
  let p = await db.get("pictures", id).catch(() => null);
  // a locked note's picture that this device never had (added on another device before encryption was turned on):
  // read from the server, and sent back locked if it's there as it was (functionality audit S-9)
  if (!p && key && !refused.has(id) && !lockedThere.has(id)) {
    const res = await pictureThere(id);
    if (!res?.ok) return;
    if (res.headers.get("content-type")?.startsWith("application/octet-stream")) { lockedThere.add(id); return; }
    p = { id, blob: await res.blob(), at: Date.now(), sent: true, sentLocked: false, fromServer: true };
  }
  if (!p || p.locked || (p.sent && !again && (!key || p.sentLocked))) return;
  // a picture the server won't take (too many of them) must not hold back the words around it
  try { await call("notebook/picture?id=" + id + (key ? "&enc=1" : ""), { method: "POST", body: key ? await sealFile(key, p.blob) : p.blob }); }
  catch (e) {
    if (e.status !== 413 && e.status !== 415) throw e;
    refused.add(id);
    if (!p.refused) toast("A picture stays on this device only", { message: "Your notes have no room left for pictures on the server.", level: "warn" });
    await db.put("pictures", { ...p, sent: false, refused: true }).catch(noted("A picture couldn't be kept on this device"));
    return;
  }
  if (p.fromServer) return; // (not kept here: it wasn't before)
  await db.put("pictures", { ...p, sent: true, refused: false, sentLocked: !!key }).catch(noted("A picture couldn't be kept on this device"));
}
let retried = false;
async function retryPictures() {
  if (retried) return;
  const used = new Set(notebook.notes.filter((n) => !n.gone).flatMap((n) => pictureIds(n.body)));
  for (const p of await db.all("pictures").catch(() => [])) if (p.refused && used.has(p.id)) await sendPicture(p.id);
  retried = true;
}
// Pictures in no note any more go a day later, when the app is next opened.
async function dropPictures() {
  // without a server, a deleted note waits here 30 days (Recently deleted), then goes with its pictures
  if (noServer()) for (const n of notebook.notes.filter((x) => x.gone && Date.now() - (x.deleted ?? 0) > KEEP_DELETED)) { notebook.notes = notebook.notes.filter((x) => x !== n); db.remove("notes", n.id).catch(noted("Something deleted couldn't be cleared from this device")); }
  // (with one, a deleted note waits here only if the server has no room for it: as long)
  else for (const n of waitsHere()) if (Date.now() - (n.deleted ?? n.at) > KEEP_DELETED) { n.forget = true; keep(n); }
  const live = notebook.notes.filter((n) => !n.gone || n.dirty || noServer()); // (dirty: deleted, and its words or pictures may still have to go)
  // (R) a book's file in no note any more goes a day later too. A note locked on this device names its books beside it
  // (bks); one whose books aren't known (locked by an older version) says nothing about which are used: none go
  if (!live.some((n) => n.sealed && !Array.isArray(n.bks))) {
    const books = new Set(live.flatMap((n) => (n.sealed ? n.bks : bookIds(n.body))));
    for (const b of await db.all("books").catch(() => [])) if (!books.has(b.id) && Date.now() - b.at > 86_400_000) db.remove("books", b.id).catch(() => {});
  }
  // a locked note whose pictures aren't known (kept by an older version) says nothing about which are used: none go
  if (live.some((n) => n.sealed && !Array.isArray(n.pics))) return;
  const used = new Set(live.flatMap((n) => (n.sealed ? n.pics : pictureIds(n.body))));
  for (const v of await db.all("versions").catch(() => [])) if (v.id.startsWith(TYPED)) for (const id of v.pics ?? []) used.add(id);
  for (const p of await db.all("pictures").catch(() => [])) if (!used.has(p.id) && Date.now() - p.at > 86_400_000) db.remove("pictures", p.id).catch(noted("Something deleted couldn't be cleared from this device"));
}

// ---- (R) books: a note of type "book" whose words name its file (lib/books.js). The file is kept on this device in its
// own store (as it came, up to 500 MB) and sent to the server after the note, by itself and one at a time; a device that
// doesn't have it reads it from the server in pieces (core/rangeFile.js), and keeps a copy once it's opened when the
// note is kept on this device. In an encrypted folder the file goes locked, in pieces, and is opened here piece by piece.
export const bookState = reactive({ sending: {}, keeping: {} }); // file id → 0..1 while it's being sent / kept here
// What a file is (null: not a book): { kind } | { drm } | { cant }. Zips are looked into.
export async function bookKind(file) {
  const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  let got = sniff(head, file.name);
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
export async function giveBookFile(id, file) {
  const was = bookOf(noteById(id)?.body);
  if (!was) return { error: "This book isn't in Notes any more." };
  const kept = await keepBookFile(file);
  if (kept.error) return kept;
  editNote(id, { body: bookBody({ ...was, file: kept.file, kind: kept.kind, size: kept.size }) }, { touch: false });
  if (!was.cover) describeBook(id, kept.blob, kept.kind, file.name, { title: false });
  return {};
}
// Keeps a picked file as a book's: { file (its id), kind, size, blob } or { error }
async function keepBookFile(file, kind = null) {
  await ensureNotebook();
  if (!file?.size) return { error: "The file is empty." };
  if (file.size > MAX_BOOK) return { error: "It's larger than 500 MB." };
  const got = kind ? { kind } : await bookKind(file).catch(() => null);
  if (!got?.kind) return { error: cantSay(got) };
  const fileId = crypto.randomUUID();
  // (kept as a Blob of its own, not the picked file, which can go when the page forgets it)
  const blob = file instanceof RangeFile ? await file.blob() : new Blob([file], { type: KINDS[got.kind].mime });
  try { await db.put("books", { id: fileId, blob, kind: got.kind, size: blob.size, at: Date.now(), sent: false }); } catch { return { error: "There's no room left on this device." }; }
  return { file: fileId, kind: got.kind, size: blob.size, blob };
}
// ---- books in a backup (core/backup.js) ----
// A book's file as a Blob that is on the disk, not in memory: this device's own, or the server's, kept here for the
// while (dropPictures clears it a day later, clearSpool before the next backup)
const SPOOL = "backup:";
export async function bookForBackup(n) {
  const f = await bookFile(n, { keep: false });
  if (!(f instanceof RangeFile)) return f;
  const id = SPOOL + crypto.randomUUID();
  await db.put("books", { id, blob: await f.blob(), size: f.size, at: Date.now(), sent: true });
  return (await db.get("books", id)).blob;
}
export async function clearSpool() { for (const b of await db.all("books").catch(() => [])) if (b.id.startsWith(SPOOL)) await db.remove("books", b.id).catch(() => {}); }
// Is a book's file anywhere it can be read from? true, false, or null: the server can't say now
export async function bookThere(fileId) {
  await ensureNotebook();
  if ((await db.get("books", fileId).catch(() => null))?.blob) return true;
  if (noServer()) return false;
  const res = await bookAsked(fileId);
  return res?.ok ? true : res?.status === 404 ? false : null;
}
// A book's file put back from a backup, under its own id (as putPicture). It's sent after the note that names it.
export async function putBookFile(id, blob, kind) {
  await db.put("books", { id, blob, kind, size: blob.size, at: Date.now(), sent: false });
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
  const here = await db.get("books", b.file).catch(() => null);
  if (here?.blob) return new File([here.blob], name, { type });
  if (noServer()) throw Object.assign(new Error("This book's file isn't on this device. If you have the file, add it here."), { cant: true, missing: true });
  const enc = n.enc || encOf(n);
  let key = enc ? await bookKeys(n, enc) : null;
  if (enc && !key) return null;
  // (a file sent before its note was encrypted is still as it came on the server, until it's locked: sealBooks)
  if (key && notebook.caps.includes("book-seal") && (await bookOnServer(b.file))?.enc === "0") key = null;
  const f = new RangeFile({ size: b.size, name, type, key, read: bookReader(b.file) });
  // (review) its file gone from the server: say so plainly, never a blank page (a first byte is read to know)
  try { await f.slice(0, Math.min(1, b.size || 1)).bytes(); }
  catch (e) {
    throw Object.assign(new Error(e?.status === 404 ? "This book's file is missing on the server, so it can't be opened here. It may still be on the device that added it. If you have the file, add it here." : "The server can't be reached now, so this book can't be opened here."), { cant: true, missing: e?.status === 404 });
  }
  // kept here once it's opened, when the note is kept on this device (never one with a password of its own, unlocked)
  if (keep && keptHere(n) && enc !== 2) keepBook(b.file, f, b.kind);
  return f;
}
const bookReader = (fileId) => urlReader(new URL(api("notebook/book?id=" + fileId), location.href).href, () => (token() ? { authorization: "Bearer " + token() } : {}));
// The keys a book's file may be locked with: the note's own, or the notes' key and, after a new Notes password, the
// earlier ones (M-6: a file not locked again yet still opens)
async function bookKeys(n, enc) {
  const key = keyOf(n, enc);
  return key && enc === 1 ? [key, ...(await oldKeys(notebook.vault).catch(() => []))] : key;
}
// What the server has of a book's file: { enc: "1" locked on a device, "0" as it came, null an older server } (null: not there)
const bookAsked = (fileId) => fetch(api("notebook/book?id=" + fileId), { headers: { ...(token() ? { authorization: "Bearer " + token() } : {}), range: "bytes=0-0" }, cache: "no-store" }).catch(() => null);
async function bookOnServer(fileId) {
  const res = await bookAsked(fileId);
  if (!res?.ok) return null;
  return { enc: res.headers.get("x-book-enc") ?? null };
}
// The book files of encrypted notes, on the server locked with the notes' current key (or the note's own): one sent
// before its note was encrypted, as it came, is locked now; after a new Notes password (rekey, M-6), one locked with an
// earlier key is locked again with the new one. One at a time; each is looked at once while the app is open.
const booksSealed = new Set();
let booksRun = Promise.resolve();
const sealBooks = (rekey = false) => (booksRun = booksRun.then(() => sealBooksNow(rekey)));
async function sealBooksNow(rekey) {
  if (noServer() || !notebook.caps.includes("book-seal")) return;
  if (rekey) booksSealed.clear();
  // (only a note that is on the server encrypted already: a device that reads it as it was reads its file as it was)
  for (const n of notebook.notes.filter((x) => !x.gone && !x.sealed && !x.link && x.rev && x.enc > 0 && encOf(x) === x.enc && (rekey || !x.dirty))) {
    const b = bookOf(n.body), enc = n.enc, key = keyOf(n, enc);
    if (!b || !key || booksSealed.has(b.file)) continue;
    try {
      const there = await bookOnServer(b.file);
      if (!there?.enc) continue; // not there yet (it goes locked after its note: sendBook), or an older server
      let plain = null;
      if (there.enc === "0") plain = (await db.get("books", b.file).catch(() => null))?.blob ?? (await new RangeFile({ size: b.size, read: bookReader(b.file) }).blob());
      else if (enc === 1) {
        const f = new RangeFile({ size: b.size, key: await bookKeys(n, enc), read: bookReader(b.file) });
        await f.slice(0, 1).bytes();
        if (f.sealedKey !== key) plain = (await db.get("books", b.file).catch(() => null))?.blob ?? (await f.blob());
      }
      if (plain && plain.size === b.size) await call(`notebook/book?id=${b.file}&size=${b.size}&enc=1&rekey=1`, { method: "POST", body: await sealPieces(sealBytes, key, plain) });
      booksSealed.add(b.file);
    } catch (e) { noted("A book's file couldn't be locked on the server yet (tried again later)")(e); }
  }
}
// Is the book's file on this device?
export async function bookHere(n) { const b = bookOf(n?.body); return !!(b && (await ensureNotebook(), await db.get("books", b.file).catch(() => null))?.blob); }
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
async function sendBook(fileId, noteId) {
  const rec = await db.get("books", fileId).catch(() => null);
  const n = notebook.notes.find((x) => x.id === noteId);
  if (!rec?.blob || !n) return;
  const enc = encOf(n), key = keyOf(n, enc);
  if (enc && !key) return;
  bookState.sending[fileId] = 0;
  try {
    const body = key ? await sealPieces(sealBytes, key, rec.blob, (p) => (bookState.sending[fileId] = p * 0.2)) : rec.blob;
    const r = await sendFile(`notebook/book?id=${fileId}&size=${rec.blob.size}${key ? "&enc=1" : ""}`, body, { onprogress: (p) => (bookState.sending[fileId] = (key ? 0.2 : 0) + p * (key ? 0.8 : 1)) });
    if (!r.ok || r.data?.ok !== true) throw Object.assign(new Error("not sent"), { status: r.status });
    await db.put("books", { ...rec, sent: true });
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
    if (b.sent || b.id in bookState.sending || bookQueue.some((q) => q.fileId === b.id)) continue;
    const n = notebook.notes.find((x) => !x.gone && x.rev && (x.sealed ? x.bks ?? [] : bookIds(x.body)).includes(b.id));
    if (n) queueBook(b.id, n.id);
  }
}
export { kindOfName };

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
      try { await push(); } catch (e) { if (e?.message !== "locked" || e.status !== 0) throw e; locked = e; }
      await pull();
      if (locked) { if (vault.key) throw locked; await push(); }
      await sealTrash().catch((e) => logError("Recently deleted couldn't be encrypted", e));
      wait = 0; notebook.away = 0; notebook.syncError = null;
      if (!notebook.notes.some((n) => n.dirty && !n.stuck) && !notebook.folders.some((f) => f.dirty && !f.stuck) && !notebook.settingsDirty) {
        const stuck = [...notebook.notes, ...notebook.folders].some((x) => x.stuck);
        notebook.state = stuck ? "here" : "saved";
        if (!stuck) localStorage.removeItem(UNSENT);
      } else later(notebook.notes.some((n) => n.gone && waitsKey(n)) && !notebook.notes.some((n) => n.dirty && !n.stuck && !(n.gone && waitsKey(n))) ? 15_000 : 300); // (only waiting for the password: no hurry)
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
// After signing in, before the Notes app is opened: what waits here goes out. Signing out takes the mark (UNSENT) away but
// keeps a database with something unsent, so the first time the database itself is asked.
let looked = false;
export async function sendUnsent() {
  const marked = localStorage.getItem(UNSENT), first = !looked;
  looked = true;
  if (marked || (first && await hasUnsent())) await syncNotebook();
}

async function push() {
  if (notebook.settingsDirty) {
    const sent = JSON.stringify(notebook.settings);
    await call("notebook/settings", { method: "PUT", body: { settings: notebook.settings, from: page } });
    if (JSON.stringify(notebook.settings) === sent) { notebook.settingsDirty = false; keepSettings(); }
  }
  // notes deleted here go first: a folder's deletion moves its notes up on the server (a new version of each), and a
  // note deleted after it would then look changed there and come back (functionality audit S-1, S-14)
  // (one the server never had goes last, with the live ones: its folder is there by then)
  for (const n of notebook.notes.filter((x) => x.dirty && x.gone && x.rev)) await sendNote(n);
  await settleArrivals();
  // top folders first: a subfolder's folder must be there before it
  for (const f of notebook.folders.filter((x) => x.dirty).sort((a, b) => levelOf(notebook.folders, a.id) - levelOf(notebook.folders, b.id))) {
    const name = f.name, was = JSON.stringify([f.name, f.parent, f.set, f.lock, f.link, f.order]);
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
      try { await call("notebook/folder", { method: "PUT", body: { id: f.id, name: out, ...(sealName ? { enc: 1 } : {}), parent: f.parent ?? null, set: f.set ?? {}, lock: f.lock ?? null, link: f.link ?? null, order: f.order ?? null, from: page } }); f.enc = sealName ? 1 : 0; }
      catch (e) {
        // deleted on another device meanwhile: it stays deleted (it's in Recently deleted), and leaves here too (S-15)
        if (e.status === 410) {
          notebook.folders = notebook.folders.filter((x) => x.id !== f.id);
          await db.remove("folders", f.id).catch(noted("Something deleted couldn't be cleared from this device"));
          toast(`“${f.name}” was deleted on another device`, { message: "It's in Recently deleted, with what was in it.", level: "warn", key: "folder-gone:" + f.id });
          continue;
        }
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
  for (const n of notebook.notes.filter((x) => x.dirty && !(x.sealed && x.rest && !x.gone))) { if (n.gone || canSend(n)) await sendNote(n); }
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
const canSend = (n) => encOf(n) === 0 || !!keyOf(n) || (n.enc === 2 && !!n.cipher);
// Words that wait for a key before they can go: locked on this device (rest), or to be encrypted with a key not here now
const waitsKey = (n) => unsentWords(n) && (!canSend(n) || (!!n.sealed && !!n.rest));
async function sendNote(n) {
  for (let tries = 0; n.dirty && tries < 5; tries++) {
    const sent = copyOf(n), at = n.at, gone = n.gone, first = gone && unsentWords(n);
    try {
      if (first && waitsKey(n)) return; // (it waits for its key, as a live one does: deleted now, its newest words would be lost)
      if (gone && !first) {
        if (n.rev) await call("notebook/delete", { method: "POST", body: { id: n.id, base: n.rev, from: page } });
        if (!n.gone) { Object.assign(n, { rev: 0, base: null }); continue; } // brought back meanwhile
        notebook.notes = notebook.notes.filter((x) => x.id !== n.id);
        await db.remove("notes", n.id).catch(noted("Something deleted couldn't be cleared from this device"));
        return;
      }
      const enc = n.link ? 0 : encOf(n), key = keyOf(n, enc), pics = n.link ? [] : pictureIds(n.body), books = n.link ? [] : bookIds(n.body);
      for (const id of pics) await sendPicture(id, false, key);
      // locked: the title and text go as one locked piece (a note with a password of its own: as kept here)
      let out = { ...sent, id: n.id, at, created: n.created, enc, by: n.by ?? null, ...(n.copyOf ? { copyOf: n.copyOf } : {}) };
      // a linked note's words are its file's (src/core/linked.js): the server only keeps where the file is
      if (n.link) out = { ...out, body: "", enc: 0 };
      if (enc) {
        if (enc === 2 && !key) await writes; // (locked a moment ago: its last words are still being locked, in keep())
        const cipher = enc === 2 && (!key || n.sealed) ? n.cipher : await sealWith(key, JSON.stringify({ t: sent.title ?? "", b: sent.body ?? "" }), n.id);
        if (enc === 2) n.cipher = cipher;
        out = { ...out, title: "", body: cipher, pictures: pics, books, lock: enc === 2 && lockOf(n).owner === n.id ? n.lock ?? null : null };
      }
      // (its words as the server has them, only locked again or moved: no new version of it, review of hard1)
      const sameWords = !!enc && n.enc === enc && !!n.base && !n.keepWas && n.base.title === sent.title && n.base.body === sent.body;
      n.enc = enc;
      // keep: a version is going back in (Version history): what the server has now is kept as a version first
      // (sealsVersions: turning encryption on, the server first asks for the note's readable versions encrypted, below)
      const send = crypto.randomUUID().slice(0, 8);
      n.tried = [...(n.tried ?? []), send].slice(-10);
      // (an encrypted one's words too, only in memory, as the note itself is; one that's locked here has none to hold)
      if (!n.sealed) unanswered.set(n.id, [...(unanswered.get(n.id) ?? []), { send, sent }].slice(-10));
      keep(n);
      const r = await call("notebook/note", { method: "PUT", body: { note: out, base: n.rev, from: page, send, sealsVersions: true, ...(sameWords ? { sameWords: true } : {}), ...(n.keepWas ? { keep: true } : {}) } });
      // (the folder it was sent to was deleted on another device: the server put it in none, and so does this device, S-16)
      // (not a folder this device still has, waiting to go out: its notes go now, and again once it's there)
      if (r.folder !== undefined && (r.folder ?? null) !== (sent.folder ?? null) && !n.link && !notebook.folders.some((f) => f.id === sent.folder && !f.gone)) {
        if ((n.folder ?? null) === (sent.folder ?? null)) n.folder = r.folder;
        sent.folder = r.folder;
      }
      answered(n);
      Object.assign(n, { rev: r.rev, base: sent, stuck: undefined, keepWas: undefined, unsent: undefined });
      n.dirty = !!n.gone || differs(n, sent);
      for (const id of r.missing ?? []) await sendPicture(id, true, key);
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
      if (e.status === 409 && e.data?.error === "versions-readable") { await sealVersions(n.id); continue; }
      if (e.status !== 409) throw e;
      let theirs = e.data?.note;
      if (!theirs) { answered(n); Object.assign(n, { rev: 0, base: null }); continue; } // deleted there, written in here: it stays
      let stale = false; // (theirs is locked with the notes' earlier key: what's settled goes with the current one, M-6)
      if (theirs.enc) { const { old, ...got } = (await unsealed({ ...theirs, cipher: theirs.body })) ?? {}; if (!("body" in got)) throw Object.assign(new Error("locked"), { status: 0 }); stale = !!old; theirs = { ...theirs, ...got }; }
      handIn();
      // (a linked note's words are its file's, and the server never has them: an empty text there is no change, and what's on
      // the page here stays)
      const fileWords = (x) => (n.link && x ? { ...x, body: n.body } : x);
      theirs = fileWords(theirs);
      const own = fileWords(ownSend(n, theirs));
      answered(n);
      if (own) n.base = own;
      if (n.link) n.base = fileWords(n.base ?? copyOf(theirs));
      if (n.gone && own && !differs(theirs, own)) { n.rev = theirs.rev; continue; } // (nobody else changed it: deleted it is)
      if (first) n.gone = false; // (written in on both: both are kept, below)
      if (n.gone) { Object.assign(n, copyOf(theirs), { gone: false, forget: undefined, stuck: undefined, dirty: false, rev: theirs.rev, base: copyOf(theirs), at: theirs.at }); break; } // the other way round
      const mineAt = n.at, label = `${n.by?.edited ?? deviceName}, ${new Date(mineAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
      const { note, copy, wasNamed } = settle(n.base, copyOf(n), copyOf(theirs), { label });
      const { at: _, ...fields } = note;
      Object.assign(n, fields, { rev: theirs.rev, base: copyOf(theirs), at: copy ? theirs.at : Math.max(n.at, theirs.at) }, copy && theirs.by ? { by: theirs.by } : {});
      n.dirty = differs(n, n.base) || stale;
      // both devices gave it another name: the other one is kept in its version history, and said
      if (wasNamed) {
        n.keepWas = true;
        toast("This note was also renamed on another device", { message: `It's called “${note.title}” now. The other name, “${wasNamed}”, is in its version history.`, level: "warn", key: "renamed:" + n.id });
      }
      if (copy) {
        // what was written here goes beside it, as a note of its own (CS-2), and the other devices are told (copyOf)
        const id = newNote(copy), c = noteById(id);
        Object.assign(c, copy, { dirty: true, at: mineAt, copyOf: n.id });
        keep(c);
        toast("This note was also changed on another device", { message: `That version keeps the name. What you wrote here is next to it, as “${copy.title}”.`, level: "warn", key: "conflict:" + n.id });
        again = true;
      }
    }
  }
  keep(n);
}

// A folder as the server gives it, as it's kept here (old: its name was locked with an earlier key)
const folderAsHere = async (f) => ({ ...(await folderName(f)), parent: f.parent ?? null, set: f.set ?? {}, lock: f.lock ?? null, link: f.link ?? null, order: f.order ?? null, enc: f.enc ? 1 : 0 });
const loose = new Set(); // notes the server itself has in a folder it doesn't have: read once, not at every sync
async function pull() {
  const { folders, notes, settings, vault, prefs, caps } = await call("notebook");
  notebook.caps = Array.isArray(caps) ? caps : [];
  // how Notes looks and is laid out, the same on every device of this account (core/prefs.js); an older server has none
  // (R) every device is its own: the look and the layout are no longer read from the server. The first time, this
  // device keeps the server's nickname and these settings as they were (core/deviceSets.js, core/prefs.js).
  if (!dev.done) { takeOver({ settings, folders, notes }); if (prefs?.nick && !notebook.prefs?.nick) notebook.prefs = { ...(notebook.prefs ?? {}), nick: prefs.nick }; tookOver(); }
  if (!notebook.settingsDirty && settings && JSON.stringify(cleanAccount(settings)) !== JSON.stringify(notebook.settings)) { notebook.settings = cleanAccount(settings); rekeep(); }
  notebook.vault = vault ?? null;
  // (the password was changed, or the recovery code used, on another device: the key kept here is forgotten, M-6)
  // (and this device sends its notes again with the new key once it's given: it may have sent some with the earlier one)
  if (await checkGen(notebook.vault)) {
    markRekey(notebook.vault?.gen ?? 0);
    toast("The Notes password was changed on another device", { message: "Type the new one to open your encrypted notes. What you wrote here stays on this device and goes as soon as you do.", level: "warn", life: 60_000, key: "key-changed" });
  }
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
    const { old, ...next } = await folderAsHere(f);
    if (old) { const it = have ?? null; if (it) { Object.assign(it, next, { dirty: true }); keepFolder(it); moved = true; continue; } }
    const KEYS = ["name", "sealedName", "parent", "set", "lock", "link", "order", "enc"], now = (x) => JSON.stringify(KEYS.map((k) => x[k] ?? (k === "set" ? {} : k === "enc" ? 0 : null)));
    if (have && now(have) === now(next)) continue;
    moved = true;
    if (have) Object.assign(have, next); else notebook.folders.push({ id: f.id, ...next });
    keepFolder(have ?? notebook.folders.at(-1));
  }
  if (moved) rekeep();
  const goneFolders = toRaw(notebook.folders).filter((x) => !x.dirty && !ids.has(x.id));
  // (a note here in a folder deleted on another device is read again: the server has it somewhere else now, S-16. Told by
  // the note, not by the folders that go just now: if the reading fails, the next sync must still know.)
  const known = new Set([...ids, ...toRaw(notebook.folders).filter((x) => x.dirty).map((x) => x.id)]), noFolder = (n) => !!n.folder && !known.has(n.folder);
  const stray = new Set(toRaw(notebook.notes).filter((n) => !n.dirty && !n.gone && n.rev && noFolder(n) && !loose.has(n.id)).map((n) => n.id));
  if (goneFolders.length) {
    const gone = new Set(goneFolders.map((f) => f.id));
    notebook.folders = notebook.folders.filter((x) => !gone.has(x.id));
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
    for (const { pictures, ...raw } of got) {
      let n = raw;
      // locked on the server: read with its key, or kept shut until the key is given here
      let stale = false;
      if (raw.enc) {
        const { old, ...opened } = (await unsealed({ ...raw, cipher: raw.body })) ?? {};
        stale = !!old;
        n = "body" in opened ? { ...raw, ...opened, cipher: raw.enc === 2 ? raw.body : undefined, sealed: false } : { ...raw, title: "", body: "", cipher: raw.body, sealed: true };
      }
      // (stale: on the server with the notes' earlier key: sent again with the current one, M-6)
      const next = { set: {}, ...n, base: n.sealed ? null : copyOf(n), dirty: stale, thin: !!n.link && !stale };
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
      if (have) Object.assign(have, next); else { notebook.notes.push(next); at.set(next.id, notebook.notes.length - 1); if (next.link) dispatchEvent(new CustomEvent("notes:linked-back", { detail: next.id })); }
      batch.push(next);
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
  encryptLeftOvers();
  resumeRekey();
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
