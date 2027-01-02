// A backup of every note, folder and picture in one file (Settings > Backup), and putting one back. Made from this
// device's copy of the notes, so it works without a server too.
//
// What a backup holds (backup: 2): folders with the folder they're in, their place and their settings, so a restore
// gives back the same tree (best-practice audit BP-2: every folder came back at the top, and same-named folders became
// one); notes with their own settings. A note this device can't read now is never put in empty: a note not kept on
// this device that the server can't give now, or a locked one, is left out and counted, so the person knows (BP-3).
//
// (R) Books: with or without their files, as the person chooses. Without, or with no books, it's one .json. With, it's a
// .zip: the same as notes.json, and each book's file beside it as it came (books/Name.epub), read and written one at a
// time, as they can be many GB. A book's note says in words that it's a book, for a Notes from before this: that one puts
// a .json back with those words, and says a .zip isn't a backup, so nothing comes back half. Its own line is in book.
import { notebook, ensureNotebook, liveNotes, pictureBlob, putPicture, bookForBackup, clearSpool, bookThere, putBookFile, addNote, editNote, noteById, saveFolder, syncNotebook, isShut, lockOf } from "../stores/notebook.js";
import { pictureIds } from "../lib/notebook.js";
import { KINDS, MAX_BOOK, bookBody, bookOf, bookShown, isBookName, sizeText } from "../lib/books.js";
import { cleanFolderSet, cleanNoteSet } from "../lib/settings.js";
import { noServer } from "./server.js";
import { ownFor, saltOf, vault } from "./vault.js";
import { needKey, openLock } from "./locks.js";

const FIELDS = ["id", "title", "body", "type", "folder", "pinned", "at", "created", "set", "lock"];
const dataBlob = (d) => { const [head, b64] = d.split(","); const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); return new Blob([bytes], { type: head.slice(5).split(";")[0] }); };
// (cut between whole characters: half an emoji is written differently in the .zip than in notes.json)
const SAFE = (s, max = 80) => [...String(s ?? "").replace(/\p{Cc}+/gu, " ").replace(/[/\\:*?"<>|]+/g, " ").replace(/\s+/g, " ").replace(/^[.\s]+|[.\s]+$/g, "").replace(/\p{Cs}/gu, "")].slice(0, max).join("").trim();
// (R) a linked book goes in with where its file is, and comes back as a link to it, never as a book of Notes' own
const linkKey = (l) => JSON.stringify([l.where, l.root ?? "", l.path, l.device ?? ""]);
const cleanLink = (l) => (["server", "device"].includes(l?.where) && typeof l.path === "string" && l.path && typeof l.name === "string" && isBookName(l.name)
  ? { where: l.where, root: String(l.root ?? ""), path: l.path, device: String(l.device ?? ""), name: l.name, mtime: Number(l.mtime) || 0, ...(l.ro ? { ro: true } : {}) } : null);
const NO_FILE = "00000000-0000-4000-8000-000000000000"; // (a linked book never opened here: it has no line yet)
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
function bookEntry(n) {
  const b = bookOf(n.body) ?? { ...bookShown(n), file: NO_FILE };
  if (!b.kind) return {};
  return { type: "rich", ...(n.link ? { link: n.link } : {}), book: bookBody(b), body: `<p>${b.author ? `By ${esc(b.author)}. ` : ""}This is a book (${KINDS[b.kind].badge}${b.size ? `, ${sizeText(b.size)}` : ""}). This version of Notes can't put books back. Update Notes, then put the backup back again.</p>` };
}
// The books a backup can hold, each file once: { count, size } (a linked book's file stays where it is)
const ownBooks = (notes) => [...new Map(notes.filter((n) => n.type === "book" && !n.link && !isShut(n) && bookOf(n.body)).map((n) => [bookOf(n.body).file, n])).values()];
export function booksHere() { const all = ownBooks(liveNotes()); return { count: all.length, size: all.reduce((n, x) => n + bookOf(x.body).size, 0) }; }
const asData = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsDataURL(blob); });

// books: with the books' files. onBook(done, of) as they go in.
// { data (the file's contents: text, or a .zip as a Blob), notes, books (their files are in it), noFile (only their notes
// are), linkedBooks, noRead (names of linked documents whose file can't be reached now: left out), unread (not on this
// device and not to be had from the server now), locked, missed (pictures) }
// The linked documents among these not read on this device yet: their files are read now. The ones that can't be: given back
async function unreadLinked(list) {
  const unopened = list.filter((n) => n.link && n.thin && n.type !== "book"), no = [];
  if (!unopened.length) return no;
  const { openLinked } = await import("./linked.js");
  for (const n of unopened) if (!(await openLinked(n.id).catch(() => false)) || n.thin) no.push(n);
  return no;
}
export async function makeBackup(how = {}) {
  try { return await gather(how); } catch (e) { await clearSpool(); throw e; }
}
async function gather({ unlock = needKey, books = false, onBook = null }) {
  await ensureNotebook();
  // the notes this device doesn't keep are read from the server first, as opening them would
  if (!noServer()) await syncNotebook().catch(() => {});
  // encrypted notes waiting for the key: the password once, so they can be in it
  if (notebook.vault && !vault.key && liveNotes().some((n) => n.sealed && (n.enc === 1 || n.rest))) await unlock("Some of your notes are encrypted. Unlock them, so the backup has them too.").catch(() => false);
  const all = liveNotes();
  const unread = all.filter((n) => n.thin && !n.link);
  const locked = all.filter((n) => !(n.thin && !n.link) && (n.sealed || isShut(n)));
  // a linked document not opened on this device yet: read from its file now
  const noRead = await unreadLinked(all.filter((n) => !locked.includes(n)));
  const skip = new Set([...unread, ...locked, ...noRead]);
  const shown = all.filter((n) => !skip.has(n)), isBook = (n) => n.type === "book";
  const notes = shown.map((n) => ({ ...Object.fromEntries(FIELDS.map((k) => [k, n[k] ?? null])), ...(isBook(n) ? bookEntry(n) : {}) }));
  const pictures = {};
  let missed = 0;
  // (the picture itself, never fetched back from its page address: the page may not read blob: addresses, S-4)
  for (const id of new Set(notes.flatMap((n) => pictureIds(/** @type {any} */ (n).book ?? /** @type {any} */ (n).body)))) {
    try { const blob = await pictureBlob(id); if (!blob) throw new Error("gone"); pictures[id] = await asData(blob); } catch { missed++; }
  }
  const folders = notebook.folders.filter((f) => !f.gone).map((f) => ({ id: f.id, name: f.name, parent: f.parent ?? null, order: Number.isFinite(f.order) ? f.order : null, set: f.set ?? {}, lock: f.lock ?? null }));
  const mine = ownBooks(shown), files = {}, out = { notes: shown.filter((n) => !isBook(n)).length, linkedBooks: shown.filter((n) => isBook(n) && n.link).length, noRead: noRead.map((n) => n.title || n.link.name), unread: unread.length, locked: locked.length, missed };
  const text = () => JSON.stringify({ app: "notes", backup: 3, made: new Date().toISOString(), folders, notes, pictures, files });
  if (!books || !mine.length) return { ...out, data: text(), books: 0, noFile: mine.length };
  await clearSpool();
  const { zipFile } = await import("../lib/zipFile.js"), zip = zipFile(), used = new Set();
  for (const [i, n] of mine.entries()) {
    onBook?.(i + 1, mine.length);
    const b = bookOf(n.body), name = SAFE(n.title, 100) || "Book", ext = KINDS[b.kind]?.ext[0] ?? "book";
    let blob, path = `books/${name}.${ext}`;
    for (let k = 2; used.has(path.toLowerCase()); k++) path = `books/${name} (${k}).${ext}`;
    // (one that can't be read now is left out and counted; no room on this device stops it all, and that's said)
    try { blob = await bookForBackup(n); } catch (e) { if (e?.name === "QuotaExceededError") throw e; }
    if (!blob) continue;
    await zip.add(path, blob);
    used.add(path.toLowerCase()); files[b.file] = path;
  }
  await zip.add("notes.json", new Blob([text()]));
  return { ...out, data: zip.done(), books: used.size, noFile: mine.length - used.size };
}

// A picked file as a backup: { b (what makeBackup wrote), fileOf (a book's file by its id, as a Blob, or null) }
const MOST = 500_000_000; // (as text, in memory: the notes and pictures; the books beside them may be any size)
// A file out of the .zip, as a Blob: whole as its checksum says, and never more than most, whatever size it claims
async function unpack(entry, most, big) {
  let size = 0, over = false;
  const s = new TransformStream({ transform(c, to) { if ((size += c.length) > most) { over = true; throw big(); } to.enqueue(c); } });
  const out = new Response(s.readable).blob();
  out.catch(() => {});
  try { await entry.getData({ writable: s.writable }, { checkSignature: true }); return await out; } catch (e) { throw over ? big() : e; }
}
export async function openBackup(file, { most = MOST } = {}) {
  const not = (e) => Object.assign(new Error("not a backup", { cause: e }), { notBackup: true }), big = () => Object.assign(new Error("too big"), { big: true });
  const zipped = (await file.slice(0, 2).text()) === "PK";
  if (!zipped) { if (file.size > most) throw big(); try { return { b: JSON.parse(await file.text()), fileOf: async () => null }; } catch (e) { throw not(e); } }
  const { ZipReader, BlobReader, configure } = await import("foliate-js/vendor/zip.js");
  configure({ useWebWorkers: false });
  let b, entries;
  try {
    entries = new Map((await new ZipReader(new BlobReader(file)).getEntries()).map((e) => [e.filename, e]));
    if (entries.get("notes.json")?.uncompressedSize > most) throw big();
    b = JSON.parse(await (await unpack(entries.get("notes.json"), most, big)).text());
  } catch (e) { throw e?.big ? e : not(e); }
  return { b, fileOf: async (id) => { const e = entries.get(b.files?.[id]); return e ? unpack(e, MAX_BOOK, big) : null; } };
}

// Puts a backup back: its folders in their tree (a folder already here with the same name in the same place is used
// as it is), then its notes as new notes next to the ones here, so nothing here is changed or lost. A note already
// here, word for word, is left out. A book already here whose file is gone gets it from the backup.
// A note that goes under a password of its own needs that password first: without it the note is left out and counted.
// { added, same, badPictures, books (files put back), noFile (books whose file is nowhere), damaged (books whose file in
// the backup can't be read whole), locked }
/** @param {any} b @param {{ fileOf?: (id: string) => Promise<Blob | null>, onBook?: (done: number, of: number) => void }} [o] */
export async function putBack(b, { fileOf = async () => null, onBook = null } = {}) {
  if (b?.app !== "notes" || !Array.isArray(b.notes)) throw new Error("not a backup");
  await ensureNotebook();
  const list = (Array.isArray(b.folders) ? b.folders : []).filter((f) => typeof f?.name === "string" && f.name.trim() && typeof f.id === "string");
  const byId = new Map(list.map((f) => [f.id, f]));
  const depth = (f) => { let d = 0; for (let p = f.parent, i = 0; p && byId.has(p) && i < 20; p = byId.get(p).parent, i++) d++; return d; };
  const folderOf = new Map();
  for (const f of [...list].sort((a, z) => depth(a) - depth(z))) {
    const name = f.name.trim().slice(0, 80), parent = f.parent ? folderOf.get(f.parent) ?? null : null;
    const same = notebook.folders.find((x) => !x.gone && x.name.toLowerCase() === name.toLowerCase() && (x.parent ?? null) === parent);
    if (same) { folderOf.set(f.id, same.id); continue; }
    const set = cleanFolderSet(f.set ?? {});
    if (set.lock === "own" && typeof f.lock !== "string") delete set.lock; // (a lock without its record can't be opened)
    folderOf.set(f.id, saveFolder(name, undefined, { parent, set, ...(Number.isFinite(f.order) ? { order: f.order } : {}), ...(set.lock === "own" ? { lock: f.lock } : {}) }));
  }
  // (read from the file itself, never fetched: the page may not fetch data: addresses, and one picture that can't be
  // read never stops the rest from coming back, S-5)
  let badPictures = 0;
  for (const [id, data] of Object.entries(b.pictures ?? {})) {
    if (!/^[0-9a-f-]{36}$/.test(id) || typeof data !== "string" || !/^data:image\/(png|jpeg|gif|webp);base64,/.test(data)) continue;
    try { await putPicture(id, dataBlob(data)); } catch { badPictures++; }
  }
  const here = new Map(liveNotes().map((n) => [`${n.title ?? ""}\n${n.body}`, n.id]));
  // (the books that were here before this: two notes of the backup can show one file, and both come back)
  const shelf = new Map(liveNotes().filter((n) => !n.link && !n.sealed && n.type === "book").map((n) => [bookOf(n.body)?.file, n.id]));
  const links = new Map(liveNotes().filter((n) => n.link && n.type === "book").flatMap((n) => [[linkKey(n.link), n.id], ["title:" + n.title, n.id]]));
  const newId = new Map(); // the backup's note ids → the notes here, so links between notes still lead somewhere (S-11)
  let added = 0, same = 0, books = 0, noFile = 0, damaged = 0, done = 0, locked = 0;
  const refused = new Set(); // (locks whose password wasn't given)
  const bookFiles = Object.keys(b.files ?? {}).length, looked = new Map(); // (a book's file id → is it there?)
  for (const x of b.notes) {
    if (!x || typeof x.body !== "string") continue;
    // (a backup from before this names a book by its line alone)
    const line = typeof x.book === "string" ? x.book : x.type === "book" ? x.body : "", book = bookOf(line);
    const n = book ? { ...x, type: "book", body: line } : x;
    const link = book ? cleanLink(x.link) : null;
    // (a linked book is known by where its file is; a backup from before this has only its name)
    const linkedAs = link ? links.get(linkKey(link)) : book?.file === NO_FILE ? links.get("title:" + (n.title ?? "")) : null;
    if (linkedAs) { same++; if (typeof n.id === "string") newId.set(n.id, linkedAs); continue; }
    // (its file first, one at a time; one that can't be read or has no room leaves the note, which says what to do)
    const itsFile = async () => {
      if (link) return;
      if (book && !looked.has(book.file)) {
        let there = /** @type {any} */ (await bookThere(book.file));
        if (there === false) {
          try { const blob = await fileOf(book.file).catch(() => { there = "damaged"; return null; }); if (blob) { onBook?.(++done, bookFiles); await putBookFile(book.file, blob, book.kind); books++; there = true; } } catch { /* counted below */ }
        }
        looked.set(book.file, there);
      }
      if (book && looked.get(book.file) === false) noFile++;
      if (book && looked.get(book.file) === "damaged") damaged++;
    };
    const k = `${n.title ?? ""}\n${n.body}`;
    // (a book already here under another name, or with its cover or author read since: it's the same file, so the same book)
    const named = book && !link ? shelf.get(book.file) : null;
    if (named) { await itsFile(); same++; if (typeof n.id === "string") newId.set(n.id, named); continue; }
    // (put back by a Notes from before this, a book was a note with a line of code: it's a book again)
    if (book && here.has(k) && noteById(here.get(k))?.type !== "book") editNote(here.get(k), { type: "book" }, { touch: false });
    if (!link && here.has(k)) { await itsFile(); same++; if (typeof n.id === "string") newId.set(n.id, here.get(k)); continue; }
    const set = cleanNoteSet(n.set ?? {});
    if (set.lock === "own" && typeof n.lock !== "string") delete set.lock;
    const own = set.lock === "own" ? n.lock : null, l = own ? { value: "own", owner: "rec:" + saltOf(own), rec: own } : lockOf({ folder: folderOf.get(n.folder) ?? null, set });
    if (l.value === "own" && (refused.has(l.rec) || !(await openLock(l, own ? (n.title ? `“${n.title}”` : "a note") : `“${notebook.folders.find((f) => f.id === l.owner)?.name ?? "Untitled"}”`, own ? "Type its password to put it back." : "Type its password to put notes back there.")))) { refused.add(l.rec); locked++; continue; }
    await itsFile();
    const id = addNote({ title: n.title ?? "", body: link ? "" : n.body, link, type: book ? "book" : n.type === "plain" ? "plain" : "rich", folder: folderOf.get(n.folder) ?? null, pinned: n.pinned,
      at: Number(n.at) || Date.now(), created: Number(n.created) || Number(n.at) || Date.now(), set, lock: own });
    if (own) vault.own = new Map([...vault.own, [id, ownFor(l)]]);
    if (typeof n.id === "string") newId.set(n.id, id);
    added++;
  }
  for (const id of new Set(newId.values())) {
    const n = noteById(id);
    if (!n || !/#note=/.test(n.body)) continue;
    const body = n.body.replace(/#note=([0-9a-f-]{36})/gi, (m, old) => (newId.has(old) ? `#note=${newId.get(old)}` : m));
    if (body !== n.body) editNote(id, { body }, { touch: false });
  }
  return { added, same, badPictures, books, noFile, damaged, locked };
}

// (R, decision 18) Every note as a Markdown file, in a .zip with the folders as folders: files any app can read, not a
// backup to put back. Pictures go in a "pictures" folder beside them, and links between notes lead to the other file.
// Books (their own files) and notes this device can't read now are left out and counted, as in a backup.
// { blob, notes, unread, locked, noRead (linked files that can't be read now, by name), books, missed }
export async function exportMarkdown({ unlock = needKey } = {}) {
  await ensureNotebook();
  if (!noServer()) await syncNotebook().catch(() => {});
  if (notebook.vault && !vault.key && liveNotes().some((n) => n.sealed && (n.enc === 1 || n.rest))) await unlock("Some of your notes are encrypted. Unlock them, so the export has them too.").catch(() => false);
  const [{ default: JSZip }, { htmlToMarkdown, isHtml }] = await Promise.all([import("jszip"), import("../lib/noteFormat.js")]);
  const all = liveNotes();
  const books = all.filter((n) => n.type === "book");
  const unread = all.filter((n) => n.type !== "book" && n.thin && !n.link);
  const locked = all.filter((n) => n.type !== "book" && !(n.thin && !n.link) && (n.sealed || isShut(n)));
  const noRead = await unreadLinked(all.filter((n) => !locked.includes(n)));
  const skip = new Set([...books, ...unread, ...locked, ...noRead]);
  const notes = all.filter((n) => !skip.has(n));
  // each folder's path, its name made safe for a file system, and two same-named folders side by side kept apart
  const folders = notebook.folders.filter((f) => !f.gone), byId = new Map(folders.map((f) => [f.id, f]));
  const dirOf = new Map(), taken = new Map();
  const unique = (dir, name, ext = "") => {
    const used = taken.get(dir) ?? new Set(); taken.set(dir, used);
    let out = name, i = 2;
    while (used.has((out + ext).toLowerCase())) out = `${name} (${i++})`;
    used.add((out + ext).toLowerCase());
    return out + ext;
  };
  const dir = (id, depth = 0) => {
    if (!id || !byId.has(id) || depth > 20) return "";
    if (dirOf.has(id)) return dirOf.get(id);
    const f = byId.get(id), up = dir(f.parent ?? null, depth + 1);
    const d = up + unique(up, SAFE(f.name) || "Folder") + "/";
    dirOf.set(id, d);
    return d;
  };
  const pathOf = new Map();
  for (const n of notes) { const d = dir(n.folder); pathOf.set(n.id, d + unique(d, SAFE(n.title, 100) || "Untitled", ".md")); }
  const zip = new JSZip();
  // (the file's way back to the top, for its pictures and links: "../" for each folder it's in)
  // (the way from one file to another: up out of the folders they don't share, then down; each part spelt for a link)
  const enc = (parts) => parts.map(encodeURIComponent).join("/");
  const relTo = (from, to) => {
    const a = from.split("/").slice(0, -1), z = to.split("/");
    let i = 0; while (i < a.length && i < z.length - 1 && a[i] === z[i]) i++;
    return "../".repeat(a.length - i) + enc(z.slice(i));
  };
  const pics = new Map();
  let missed = 0;
  for (const id of new Set(notes.flatMap((n) => pictureIds(n.body)))) {
    try {
      const blob = await pictureBlob(id); if (!blob) throw new Error("gone");
      const ext = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" }[blob.type] ?? "png";
      zip.file(`pictures/${id}.${ext}`, blob); pics.set(id, `pictures/${id}.${ext}`);
    } catch { missed++; }
  }
  for (const n of notes) {
    const p = pathOf.get(n.id);
    let md = n.type === "rich" && isHtml(n.body) ? htmlToMarkdown(n.body) : String(n.body ?? "");
    md = md.replace(/note-image:([0-9a-f-]{36})/g, (m, id) => (pics.has(id) ? relTo(p, pics.get(id)) : m))
      .replace(/\(#note=([0-9a-f-]{36})\)/gi, (m, id) => (pathOf.has(id) ? `(${relTo(p, pathOf.get(id))})` : m));
    const title = String(n.title ?? "").trim();
    zip.file(p, (title ? `# ${title}\n\n` : "") + md.replace(/\s+$/, "") + "\n", { date: new Date(Number(n.at) || Date.now()) });
  }
  const blob = await zip.generateAsync({ type: "blob", mimeType: "application/zip", compression: "DEFLATE" });
  return { blob, notes: notes.length, unread: unread.length, locked: locked.length, noRead: noRead.map((n) => n.title || n.link.name), books: books.length, missed };
}
