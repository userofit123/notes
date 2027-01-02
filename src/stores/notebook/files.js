// Pictures and books on the server: under which lock each copy is, which ones a note still needs, and letting go of the rest.
import { call, noServer } from "../../core/server.js";
import { TYPED } from "../../core/notebookDb.js";
import { pictureIds } from "../../lib/notebook.js";
import { bookIds, sniff } from "../../lib/books.js";
import { vault, allKeys, ownKeys, saltOf, recOf } from "../../core/vault.js";
import { toast, dismissToast } from "../notes.js";
import { notebook, mark, noted } from "./state.js";
import { formOf, askedOff } from "./locked.js";
import { db, keep } from "./keep.js";
import { dropVersions } from "./versions.js";
import { KEEP_DELETED, waitsHere } from "./trash.js";
import { notesForm } from "./relock.js";
import { sendPicture } from "./pictures.js";
import { giveBook, bookState, saySent } from "./books.js";
import { later } from "./sync.js";

// ---- one file, several locks ----
// A picture or book never belongs to one note: other notes, earlier versions and deleted notes show it too, each under a
// lock of its own. So the server keeps a file once for each of those locks, never puts one over another, and says which it
// still needs: in its answer to a note, a version or a deleted note (giveFiles), and with the notebook (giveNeeds), for what
// was left half-way, or sent by an earlier version of Notes. A file is only ever sent by sendPicture and giveBook, under the
// lock (f: formOf) of what shows it: from this device's own copy, or from any copy the server has that opens here.
// A server that can't (up to 0.1.27) has one copy of each, readable or locked.
const OPEN = { enc: 0, key: null, rec: null, tag: "0" };
export const hasForms = () => notebook.caps.includes("file-forms");
export const formName = (f) => (hasForms() ? `${f.enc ? "&enc=1" : ""}&as=${encodeURIComponent(f.tag)}${f.enc === 1 ? `&key=${encodeURIComponent(`${notebook.vault?.salt}:${notebook.vault?.gen ?? 0}`)}` : ""}` : f.enc ? "&enc=1&rekey=1" : "");
// The copies of a file on the server that this answer says there are, this one first
export const copiesIn = (res) => [null, ...(res.headers?.get?.("x-file-have") ?? "").split(",").filter((v) => v && v !== res.headers.get("x-file-v"))];
// This copy opened with f's key, and the server doesn't know which lock it's under: it's told, and nothing is sent
export const sayForm = (kind, id, got, f) => call("notebook/file/form", { method: "POST", body: { kind, id, v: got.v, as: f.tag, key: f.enc === 1 ? `${notebook.vault?.salt}:${notebook.vault?.gen ?? 0}` : null } });
export const formIn = (res) => ({ v: res.headers?.get?.("x-file-v") ?? null, form: res.headers?.get?.("x-file-form") ?? null });
// Do these first bytes look like a picture or a book? What doesn't is never shown, kept or sent as one: an earlier server could
// hand out a locked file as a readable one
export const isPicture = (b) => (b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x89 && b[1] === 0x50) || (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) || (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45);
export const isBook = (b) => { const k = sniff(b); return !!k && !k.cant; };
export const begins = async (blob, n = 4096) => new Uint8Array(await blob.slice(0, n).arrayBuffer());
export const ownPicture = async (id) => { const p = await db.get("pictures", id).catch(() => null); return p?.blob && !isPicture(await begins(p.blob, 16)) ? { ...p, blob: null } : p; };
export const ownBook = async (id) => { const b = await db.get("books", id).catch(() => null); return b?.blob && !isBook(await begins(b.blob)) ? { ...b, blob: null } : b; };
// The files this device itself sent a note, an earlier version or a deleted note readable for, until the server has them so.
// Kept apart from the note, which may be deleted, and back, before they could go. Only this lets a file go readable while
// something locked shows it too: the server's word alone doesn't
const OWED = () => "notes:owed:" + db.name;
const owed = () => new Set(JSON.parse(localStorage.getItem(OWED()) ?? "[]"));
function keepOwed(ids) { if (ids.size) mark(OWED(), JSON.stringify([...ids])); else localStorage.removeItem(OWED()); }
export function owe(ids, f) {
  if (!ids.length || !hasForms()) return;
  const all = owed(), had = all.size, open = f.enc ? new Set(notebook.notes.filter((n) => !n.gone && !n.link && !n.sealed && !formOf(n).enc).flatMap((n) => [...pictureIds(n.body), ...bookIds(n.body)])) : null;
  for (const id of ids) if (!open) all.add(id); else if (!open.has(id)) all.delete(id); // (locked from now on, and nothing readable shows it)
  if (all.size !== had) keepOwed(all);
}
// What the server's answer says it hasn't got under this lock (book: what names the book, lib/books.js bookOf)
export async function giveFiles({ missing = [], missingBooks = [] } = {}, f, book = null) {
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
export let needsRun = null;
const needsTried = new Map(); // (each a few times in a visit, and again once another key is here)
export let lacking = new Set(); // (what the server said last that it lacks, less what went since: "file lock")
export function giveNeeds(list) {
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
    action: { label: "Unlock", run: async () => { dismissToast(shutSaid.get(k)); shutSaid.delete(k); if (await (await import("../../core/locks.js")).openLock({ value: "own", owner: "rec:" + k, rec }, "these pictures and books", "Type the password their note or folder had before.")) later(50); } } }));
}
// (an older server doesn't say what it needs: what waits here goes once a visit)
let retried = false;
export async function retryPictures() {
  if (retried || hasForms()) return;
  for (const p of await db.all("pictures").catch(() => [])) if (p.refused || !p.sent) {
    const n = notebook.notes.find((x) => !x.gone && !x.sealed && !x.dirty && x.rev && pictureIds(x.body).includes(p.id));
    if (n) await sendPicture(p.id, formOf(n));
  }
  retried = true;
}
// Pictures in no note any more go a day later, when the app is next opened.
export async function dropPictures() {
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
