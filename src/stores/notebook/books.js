// Books: added, read, kept here, sent.
import { reactive } from "vue";
import { api, sendFile, noServer, token } from "../../core/server.js";
import { SPOOL } from "../../core/notebookDb.js";
import { PICTURE } from "../../lib/notebook.js";
import { bookIds, bookOf, bookBody, titleFromName, sniff, zipKind, cantSay, MAX_BOOK, KINDS } from "../../lib/books.js";
import { RangeFile, urlReader, sealPieces } from "../../core/rangeFile.js";
import { seal as sealBytes } from "../../core/crypto.js";
import { allKeys } from "../../core/vault.js";
import { toast } from "../notes.js";
import { noteById, notebook } from "./state.js";
import { formOf, encOf } from "./locked.js";
import { ensureNotebook, db, keptHere } from "./keep.js";
import { typedForm } from "./typed.js";
import { addNote, editNote } from "./edit.js";
import { placeOf } from "./arrivals.js";
import { ownBook, copiesIn, formIn, isBook, hasForms, sayForm, formName } from "./files.js";
import { addPicture } from "./pictures.js";
import { later } from "./sync.js";

// ---- (R) books: a note of type "book" whose words name its file (lib/books.js). The file is kept on this device in its
// own store (as it came, up to 500 MB) and sent to the server after the note, by itself and one at a time; a device that
// doesn't have it reads it from the server in pieces (core/rangeFile.js), and keeps a copy once it's opened when the
// note is kept on this device. In an encrypted folder the file goes locked, in pieces, and is opened here piece by piece.
// unsent: file id → true while it's only on this device, and its server hasn't got it yet
export const bookState = reactive({ sending: {}, keeping: {}, unsent: {} }); // file id → 0..1 while it's being sent / kept here
export const saySent = (id, sent) => { if (sent || noServer()) delete bookState.unsent[id]; else bookState.unsent[id] = true; };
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
    const { bookInfo } = await import("../../lib/bookOpen.js");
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
  if (n?.link) return (await import("../../core/linked.js")).linkedBook(n.id);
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
export const giveBook = (b, f, mark = (_done) => {}) => { const run = booksRun.then(() => giveBookNow(b, f, mark)); booksRun = run.catch(() => {}); return run; }; // (one at a time: they can be big)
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
export function queueBook(fileId, noteId) {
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
export let booksWait = false; // (one couldn't be locked without its password: tried again at the next sync)
export const setBooksWait = (v) => (booksWait = v);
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
export async function sendWaitingBooks() {
  if (noServer()) return;
  for (const b of await db.all("books").catch(() => [])) {
    if (!b.id.startsWith(SPOOL)) saySent(b.id, b.sent);
    if (b.sent || b.id in bookState.sending || bookQueue.some((q) => q.fileId === b.id)) continue;
    const n = notebook.notes.find((x) => !x.gone && x.rev && (x.sealed ? x.bks ?? [] : bookIds(x.body)).includes(b.id));
    if (n) queueBook(b.id, n.id);
  }
}
