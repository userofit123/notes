// Keeping on this device: reading the notes when the page opens, and writing each change to the device's database, in turn.
import { toRaw } from "vue";
import { takeOver, tookOver } from "../../core/deviceSets.js";
import { noServer, session } from "../../core/server.js";
import { openNotebookDb } from "../../core/notebookDb.js";
import { pictureIds } from "../../lib/notebook.js";
import { bookIds } from "../../lib/books.js";
import { cleanAccount, effective } from "../../lib/settings.js";
import { vault, sealWith, loadKey, watchAway, bioCheck, checkGen, remembers } from "../../core/vault.js";
import { logError } from "../../core/errorLog.js";
import { notebook, page, noted, setPast, accountNow, plain, copyOf, sameNote, noteById, mark, UNSENT } from "./state.js";
import { lastKept, SETTINGS, setLastKept } from "./settings.js";
import { ownLocked, checkOff, unsealAll, lockOf, formOf, newWords, atRest, hold, held, encOf } from "./locked.js";
import { stamps, claimLeft, listen, takeInLeft, store, nextStamp } from "./windows.js";
import { unwritten } from "./edit.js";
import { dropPictures } from "./files.js";
import { clearSpool, sendWaitingBooks } from "./books.js";
import { syncNotebook, later } from "./sync.js";
import { waitsBare, waitsFor } from "./waits.js";

// Is this note kept on this device? (A phone's own account keeps everything: it's the only copy.)
export const keptHere = (n) => noServer() || !!n.dirty || effective("offline", { note: n, folder: n.folder, folders: notebook.folders, account: notebook.settings }).value;

export let db = null, loading = null, watching = false;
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
    setLastKept(localStorage.getItem(SETTINGS()));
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
export const readLast = () => { try { return JSON.parse(localStorage.getItem(LAST()) ?? "null"); } catch { return null; } };
export const dropLast = (id) => { try { if (readLast()?.id === id) localStorage.removeItem(LAST()); } catch {} };
export const waiting = new Map(); // note id → timer
export let writes = Promise.resolve();
export const setWrites = (v) => (writes = v);
// What this device keeps of a note: its words ("full") or only what the list needs ("thin")
export const keptAs = new Map(); // note id → "full" | "thin", as last written here
// note id → the newest edit time of a copy this page has had: read from the database when it opened, or written there.
// A dirty copy in the database that's no newer is this page's own (from before a restart, or before a conflict was
// settled, when the note took the other device's older time): never taken back in as another tab's edit, which made a
// conflict copy every round (review of hard1).
const seenAt = new Map();
export const hadIt = (cur) => (cur.at ?? 0) <= (seenAt.get(cur.id) ?? 0);
export const saw = (id, at) => { if ((at ?? 0) > (seenAt.get(id) ?? 0)) seenAt.set(id, at ?? 0); };
// A note as written to the database: its base (the server's copy it started from) without its words when they are
// the note's own, which they usually are; read back by fromDb (best-practice audit P-H6: every note was kept twice)
export const thinHere = (n) => !!n.link || !(keptHere(n) || n.thin) || !!n.thin;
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
export const putAtRest = async (v, key, files) => Object.assign(v, { rest: await sealWith(key, JSON.stringify({ t: v.title, b: v.body, base: v.base })), title: "", body: "", base: null, sealed: true, ...files });
export const handIn = () => dispatchEvent(new CustomEvent("notes:hand-in"));
export function keep(n) {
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
// Many notes kept at once (from the server): one write to the database for all of them. One with a password of its
// own is locked first, as keep() does.
export function keepAll(list) {
  const plainOnes = [];
  for (const n of list) {
    if (((encOf(n) === 2 || n.enc === 2) && !n.sealed) || atRest(n)) { keep(notebook.notes.find((x) => x.id === n.id) ?? n); continue; }
    clearTimeout(waiting.get(n.id)); waiting.delete(n.id);
    const v = toDb(n); saw(v.id, v.at);
    keptAs.set(n.id, v.thin ? "thin" : "full");
    v.w = nextStamp();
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
export const editsOf = (n) => edits.get(toRaw(n)) ?? 0;
export function changed(n) {
  edits.set(toRaw(n), editsOf(n) + 1);
  notebook.state = "saving";
  // the note is kept first: nothing after this may stop that (BP-1)
  if (!waiting.has(n.id)) waiting.set(n.id, setTimeout(() => keep(n), 250)); // not started over by each key: at most 250 ms behind
  later(900);
  if (!noServer()) mark(UNSENT, "1");
}
// The page is going away: what isn't in the database yet goes in localStorage too, which is written at once.
export function leave() {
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
// A note is on this device to stay, or on the server
export async function keptSafe(id) {
  await keepNow(id);
  if (db.kept && await db.get("notes", id).catch(() => null)) return true;
  await syncNotebook().catch(() => {});
  return !!noteById(id)?.rev;
}
