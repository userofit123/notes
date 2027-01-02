// Two windows of Notes on one device: each note's stamp, a change made in both settled, and unsent edits a closed window left.
import { deviceName } from "../../core/device.js";
import { toRaw } from "vue";
import { noServer } from "../../core/server.js";
import { nameOf, settle } from "../../lib/notebook.js";
import { ownFor, vault, openNotesText, ownMoved } from "../../core/vault.js";
import { toast } from "../notes.js";
import { logError } from "../../core/errorLog.js";
import { copyOf, page, notebook, differs, noteById, FIELDS, TAB_LOCK, sameNote } from "./state.js";
import { unsealed, lockOf, hold, holds } from "./locked.js";
import { db, waiting, fromDb, handIn, keep, hadIt, saw } from "./keep.js";
import { newNote } from "./edit.js";
import { later } from "./sync.js";

// ---- (N-64) two windows of Notes on one device ----
// Each note is kept with a stamp (w), and a window knows the stamp of the copy it read or kept last. Another stamp there:
// another window kept the note since. A change made here is then settled with that one, as with another device's.
export const stamps = new Map(); // note id → the stamp of the copy here that this window knows
const before = new Map(); // note id → the note as it was kept, before the changes made in this window
export const touchNote = (n) => { if (n && !before.has(n.id)) before.set(n.id, copyOf(n)); };
let stampNo = 0, windows = null;
export const nextStamp = () => `${page}:${++stampNo}`;
export const tell = (what) => { if (noServer()) windows?.postMessage(what); };
export async function store(n, v, words) {
  v.w = nextStamp();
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
export function aside(n, copy, more) {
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
export function listen() {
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
export function takeInLeft(n, cur) {
  if (!globalThis.navigator?.locks?.query) return takeIn(n, cur);
  clearTimeout(adoptT); adoptT = setTimeout(() => adoptOrphans(), 50);
}

// Edits another page of Notes on this device kept but couldn't send before it was closed (offline): this page takes
// them in and sends them, instead of them waiting until Notes is opened again (functionality audit S-2). Only a page
// that is gone: one still open sends its own.
export async function adoptOrphans() {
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
export const CLAIM = () => "notes-claim:" + (db?.name ?? "");
export async function claimLeft(list) {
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
