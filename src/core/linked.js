import { reactive, watch } from "vue";
import { MAX_DEPTH, roomInside } from "../lib/folders.js";
import { api, call, token, noServer, deviceId } from "./server.js";
import { notebook, noteById, addNote, saveFolder, placeOf, isShut, keepTypedHere, keptSafe, dropTyped, takeTyped, typedWaiting, typedTag, relockTyped, lockOfCopy } from "../stores/notebook.js";
import { toast, dismissToast } from "../stores/notes.js";
import { blobBase64, base64Bytes } from "../lib/saveFile.js";
import { ask } from "./ask.js";
import { vault } from "./vault.js";
import { isBookName, kindOfName, bookBody, titleFromName, cantSay, KINDS, MAX_BOOK } from "../lib/books.js";
import { RangeFile, urlReader } from "./rangeFile.js";
import { dropCopies } from "./fileCopies.js";

// Files that stay where they are, shown in Notes (a linked note or folder): on the server (its NOTES_FILES folders) or
// on this device (files and folders the person picked: the desktop app, or the Android app). A linked note keeps only
// where its file is; its words are read from the file when it's opened, and saved back to it as they change, in the
// file's own kind (Markdown, Word…). PDF and old Word files are only shown. A file on a device opens only on that device.
// state: per note, "reading" | "linked" (opened, nothing written since) | "saved" | "saving" | "readonly" | "changed" (the file changed elsewhere) | "failed" | "away"
export const linked = reactive({ state: {}, why: {} });
const android = () => (window.notesApp?.android ? window.Capacitor?.Plugins?.NotesFiles ?? null : null);
const desktop = () => window.notesApp?.files ?? null;
export const deviceName = () => (window.notesApp?.android ? "your phone" : window.notesApp?.desktop ? "your computer" : "this browser");
export const canLinkHere = () => !!(android() || desktop());
const here = (l) => l.where === "server" || l.device === deviceId;
// Android can give a picked file or folder without a name (another app's): the end of its address, if it ends as a file
// Notes knows (known: does it); an address ending in get.php says nothing of what it gives
function nameInUri(uri, folder, known) {
  let s = String(uri);
  try { s = decodeURIComponent(s); } catch { /* as it is */ }
  s = s.split(/[/:]/).filter(Boolean).pop() ?? "";
  if (folder) return s || "Folder";
  return known(s) ? s : "File";
}
// The copies the Android app made of files that leave Notes again (unlinked, deleted, here or on another device), or
// that were only read to import them, go too
const linkedHere = () => new Set(notebook.notes.filter((n) => !n.gone && n.link?.where === "device" && n.link.device === deviceId).map((n) => n.link.path));
export const dropUnlinked = (paths) => { if (!window.notesApp?.android) return; const have = linkedHere(); dropCopies(paths.filter((p) => p && !have.has(p))); };
if (window.notesApp?.android) watch(linkedHere, (now, was) => dropCopies([...was].filter((p) => !now.has(p))));

// ---- the places ----
export async function serverRoots() { if (noServer()) return []; try { return (await call("files")).roots; } catch { return []; } }
export async function deviceRoots() {
  if (desktop()) return (await desktop().roots()).map((r) => ({ name: r.name, root: r.path, path: "" }));
  return JSON.parse(localStorage.getItem("notes:device-folders") ?? "[]");
}
// What's in a folder: [{ name, dir, path (to give back to list/read), size, mtime }]
export async function list(where, root, path = "") {
  if (where === "server") {
    const r = await call(`files/list?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`);
    return r.items.map((x) => ({ ...x, path: path ? `${path}/${x.name}` : x.name }));
  }
  if (desktop()) return ((await desktop().list(path || root)) ?? []).map((x) => ({ ...x, path: x.path }));
  if (android()) return (await android().list({ uri: root, ...(path ? { doc: path } : {}) })).items.map((x) => ({ ...x, path: x.dir ? x.doc : x.uri }));
  return [];
}
// The person picks files (or a folder) on this device: [{ name, root, path, size, mtime, dir }]
export async function pickOnDevice(folder = false) {
  if (desktop()) return (await desktop().pick({ folder })).map((x) => ({ name: x.name, root: folder ? x.path : "", path: folder ? "" : x.path, dir: folder, size: x.size, mtime: x.mtime }));
  if (android()) {
    // (R) files: the same picker as Import files (NotesFilesPlugin.pick). A file Android won't keep for Notes from there
    // is picked once more in Android's document picker; one from another app is kept as far as that app allows.
    const r = await android().pick({ folder, link: true }), { canOpen } = await import("../lib/docFiles.js");
    const items = (r.items ?? []).map((x) => ({ ...x, name: x.name?.trim() || nameInUri(x.uri, folder, (s) => isBookName(s) || canOpen(s)) })), gone = items.filter((x) => !folder && !x.kept), ro = items.filter((x) => !folder && x.kept === "r");
    const names = (l) => l.map((x) => `“${(x.name ?? x) || "a file with no name"}”`).join(", ");
    if (gone.length || r.dropped?.length) toast([...gone, ...(r.dropped ?? [])].length === 1 ? "A file wasn't linked" : "Some files weren't linked", { message: `${names([...gone, ...(r.dropped ?? [])])}: Android didn't let Notes keep ${[...gone, ...(r.dropped ?? [])].length === 1 ? "it" : "them"}. Link from Files, or tap the file again when Notes asks.`, level: "warn", life: 12000 });
    if (ro.length) toast(ro.length === 1 ? `“${ro[0].name}” is linked read only` : `${ro.length} files are linked read only`, { message: "The app you picked from lets Notes read it but not save to it. To save your edits to the file, link it from Files.", life: 10000 });
    const usable = items.filter((x) => folder || x.kept);
    if (!folder) {
      // a name with no ending Notes knows: the file itself says what it is, or it isn't linked, and that's said
      const { nameFor, OPENS } = await import("./importFiles.js");
      const no = [];
      for (const x of usable) {
        let why = OPENS;
        const name = await nameFor(x.name, async () => (await bookFrom({ where: "device", path: x.uri, name: x.name })).file).catch((e) => { why = e?.message ?? OPENS; return null; });
        if (name) x.name = name; else no.push({ x, why });
      }
      if (no.length) toast(no.length === 1 ? `“${no[0].x.name}” wasn't linked` : `${no.length} files weren't linked`, { message: no.length === 1 ? no[0].why : `${names(no.map((n) => n.x))}. ${OPENS}`, level: "warn", life: 12000 });
      for (const n of no) usable.splice(usable.indexOf(n.x), 1);
      dropUnlinked(no.map((n) => n.x.uri));
    }
    const got = usable.map((x) => ({ name: x.name, root: folder ? x.uri : "", path: folder ? "" : x.uri, dir: folder, size: x.size, mtime: x.mtime, ...(x.kept === "r" ? { ro: true } : {}) }));
    if (folder && got.length) localStorage.setItem("notes:device-folders", JSON.stringify([...JSON.parse(localStorage.getItem("notes:device-folders") ?? "[]").filter((r) => r.root !== got[0].root), { name: got[0].name, root: got[0].root, path: "" }]));
    return got;
  }
  return [];
}
// (no answer at all: the browser's own words for that say nothing to a person)
const asked = (url, opts) => fetch(url, opts).catch(() => { throw new Error("The server can't be reached right now."); });
// A file's bytes and when it last changed
export async function readFile(l) {
  if (l.where === "server") {
    const res = await asked(api(`files/read?root=${encodeURIComponent(l.root)}&path=${encodeURIComponent(l.path)}`), { headers: token() ? { authorization: "Bearer " + token() } : {} });
    if (!res.ok) throw Object.assign(new Error(res.status === 404 ? "The file isn't there any more." : "The server couldn't read the file."), { status: res.status });
    // (without it, it isn't Notes that answered but a page in its place, as a Wi-Fi's sign-in: never taken for the file)
    if (!res.headers.get("x-mtime")) throw new Error("The server couldn't read the file.");
    return { bytes: new Uint8Array(await res.arrayBuffer().catch(() => { throw new Error("The server can't be reached right now."); })), mtime: Number(res.headers.get("x-mtime")) || 0 };
  }
  if (desktop()) { const r = await desktop().read(l.path); if (!r) throw new Error("Notes isn't allowed to open this file any more. Link it again."); return { bytes: r.bytes, mtime: r.mtime }; }
  if (android()) { const r = await android().read({ uri: l.path }); return { bytes: base64Bytes(r.base64), mtime: r.mtime ?? 0 }; }
  throw new Error("This file is on another device.");
}
// (R) A book where it is (a linked book, or one in a folder being copied in): read in pieces, as only the parts the
// reader needs, so a big one opens at once and never goes through the 30 MB limit for documents.
// Gives { file, mtime }: file a core/rangeFile.js RangeFile (a File to the readers), or a File for a small one.
export async function bookFrom(l) {
  const name = l.name || l.path?.split(/[\\/]/).pop() || "Book", type = KINDS[kindOfName(name)]?.mime ?? "";
  if (l.where === "server") {
    const url = new URL(api(`files/read?root=${encodeURIComponent(l.root)}&path=${encodeURIComponent(l.path)}`), location.href).href;
    const auth = () => (token() ? { authorization: "Bearer " + token() } : {});
    const res = await asked(url, { headers: { ...auth(), range: "bytes=0-0" }, cache: "no-store" });
    if (!res.ok) throw Object.assign(new Error(res.status === 404 ? "The file isn't there any more." : res.status === 413 ? "It's larger than 500 MB." : "The server couldn't read the file."), { status: res.status });
    const mtime = Number(res.headers.get("x-mtime")) || 0;
    // (a server that sends the whole file for a range: what came is the file)
    if (res.status !== 206) return { file: new File([await res.arrayBuffer()], name, { type }), mtime };
    const size = Number(res.headers.get("content-range")?.split("/")[1]);
    if (!Number.isFinite(size)) throw new Error("The server couldn't read the file.");
    return { file: new RangeFile({ size, name, type, read: urlReader(url, auth) }), mtime };
  }
  const part = desktop()?.readPart ? (s, e) => desktop().readPart(l.path, s, e)
    : android() ? async (s, e) => { const r = await android().read({ uri: l.path, offset: s, length: e - s }); return { ...r, bytes: base64Bytes(r.base64 ?? "") }; }
      : null;
  if (!part) {
    if (desktop()) { const { bytes, mtime } = await readFile(l); return { file: new File([bytes], name, { type }), mtime }; } // (an older desktop app)
    throw new Error("This file is on another device.");
  }
  // (R) on Android a file of another app that can't be read in pieces (one from a server) is copied to the phone first
  // (FileCopies.java), which can take a while: said when it does
  let said = null;
  const wait = android() && setTimeout(() => (said = toast(`Getting “${name}”…`, { message: "The app it comes from only hands it over whole, so Notes copies it to this phone first.", key: "getting:" + l.path, level: "busy" })), 1500);
  let first;
  try { first = await part(0, 0); } finally { clearTimeout(wait); if (said) dismissToast(said); }
  if (!first) throw new Error("Notes isn't allowed to open this file any more. Link it again.");
  if (first.size > MAX_BOOK) throw new Error("It's larger than 500 MB.");
  return { file: new RangeFile({ size: first.size, name, type, read: async (s, e) => { const r = await part(s, e); if (!r) throw new Error("The file can't be read any more."); if (r.copied && r.size !== first.size) throw new Error("The file has changed. Open it again."); return r.bytes; } }), mtime: first.mtime ?? 0 };
}
// A linked note that left Notes and is back (deleted on another device and put back): its file is read into it again, if
// it was read before
addEventListener("notes:linked-back", (e) => { if (mtimes.has(e.detail)) openLinked(e.detail, { again: true }); });
// Saves the bytes back: { ok, mtime } or { ok: false, changed: true } (it changed since it was read)
// Only the words of a note the file was read into, never of one that is empty here because its words aren't on the page
// (thin, sealed: after a sync, or locked) or whose file was never read (no mtime). n: the very note that is saved, as two
// can be linked to the same file.
async function writeFile(l, blob, mtime, n) {
  if (mtime === undefined || n.thin || n.sealed) return { ok: false, error: "Notes hasn't read this file yet, so it wasn't changed. Open it again." };
  if (l.where === "server") {
    try { const r = await call(`files/write?root=${encodeURIComponent(l.root)}&path=${encodeURIComponent(l.path)}&mtime=${mtime || 0}`, { method: "PUT", body: blob }); return { ok: true, mtime: r.mtime }; }
    catch (e) { return e.status === 409 ? { ok: false, changed: true } : { ok: false, error: e.status === 403 ? "This server folder is read only." : "The server couldn't save the file." }; }
  }
  if (desktop()) { const r = await desktop().write(l.path, new Uint8Array(await blob.arrayBuffer()), mtime); return r.ok ? r : { ok: false, changed: r.error === "changed", error: r.error }; }
  if (android()) { const r = await android().write({ uri: l.path, base64: await blobBase64(blob), mtime }); return r.ok ? r : { ok: false, changed: r.error === "changed", error: r.error }; }
  return { ok: false, error: "This file is on another device." };
}

// ---- linking ----
const formatOf = async (name) => (await import("../lib/docFiles.js")).formatOf(name);
const typeOf = (f) => (f === "md" || f === "txt" || f === "doc" ? "plain" : "rich");
// The note or folder a file or folder is linked as already (it stays where it is in Notes)
const sameLink = (l, where, root, path) => !!l && l.where === where && l.root === root && l.path === path && l.device === (where === "device" ? deviceId : "");
export const linkedNote = (where, item, root = item.root) => notebook.notes.find((n) => !n.gone && sameLink(n.link, where, root, item.path)) ?? null;
export const linkedFolder = (where, item) => notebook.folders.find((f) => !f.gone && sameLink(f.link, where, item.root, item.path ?? "")) ?? null;
// A file as a linked note in a folder (an id, or what core/arrive.js gives; or none). Gives its id.
export async function linkFile(where, item, { folder = null, root = item.root } = {}) {
  const link = { where, root, path: item.path, device: where === "device" ? deviceId : "", name: item.name, mtime: item.mtime ?? 0, ...(item.ro ? { ro: true } : {}) };
  const have = linkedNote(where, item, root);
  if (have) return have.id;
  folder = placeOf(folder);
  // (R) a book (EPUB, PDF, Kindle, comics, Xteink…) opens in the reader, read from where it is
  if (isBookName(item.name)) return addNote({ title: titleFromName(item.name), body: "", type: "book", folder, link });
  const format = await formatOf(item.name);
  return addNote({ title: item.name.replace(/\.[^.]+$/, ""), body: "", type: typeOf(format), folder, link });
}
// A folder as a linked folder: its files show in it, as linked notes, each time it's opened
export async function linkFolder(where, item, { parent = null } = {}) {
  const have = linkedFolder(where, item);
  if (have) { await refreshFolder(have.id); return have.id; }
  const id = saveFolder(item.name.slice(0, 80), undefined, { parent: placeOf(parent), link: { where, root: item.root, path: item.path ?? "", device: where === "device" ? deviceId : "", name: item.name, mtime: 0 } });
  await refreshFolder(id);
  return id;
}
// A linked folder opened: new files in it become linked notes (its own folders become folders in it, each filled in
// when it is opened, as deep as src/lib/folders.js allows; deeper ones are said, once)
const saidDeep = new Set();
const dirOf = (p) => (/[\\/]/.test(p) ? p.replace(/[\\/][^\\/]*$/, "") : "");
export async function refreshFolder(id) {
  const f = notebook.folders.find((x) => x.id === id);
  if (!f?.link || !here(f.link)) return;
  let items;
  try { items = await list(f.link.where, f.link.root, f.link.path); } catch { return; }
  const { canOpen } = await import("../lib/docFiles.js");
  const hidden = new Set(f.link.hide ?? []);
  for (const it of items) {
    if (hidden.has(it.path)) continue; // unlinked from Notes: the file stays, out of the folder's list
    if (!it.dir && (canOpen(it.name) || kindOfName(it.name))) await linkFile(f.link.where, it, { folder: f.id, root: f.link.root });
    else if (it.dir && roomInside(notebook.folders, f.id) && !notebook.folders.some((x) => !x.gone && x.parent === f.id && x.link?.path === it.path)) {
      { const { hide: _h, ...lk } = f.link; saveFolder(it.name.slice(0, 80), undefined, { parent: f.id, link: { ...lk, path: it.path, name: it.name } }); }
    }
  }
  if (!saidDeep.has(f.id) && !roomInside(notebook.folders, f.id) && items.some((x) => x.dir && !hidden.has(x.path))) {
    saidDeep.add(f.id);
    toast(`The folders in “${f.name}” aren't shown`, { message: `Notes shows folders ${MAX_DEPTH} levels deep. They are still on the disk.`, level: "warn", life: 10000 });
  }
  const there = new Set(items.map((x) => x.path));
  // (a file from somewhere else that was linked into this folder isn't one of the folder's own, so it isn't missing.
  // Android's addresses don't say which folder a file is in: there, the same picked folder counts)
  const ours = (l) => l.where === f.link.where && l.root === f.link.root && (!!android() || dirOf(l.path) === (f.link.path || (f.link.where === "server" ? "" : f.link.root)));
  for (const n of notebook.notes) if (!n.gone && n.link && n.folder === f.id) n.missing = ours(n.link) && !there.has(n.link.path);
}

// ---- opening and saving ----
const mtimes = new Map(), timers = new Map(), formats = new Map(), kept = new Map(); // (kept: each file as it was read, lib/docFiles.js writeBack)
let files = null; // (lib/docFiles.js, here from the first file that is read)
const unsaved = new Set(); // notes with words typed here that their file doesn't have yet
// Until the file has them, the words typed wait on this device (stores/notebook.js keepTypedHere), with what says whether
// the file is still the one they were typed in: the file as it was last read or saved (file), and as it was last sent
// there without an answer yet (sent: Notes may have closed in between). Each: { sum, pics, body }.
const inFile = new Map(), sent = new Map(), declined = new Set(), keeping = new Map();
const picsIn = (body) => [...String(body ?? "").matchAll(/note-image:([0-9a-f-]{36})/g)].map((m) => m[1]);
// (two FNV-1a sums and the length: the page has no crypto on a server without https)
function sumOf(bytes) { let a = 0x811c9dc5, b = 0x1b873593; for (const x of bytes) { a = Math.imul(a ^ x, 0x01000193); b = Math.imul(b ^ x, 0x01000197); } return `${bytes.length}:${a >>> 0}:${b >>> 0}`; }
function keepWords(id, closing = false) {
  clearTimeout(keeping.get(id)); keeping.delete(id);
  const n = noteById(id);
  if (!n?.link || !unsaved.has(id) || n.thin || n.sealed) return null;
  const s = sent.get(id), f = inFile.get(id);
  return keepTypedHere(n, { title: n.title, name: n.link.name, folder: n.folder, type: n.type, body: n.body, trail: files?.trailFor(n, kept.get(id)), file: f && { sum: f.sum, pics: f.pics }, sent: s && { sum: s.sum, pics: s.pics, all: s.body === n.body }, no: declined.has(id) }, closing);
}
const behind = new Map(); // note id → words from before that are on its page now, and not kept by this page to stay
function wordsSaved(id) { unsaved.delete(id); clearTimeout(keeping.get(id)); keeping.delete(id); dropTyped(id); (behind.get(id) ?? []).forEach(dropTyped); behind.delete(id); }
// Words that can't go into their file any more stay, as a note of their own beside it (locked as it is). Gives true once
// that note is safe: only then does what it was made from go.
const besides = new Set(); // (rows that have such a note already)
function besideFile(n, w) {
  const name = w.name ?? n.link.name, title = `${w.title || name} (not saved to the file)`, id = addNote({ title, body: w.body, type: w.type, folder: n.folder, set: n.set, lock: n.lock });
  if (vault.own.has(n.id)) vault.own = new Map([...vault.own, [id, vault.own.get(n.id)]]);
  if (w.row) besides.add(w.row);
  toast("What you typed is kept", { message: `Your words that weren't saved to ${name} are in a note next to it, “${title}”.`, level: "warn", life: 20000 });
  return keptSafe(id);
}
const aside = (n, x) => besideFile(n, x).then((safe) => { if (safe) dropTyped(x); });
// A file is read again over words that never got into it
function keepTyped(n, file) {
  clearTimeout(timers.get(n.id));
  if (!unsaved.has(n.id)) return;
  if (n.thin || n.sealed || n.body === file) return wordsSaved(n.id);
  const { id } = n, old = behind.get(id) ?? [];
  unsaved.delete(id); clearTimeout(keeping.get(id)); keeping.delete(id); behind.delete(id);
  besideFile(n, n).then((safe) => { if (safe) { old.forEach(dropTyped); if (!unsaved.has(id)) dropTyped(id); } });
}
// Words left from before Notes closed: they go on where they were if the file is still the same, else beside it
function putLeft(n, left, file, readonly) {
  const [w, ...older] = left.filter((x) => x.body !== n.body && !(x.sent?.all && x.sent.sum === file.sum));
  const was = w && !w.no && !readonly && (w.sent?.sum === file.sum ? w.sent : w.file?.sum === file.sum ? w.file : null);
  if (was) {
    // (each reading of a file gives its pictures new addresses: the same ones, in the same order)
    const now = was.pics.length === file.pics.length ? new Map(was.pics.map((p, i) => [p, file.pics[i]])) : new Map();
    Object.assign(n, { body: w.body.replace(/note-image:([0-9a-f-]{36})/g, (m, p) => (now.has(p) ? `note-image:${now.get(p)}` : m)), type: w.type });
    files.takeUp(n, kept.get(n.id), w.trail);
    typedIn(n);
  }
  // (only once they're kept as this page's own, in their note or in the file, do the old ones go)
  const own = was ? [w, ...older] : [w, ...older].filter(Boolean);
  for (const x of was ? older : own) aside(n, x);
  for (const x of left) if (!own.includes(x)) dropTyped(x);
  if (!was) return;
  behind.set(n.id, [...(behind.get(n.id) ?? []), w]);
  keepWords(n.id)?.then((safe) => { if (safe) dropTyped(w); });
}
// Words locked with a password the note no longer has never stop the file from opening: they stay, and that's said
function sayShut(n, shut) {
  const x = shut[0];
  toast("Some words you typed here are still locked", { key: "typed-shut:" + n.id, level: "warn", life: 20000,
    message: `They weren't saved to ${n.link.name} yet. They're kept on this device, locked with ${x.enc === 1 ? "your Notes password" : "the password the note had then"}.`,
    action: { label: "Unlock", run: async () => {
      const { needKey, openLock } = await import("./locks.js");
      if (await (x.enc === 1 ? needKey() : openLock(lockOfCopy({ id: n.id, rec: x.rec, cipher: x.text }), n.title || n.link?.name))) await openLinked(n.id, { again: true });
    } } });
}
// Reads a linked note's file into it (on opening it). false: it can't be read here (and why, in linked.why).
export async function openLinked(id, { again = false } = {}) {
  const n = noteById(id);
  if (!n?.link) return true;
  if (!here(n.link)) { linked.state[id] = "away"; linked.why[id] = n.link.where === "device" ? "This file is on another device. It opens there." : ""; return false; }
  if (!again && !n.thin && mtimes.has(id)) return true;
  if (reading.has(id)) return reading.get(id); // (asked twice at once: as Notes starts, and by opening it)
  agreed.delete(id); // (opened again: a change the file can't take is asked about again)
  const p = readLinked(n).finally(() => reading.delete(id));
  reading.set(id, p);
  return p;
}
const reading = new Map(), saidWhy = new Set();
async function readLinked(n) {
  const { id } = n;
  linked.state[id] = "reading";
  let waits = false;
  if (n.type === "book" || isBookName(n.link.name)) return openLinkedBook(n);
  try {
    const { read, FORMATS, formatOf: fmt } = files = await import("../lib/docFiles.js");
    const { addPicture } = await import("../stores/notebook.js");
    const typed = isShut(n) ? { left: [], shut: [] } : await takeTyped(n), { shut } = typed, left = typed.left.filter((x) => !besides.has(x.row));
    waits = left.length + shut.length > 0;
    const { bytes, mtime } = await readFile(n.link).catch((e) => {
      if (e?.status === 404) { for (const x of left) aside(n, x); waits = shut.length > 0; } // (the file is gone)
      throw e;
    });
    const got = await read(bytes, { name: n.link.name, keep: true, picture: async (blob, nm) => addPicture(new File([blob], nm || "Picture", { type: blob.type || "image/png" })) });
    const format = fmt(n.link.name), readonly = got.readonly || !!n.link.ro || !FORMATS[format]?.write || (n.link.where === "server" && await serverReadOnly(n.link.root));
    dispatchEvent(new CustomEvent("notes:hand-in")); // (what the editor still holds)
    if (unsaved.has(id) && !n.thin && isShut(n)) { linked.state[id] = "failed"; return true; } // (locked meanwhile: its words stay as they are)
    keepTyped(n, got.body);
    formats.set(id, format); mtimes.set(id, mtime); kept.set(id, got.kept);
    const file = { sum: sumOf(new Uint8Array(bytes)), pics: picsIn(got.body), body: got.body };
    inFile.set(id, file); sent.delete(id); declined.delete(id);
    Object.assign(n, { body: got.body, type: got.type, thin: false, readonly });
    // (opening only reads: "Saved to the file" waits for a save, so it never reads as if opening wrote the file)
    linked.state[id] = n.readonly ? "readonly" : "linked";
    if (got.why) {
      linked.why[id] = got.why;
      if (!saidWhy.has(id)) toast(`“${n.link.name}” opens read only`, { message: got.why, level: "warn", life: 12000 });
      saidWhy.add(id);
    } else delete linked.why[id];
    if (left.length) putLeft(n, left, file, readonly);
    if (shut.length) sayShut(n, shut);
    return true;
  } catch (e) { linked.state[id] = "failed"; linked.why[id] = (e?.message ?? "The file couldn't be read.") + (waits ? " What you typed is kept on this device, and goes in the file when it can be read." : ""); return false; }
}
// (R) A linked book: its file is read where it is, in pieces, and shown in the reader (never written back). Its words
// on this device name what kind of book it is; nothing of the file is kept in Notes.
const books = new Map(); // note id → its file
const LINKED_BOOK = "00000000-0000-4000-8000-000000000000"; // (no file in Notes: lib/books.js wants an id in the line)
async function openLinkedBook(n) {
  const id = n.id;
  try {
    const { file, mtime } = await bookFrom(n.link);
    const { bookKind } = await import("../stores/notebook.js");
    const got = await bookKind(file).catch(() => null);
    if (!got?.kind) { forgetFile(n); throw new Error(cantSay(got)); }
    books.set(id, file); mtimes.set(id, mtime);
    Object.assign(n, { body: bookBody({ file: LINKED_BOOK, kind: got.kind, size: file.size }), type: "book", thin: false, readonly: true });
    linked.state[id] = "readonly";
    delete linked.why[id];
    return true;
  } catch (e) { linked.state[id] = "failed"; linked.why[id] = e?.message ?? "The file couldn't be read."; return false; }
}
// A linked book that couldn't be opened: its file is read anew the next time, and the phone's copy of it goes (one that
// broke off half way would stay broken)
export function forgetFile(n) { books.delete(n.id); if (here(n.link)) dropCopies([n.link.path]); }
// The file of a linked book, to read (stores/notebook.js bookFile)
export async function linkedBook(id) {
  if (!books.has(id) && !(await openLinked(id, { again: true }))) throw Object.assign(new Error(linked.why[id] || "The file couldn't be read."), { cant: true });
  return books.get(id);
}
const roRoots = new Map();
async function serverReadOnly(root) {
  if (!roRoots.has(root)) roRoots.set(root, !(await serverRoots()).find((r) => r.name === root)?.rw);
  return roRoots.get(root);
}
// A change in a linked note: saved back to its file a moment later
addEventListener("notes:linked-edit", (e) => {
  const id = e.detail, n = noteById(id);
  if (n?.link && !n.readonly) typedIn(n);
});
// (the words before the caret in a rich note: where a change was made, if two places could be it)
function beforeCaret() {
  const at = globalThis.getSelection?.(), el = at?.isCollapsed ? (at.anchorNode?.parentElement ?? null)?.closest(".ProseMirror") : null;
  if (!el) return null;
  const r = document.createRange(); r.selectNodeContents(el); r.setEnd(at.anchorNode, at.anchorOffset);
  return r.toString();
}
function typedIn(n) {
  const { id } = n;
  files?.follow(n, kept.get(id), false, beforeCaret()); // (which letter is which is plain now, one change after the other, and not when it's saved)
  unsaved.add(id); declined.delete(id);
  linked.state[id] = "saving";
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => saveLinked(id), 1200));
  // (kept on this device first, at most 250 ms behind the keys)
  if (!keeping.has(id)) keeping.set(id, setTimeout(() => keepWords(id), 250));
}
// The page is going away (closed, or a phone's app put in the background, which Android may stop there): what was typed
// is kept on this device now, and goes in its file at once if there's still time. Registered after the store's own
// (stores/notebook.js leave), which first asks the editor for what it still holds.
function leave() {
  for (const id of unsaved) { keepWords(id, true); if (timers.has(id) && !running.has(id)) saveLinked(id); }
}
addEventListener("pagehide", leave);
document.addEventListener("visibilitychange", () => (document.visibilityState === "hidden" ? leave() : retry()));
addEventListener("notes:locking", () => { for (const id of [...keeping.keys()]) keepWords(id); }); // (while its key is here)
// What the file couldn't take before (the server was away, or Notes closed first) is tried again when Notes starts, is
// looked at again, is unlocked or has its server back
async function retry() {
  if (!notebook.loaded || vault.appLocked) return;
  for (const id of unsaved) if (linked.state[id] === "failed" && !declined.has(id)) saveLinked(id);
  for (const id of await typedWaiting().catch(() => [])) {
    const n = noteById(id);
    if (n) { if (n.link && here(n.link) && !isShut(n) && n.thin) await openLinked(id); continue; }
    // (the note has left Notes meanwhile: its words come back as a note of their own)
    if (notebook.firstPull || notebook.notes.some((x) => x.id === id)) continue;
    for (const x of (await takeTyped({ id })).left) if (!besides.has(x.row)) aside({ id, folder: notebook.folders.some((f) => f.id === x.folder && !f.gone) ? x.folder : null }, x);
  }
}
watch(() => notebook.loaded && !vault.appLocked && [!!vault.key, vault.own.size, notebook.away > 0, notebook.firstPull].join(), (on) => on && retry(), { immediate: true });
addEventListener("online", retry);
// (a note moved, or its folder locked or unlocked, here or on another device: what waits is locked as the note is)
watch(() => notebook.loaded && notebook.notes.filter((n) => n.link && !n.gone).map(typedTag).join(), (on) => on && relockTyped());
// A change goes into the file where it was made, and the rest of the file stays as it is (lib/docKeep.js). Where that
// can't be done (a table rebuilt, most changes of look in an RTF file), the file's text is written anew and loses what
// Notes doesn't know, named from this very file: asked before the first such save, each time the file is opened.
const agreed = new Set(), asking = new Set();
globalThis.localStorage?.removeItem("notes:linked-ok"); // (an earlier version kept one yes for good)
const KEEP = "To leave the file as it is, choose Cancel. Import into Notes then keeps your changes in a note of its own.";
const listed = (l) => (l.length < 3 ? l.join(" and ") : `${l.slice(0, -1).join(", ")}, and ${l.at(-1)}`);
async function okToRewrite(n, goes) {
  if (agreed.has(n.id)) return true;
  if (asking.has(n.id)) return false;
  asking.add(n.id);
  const why = goes.alphabet ? "The file's text encoding doesn't have a letter you typed. Notes can save the file as UTF-8, which has every letter, but an older program may then show its text wrong."
    : `Notes can't fit this change into the file, so it would write the text again. The file would lose ${listed(goes)}.`;
  const yes = await ask(`Save your changes to “${n.link.name}”?`, `${why} ${KEEP} Notes won't ask again while this file is open.`, "Save to the file", { danger: false }).finally(() => asking.delete(n.id));
  if (yes) agreed.add(n.id);
  else { declined.add(n.id); keepWords(n.id); linked.state[n.id] = "failed"; linked.why[n.id] = "Not saved to the file. Use Import into Notes to keep your changes as a note."; }
  return yes;
}
// (one save of a note at a time: two at once, and the second finds the file changed by the first. What was typed
// meanwhile goes right after; while a question is open, its answer saves the words as they are then)
const running = new Map(), once = new Map();
export function saveLinked(id, { force = false } = {}) {
  clearTimeout(timers.get(id)); timers.delete(id);
  if (running.has(id)) { if (!asking.has(id)) once.set(id, force || once.get(id)); return running.get(id); }
  const p = (async () => {
    await saveOnce(id, force);
    while (once.has(id)) { const f = once.get(id); once.delete(id); await saveOnce(id, f); }
  })().finally(() => running.delete(id));
  running.set(id, p);
  return p;
}
async function saveOnce(id, force) {
  const n = noteById(id);
  if (!n?.link || n.readonly) return;
  // (whatever goes wrong, the note says so: never "Saving to the file…" for ever)
  try { await saveNow(n, force); } catch (e) {
    console.warn("linked file, saving:", e);
    linked.state[id] = "failed"; linked.why[id] = "Notes couldn't write this change into the file. The file is as it was. Use Import into Notes to keep your changes as a note.";
  }
}
async function saveNow(n, force) {
  const { id } = n, { write, writeBack } = await import("../lib/docFiles.js");
  const format = formats.get(id) ?? (await formatOf(n.link.name)), was = kept.get(id);
  const made = async () => (was ? writeBack(n, format, was) : { blob: await write(n, format), lost: !["md", "txt"].includes(format), goes: ["its own spacing and layout"] });
  let words = n.body, { blob, lost, goes } = await made();
  if (lost && !agreed.has(id)) { if (!(await okToRewrite(n, goes))) return; words = n.body; ({ blob } = await made()); } // (edited on while it asked)
  const going = { sum: sumOf(new Uint8Array(await blob.arrayBuffer())), pics: picsIn(words), body: words };
  sent.set(id, going);
  await keepWords(id); // (first, so words that got into the file just as Notes closed are known to be there)
  const r = await writeFile(n.link, blob, force ? 0 : mtimes.get(id), n);
  if (r.ok) { inFile.set(id, going); sent.delete(id); if (n.body === words) wordsSaved(id); else keepWords(id); }
  if (r.ok) { mtimes.set(id, r.mtime); linked.state[id] = "saved"; delete linked.why[id]; return; }
  if (r.changed) {
    linked.state[id] = "changed";
    linked.why[id] = "The file was changed somewhere else since Notes opened it.";
    toast("The file changed somewhere else", { message: `${n.link.name} was changed outside Notes. Keep yours, or read the file again.`, level: "warn", life: 20000,
      action: { label: "Keep mine", run: () => saveLinked(id, { force: true }) } });
    return;
  }
  linked.state[id] = "failed"; linked.why[id] = r.error || "The file couldn't be saved.";
}
// A linked note as a note of its own (a copy, kept with the rest: the file stays as it is)
export async function copyIntoNotes(id) {
  const n = noteById(id);
  if (!n) return null;
  // (R) a book: its file comes into Notes, as a book of its own
  if (n.type === "book" || isBookName(n.link?.name)) {
    const { addBook } = await import("../stores/notebook.js");
    try {
      const got = await addBook(await linkedBook(id), { folder: n.folder });
      if (got.error) throw new Error(got.error);
      return got.id;
    } catch (e) { toast("It wasn't imported", { message: e?.message ?? "", level: "error" }); return null; }
  }
  return addNote({ title: n.title, body: n.body, type: n.type, folder: n.folder });
}
