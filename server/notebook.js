// The notes, folders and the pictures in them, under DATA_DIR/notebook/<person>/.
//   index.json   folders (and the folder each subfolder is in), the account's settings, and what is known of each note
//                (name, folder, version…), without its text
//   n/<id>.md    a note's text, as Markdown
//   t/<id>.md    a deleted note's text, while it waits in Recently deleted
//   p/<id>       a picture, as it was sent
//   w/           what is being saved just now (commit, below)
// Each note has a version (rev). A change says which version it started from (base); if another device saved in between,
// the answer is 409 with the note as it is here, and the device settles the two (src/lib/notebook.js settle).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { once } from "node:events";
import { bodyJson } from "./net.js";
import { flushFolder, keepCopy, writeFile, writeSafe } from "./write.js";
import { canNest } from "./folders.js";

// What this server can do that older ones can't (a device only does these when its server says so):
// folder-names: a folder's name kept encrypted (enc: 1); trash-seal: a deleted note encrypted where it waits.
// key-chain: the vault keeps the notes' earlier keys (old), locked with the current one, so a device may give the notes
// a new key when the password changes (security audit M-6). A server without it would drop them.
// book-seal: a book's file locked on the device may take the place of the same file sent before its note was encrypted, or
// of one locked with the notes' earlier key (rekey=1).
// relock: a version, a deleted note, a picture or a book may be kept under another lock than it came with, or with none
// (the device that changes a lock or encryption sends them again); a lock's record may hold the lock's earlier keys.
// file-forms: a picture's or book's file is kept once for each lock that something showing it has ("one file, several
// locks" below), and the server says which of them it still needs.
export const CAPS = ["folder-names", "trash-seal", "key-chain", "version-seal", "book-seal", "relock", "file-forms"];
// (a lock's record: salt, rounds, check, and its earlier keys, each locked with the new one: src/core/vault.js makeOwnLock)
const LOCK_MAX = 4000;
export const LIMITS = { text: 1_000_000, notes: 5000, folders: 200, picture: 10_000_000, pictures: 1_000_000_000,
  // (R) books: up to 500 MB each (a locked one is a little bigger: core/rangeFile.js), all of them together up to
  // NOTES_BOOKS_GB (20 GB unless set)
  book: 500_000_000, books: (Number(process.env.NOTES_BOOKS_GB) || 20) * 1_000_000_000 };
// (R) a locked book is kept in pieces of 1 MiB, each 28 bytes longer (core/rangeFile.js SEALED_PIECE, SEAL_EXTRA)
const sealedSize = (n) => n + Math.ceil(n / (1024 * 1024)) * 28;
// The settings' shapes, as src/lib/settings.js has them (test/settings.test.js keeps the two alike). Anything else is dropped.
// prefs (PUT /api/notebook/prefs): only these, plain values, a few KB at most; anything else is dropped
const plain = (v) => v === null || ["string", "number", "boolean"].includes(typeof v) && (typeof v !== "string" || v.length <= 200) && (typeof v !== "number" || Number.isFinite(v));
const plainObj = (o, depth = 1) => {
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const out = {};
  for (const [k, v] of Object.entries(o).slice(0, 80)) {
    if (!/^[\w-]{1,24}$/.test(k)) continue;
    if (plain(v)) out[k] = v; else if (depth > 0 && v && typeof v === "object") { const x = plainObj(v, depth - 1); if (x) out[k] = x; }
  }
  return out;
};
export function cleanPrefs(p) {
  if (!p || typeof p !== "object" || Array.isArray(p) || JSON.stringify(p).length > 16_000) return null;
  const out = {};
  const look = plainObj(p.look, 2);
  if (look) out.look = look;
  if (["panel", "browse", "tree"].includes(p.view)) out.view = p.view;
  if (["shown", "hidden"].includes(p.side)) out.side = p.side;
  if (Number.isInteger(p.listw) && (p.listw === 0 || (p.listw >= 260 && p.listw <= 560))) out.listw = p.listw;
  if (Number.isInteger(p.navw) && (p.navw === 0 || (p.navw >= 220 && p.navw <= 440))) out.navw = p.navw;
  if (typeof p.nick === "string" && p.nick.trim()) out.nick = p.nick.replace(/\s+/g, " ").trim().slice(0, 60);
  return out;
}
export const SETTINGS = {
  folder: { offline: [true, false], type: ["rich", "plain"], sort: ["edited", "created", "name"], encrypt: [true, false], lock: ["none", "app", "own"], color: [0, 1, 2, 3, 4, 5, 6, 7] },
  note: { offline: [true, false], lock: ["none", "app", "own"] },
  account: { offline: [true, false], type: ["rich", "plain"], sort: ["edited", "created", "name"], encrypt: [true, false], lock: ["none", "app"], autolock: [0, 1, 5, 15, 60] },
};
const pickFrom = (allowed, s) => Object.fromEntries(Object.entries(allowed).filter(([k, ok]) => s && typeof s === "object" && Object.hasOwn(s, k) && ok.includes(s[k])).map(([k]) => [k, s[k]]));
// The encryption's keys, as the devices made them (src/core/vault.js): only wrapped (locked with the password or the
// recovery key), never one the server could use. Kept as given, within these sizes.
const b64 = (v, max) => typeof v === "string" && v.length <= max && /^[A-Za-z0-9+/=_-]*$/.test(v);
// A note or folder that stands for a file somewhere else (src/core/linked.js): on this server (where "server": one of
// files.js's folders) or on one device (where "device", which one, and the place it knows it by). Nothing else is kept.
// Which kind of device made the note and last changed it ("Linux computer", src/core/device.js): plain words only.
export function cleanBy(by, old) {
  const s = (v) => (typeof v === "string" && /^[\p{L}\p{N} ()-]{1,40}$/u.test(v) ? v : null);
  const made = old?.made ?? s(by?.made), edited = s(by?.edited) ?? old?.edited ?? null;
  return made || edited ? { made: made ?? null, edited } : null;
}
export function cleanLink(l) {
  if (!l || typeof l !== "object" || !["server", "device"].includes(l.where)) return null;
  const s = (v, max) => (typeof v === "string" && v.length <= max ? v : "");
  // hide: the files and folders inside a linked folder that were unlinked (left out when it is read again, on every device)
  const hide = Array.isArray(l.hide) ? [...new Set(l.hide.filter((h) => typeof h === "string" && h && h.length <= 2000))].slice(0, 5000) : [];
  return { where: l.where, root: s(l.root, 200), path: s(l.path, 2000), device: s(l.device, 64), name: s(l.name, 200), mtime: Number.isFinite(l.mtime) ? l.mtime : 0, ...(hide.length ? { hide } : {}) };
}
export function cleanVault(v) {
  if (!v || typeof v !== "object") return null;
  const ok = b64(v.salt, 64) && Number.isInteger(v.iter) && v.iter >= 100_000 && v.iter <= 10_000_000 && b64(v.key, 400) && b64(v.recovery, 400) && b64(v.check, 400);
  // gen: the key's generation (src/core/vault.js checkGen): raised by a new password, so other devices forget the key.
  // old: the notes' earlier keys, each locked with the current one (src/core/vault.js newKey), so nothing written
  // with them is ever unreadable; never more than the last 100.
  const old = Array.isArray(v.old) ? v.old.filter((o) => o && Number.isInteger(o.gen) && o.gen >= 0 && b64(o.k, 200)).slice(0, 100).map((o) => ({ gen: o.gen, k: o.k })) : [];
  return ok ? { salt: v.salt, iter: v.iter, key: v.key, recovery: v.recovery, check: v.check, at: Number(v.at) || 0, gen: Number.isInteger(v.gen) && v.gen >= 0 ? v.gen : 0, ...(old.length ? { old } : {}),
    // off: the Notes password is being turned off: everything goes back readable first, and the record goes last. A text
    // locked with the notes' key (src/core/vault.js sealOff), so devices know it comes from one that has the password
    ...(b64(v.off, 200) && v.off ? { off: v.off } : {}) } : null;
}
// ---- locks with a password of their own ----
// The record of the password (never the password) goes with everything locked with it: the folder's, and also each note,
// version and deleted note, so it can be opened with its password wherever it is, whatever became of the folder.
const RANK = { own: 2, app: 1 }, rank = (set) => RANK[set?.lock] ?? 0;
const saltOf = (rec) => { try { return JSON.parse(Buffer.from(rec, "base64").toString("utf8")).s ?? null; } catch { return null; } };
const sameRec = (a, b) => a === b || (!!a && !!b && saltOf(a) !== null && saltOf(a) === saltOf(b));
// How a note, version or deleted note is locked here, as the devices call it (src/stores/notebook.js tagOf)
const tagOf = (n) => (n.enc === 2 ? "2:" + saltOf(n.lock) : String(n.enc ?? 0));
// The list as it's saved: its fingerprint first. Saved by an earlier version of Notes, it doesn't fit any more
const SUM = /^\{"sum":"[0-9a-f]{32}",/;
const signed = (text) => `{"sum":"${crypto.createHash("sha256").update(text).digest("hex").slice(0, 32)}",${text.slice(1)}`;
// A file's name under a lock, when the plain one (its id) is taken
const nameFor = (id, as) => `${id}.${crypto.createHash("sha256").update(as).digest("hex").slice(0, 12)}`;
// The records of every password of their own that notes and folders have, or had (recs)
const recordsIn = (db) => [...new Set([...Object.values(db.notes), ...Object.values(db.trash.notes)].map((n) => n.lock).concat([...Object.values(db.folders), ...Object.values(db.trash.folders)].flatMap((f) => [f.lock, ...(f.recs ?? [])]), db.recs ?? []).filter((r) => r && saltOf(r)))];
// What an earlier server goes by: the file with the plain name, whether it's locked, and how big it is there
function plainFile(id, f) {
  const x = f.forms.find((y) => y.file === id) ?? { as: "?", stored: f.forms[0]?.stored ?? f.size, type: "application/octet-stream" };
  f.enc = x.as === "0" ? 0 : 1; f.stored = x.stored;
  if (x.type) f.type = x.type;
}
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isId = (v) => typeof v === "string" && ID.test(v);
// (an id from a request is only ever looked up this way: "constructor" is in every object, and is no note)
const own = (o, id) => (typeof id === "string" && Object.hasOwn(o, id) ? o[id] : null);
const DAY = 86_400_000;
// a text as a device locks it (src/core/crypto.js sealText), told from a readable one
// (base64 of random bytes: whole groups of four, in capitals and small letters. One long word, or a checksum, isn't)
const CIPHER = /^(?:n2:)?(?=[^A-Z]*[A-Z])(?=[^a-z]*[a-z])(?=(?:.{4})+$)[A-Za-z0-9+/]{56,}={0,2}$/;
export const KEEP_DELETED = 30 * DAY;
// (R, Round B) Version history: a note's earlier versions, kept on the server under v/<id>/ (list.json and <at>.md).
// One version per sitting: when a save comes and the note's words were last saved more than SESSION ago, the note as it
// was is kept first. Up to KEEP_VERSIONS, none kept longer than VERSION_AGE. Both are counted by this server's clock (wrote,
// kept), not by when the words were written (at): that can be a year ago, or a device's clock can be wrong.
// A locked note's versions stay locked (kept as given).
export const SESSION = 10 * 60_000, KEEP_VERSIONS = 50, VERSION_AGE = 180 * DAY;
// The pictures a text uses. The same as src/lib/notebook.js (the server ships without src; test/notebook.test.js keeps them alike).
// (R) The books a text names (src/lib/books.js bookIds; test/books.test.js keeps them alike).
export const bookIds = (md) => [...new Set([...md.matchAll(/note-book:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/g)].map((m) => m[1]))];
// Is it a book Notes reads (src/lib/books.js sniff, the kinds it opens), by its first bytes? Not one: refused.
export function isBook(b) {
  const a = (at, n) => b.subarray(at, at + n).toString("latin1");
  if (a(0, 5) === "%PDF-" || a(0, 4) === "PK\x03\x04" || a(0, 4) === "XTCH" || a(0, 4) === "XTC\0" || a(0, 6) === "Rar!\x1a\x07") return true;
  if (b.subarray(0, 6).toString("hex") === "377abcaf271c") return true;
  if (b.length >= 68 && ["BOOKMOBI", "TEXtREAd"].includes(a(60, 8))) return true;
  return /<FictionBook[\s>]/.test(b.subarray(0, 4096).toString("utf8"));
}
export const pictureIds = (md) => [...new Set([...md.matchAll(/note-image:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/g)].map((m) => m[1]))];

// What a picture really is, by its first bytes, not by what the sender calls it. SVG isn't one: it can run script.
export function pictureType(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  if (/^GIF8[79]a$/.test(b.subarray(0, 6).toString("latin1"))) return "image/gif";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

/** @param {string} dataDir @param {any} [options] */
export function createNotebook(dataDir, { broadcast = () => {}, ownPage = () => true, sameOrigin = () => true, now = Date.now } = {}) {
  const root = path.join(dataDir, "notebook");
  const dirOf = (user) => path.join(root, /^[\w-]{1,64}$/.test(user) ? user : crypto.createHash("sha1").update(String(user)).digest("hex"));
  const books = new Map(), opened = new Set(), told503 = new Set();
  function book(user) {
    const dir = dirOf(user), key = path.basename(dir), file = path.join(dir, "index.json");
    if (books.has(key)) return books.get(key);
    // (elsewhere: the list was last saved by another version of Notes, as its fingerprint, sum, no longer fits)
    let elsewhere = false;
    const read = (f) => { const text = fs.readFileSync(f, "utf8"), v = JSON.parse(text); elsewhere = !!v?.sum && text !== signed(text.replace(SUM, "{")); if (v) delete v.sum; if (!v || typeof v.notes !== "object" || typeof v.folders !== "object" || !v.notes || !v.folders) throw new SyntaxError("not a list of notes"); return v; };
    const names = (d) => { try { return fs.readdirSync(path.join(dir, d)); } catch (e) { if (e.code === "ENOENT") return []; throw e; } };
    let db = { folders: {}, notes: {}, pictures: {}, books: {}, settings: {}, prefs: {}, vault: null, locks: {}, trash: { notes: {}, folders: {} } };
    // A list that can't be read is an error, not an empty one: saving over it would lose every note, and devices would
    // remove theirs. The one before the last save is kept beside it (index.json.bak): a list cut short by a power cut, or
    // missing, is read from that instead (best-practice audit BP-5). Notes without any list: an error too.
    let rescued = false;
    try { db = { ...db, ...read(file) }; }
    catch (e) {
      if (e.code !== "ENOENT" && !(e instanceof SyntaxError)) throw e; // (it may well be fine, only not readable now)
      let got = null;
      try { got = read(file + ".bak"); } catch (e2) { if (e2.code !== "ENOENT" || !(e.code === "ENOENT")) throw e; }
      if (got) {
        console.warn(`Notes: ${file} ${e.code === "ENOENT" ? "is missing" : "couldn't be read"}; the copy kept before the last save (index.json.bak) is used${e.code === "ENOENT" ? "" : ", and the unreadable one kept as index.json.bad"}.`);
        if (e.code !== "ENOENT") try { fs.copyFileSync(file, file + ".bad"); } catch {}
        db = { ...db, ...got, rescued: true }; rescued = true; // (db.rescued stays in the list: tidy)
      } else if ([...names("n"), ...names("t")].some((f) => f.endsWith(".md"))) {
        throw new Error(`The list of notes (${file}) is missing, and there are notes beside it. Put index.json back from a backup. Until then nothing is changed here, and devices keep the notes they have.`, { cause: e });
      }
    }
    // only the server's own user may look in here (other users of the computer could list the notes' ids: L-13)
    for (const d of [root, dir, ...["n", "t", "p", "v", "b", "w"].map((x) => path.join(dir, x))]) { try { if (fs.statSync(d).mode & 0o077) fs.chmodSync(d, 0o700); } catch {} }
    db.books ??= {}; db.pictures ??= {}; db.trash ??= { notes: {}, folders: {} }; db.trash.notes ??= {}; db.trash.folders ??= {};
    for (const o of [db.notes, db.folders, db.trash.notes, db.trash.folders]) for (const id of Object.keys(o)) if (!isId(id)) delete o[id]; // (nameless ones an earlier version could make)
    // (a file kept before there were forms: readable, or under a lock that isn't known)
    // An earlier server only knows the file with the plain name, by enc, type and stored beside the forms (plainFile). If
    // one was used meanwhile, that file may be another by now: its lock isn't known any more. What it left out of the list
    // is found by its name, which says its lock
    const names12 = new Map();
    for (const [list, d] of /** @type {[any, string][]} */ ([[db.pictures, "p"], [db.books, "b"]])) {
      const loose = /** @type {Map<string, string[]>} */ (new Map());
      if (elsewhere) for (const f of names(d)) { const m = /^([0-9a-f-]{36})(?:\.([0-9a-f]{12}))?$/.exec(f); if (m && own(list, m[1])) loose.set(m[1], [...(loose.get(m[1]) ?? []), f]); }
      if (elsewhere && loose.size && !names12.size) for (const as of ["0", "1", ...recordsIn(db).map((r) => "2:" + saltOf(r))]) names12.set(nameFor("", as).slice(1), as);
      for (const [id, f] of Object.entries(list)) {
        const known = Array.isArray(f.forms);
        if (known && !elsewhere) continue;
        const sealed = f.type === "application/octet-stream" || !!f.enc, plainOne = { as: sealed ? "?" : "0", v: known ? crypto.randomBytes(6).toString("hex") : "0", file: id, stored: f.stored ?? f.size, ...(f.type ? { type: f.type } : {}) };
        const forms = known ? f.forms.filter((x) => x.file !== id && x.as !== plainOne.as) : [], files = loose.get(id) ?? [];
        if (!known || files.includes(id)) forms.push(plainOne);
        for (const x of files) if (x !== id && !forms.some((y) => y.file === x)) {
          const as = names12.get(x.slice(37)) ?? "?" + x.slice(37, 43);
          if (!forms.some((y) => y.as === as)) forms.push({ as, v: crypto.randomBytes(6).toString("hex"), file: x, stored: fs.statSync(path.join(dir, d, x)).size, ...(d === "p" ? { type: as === "0" ? pictureType(fs.readFileSync(path.join(dir, d, x))) ?? "application/octet-stream" : "application/octet-stream" } : {}) });
        }
        list[id] = { size: f.size, ...(f.free ? { free: f.free } : {}), forms };
      }
    }
    const at = (f) => path.join(dir, f);
    const folderFor = (f) => fs.mkdirSync(path.dirname(at(f)), { recursive: true, mode: 0o700 });
    const place = (from, to) => { folderFor(to); fs.renameSync(from, at(to)); flushFolder(path.dirname(at(to))); };
    const markOf = (list) => crypto.createHash("sha256").update(list).digest("hex").slice(0, 32);

    // A save stopped half-way (the server was stopped, a power cut) is finished if its list was saved, else dropped.
    if (!rescued) {
      const waits = names("w"), mark = waits.length && fs.existsSync(file) ? markOf(fs.readFileSync(file)) : "none";
      for (const f of waits) if (f.startsWith(mark + "~")) place(at("w/" + f), f.slice(mark.length + 1).replaceAll("~", "/")); else fs.rmSync(at("w/" + f), { force: true });
    }
    // each text is where the list says: with the notes, or in Recently deleted
    const inN = new Set(names("n")), inT = new Set(names("t"));
    let late = false;
    for (const id of Object.keys(db.notes)) if (!inN.has(id + ".md") && inT.has(id + ".md")) place(at(`t/${id}.md`), `n/${id}.md`);
    for (const id of Object.keys(db.trash.notes)) if (!own(db.notes, id) && inN.has(id + ".md")) {
      place(at(`n/${id}.md`), `t/${id}.md`);
      // (it was a live note until now: an older list was put back from a backup. Its 30 days begin today)
      if (now() - db.trash.notes[id].deleted > DAY) { db.trash.notes[id].deleted = now(); late = true; }
    }
    // A note's versions as their files tell, when their list is missing or damaged: nothing of the history is lost with it
    const versionsFound = (id) => {
      const n = own(db.notes, id) ?? own(db.trash.notes, id);
      return names(`v/${id}`).filter((f) => /^\d+(\.\d+)?\.md$/.test(f)).map((f) => {
        const words = fs.readFileSync(at(`v/${id}/${f}`), "utf8"), enc = CIPHER.test(words) ? n?.enc || 1 : 0;
        return { at: Number(f.slice(0, -3)), by: null, title: enc ? "" : n?.title ?? "", type: n?.type ?? "plain", enc, lock: enc === 2 ? n?.lock ?? null : null, size: words.length, pictures: enc ? n?.pictures ?? [] : pictureIds(words) };
      }).sort((a, z) => z.at - a.at);
    };
    // (what each version shows, and under which lock: kept in memory, as every change asks for it)
    const history = new Map(), shows = (list) => list.map((v) => ({ enc: v.enc, lock: v.lock, pictures: v.pictures, books: v.books }));
    const b = {
      dir, db,
      history: (id) => { if (!history.has(id)) history.set(id, fs.existsSync(at(`v/${id}`)) ? shows(b.versions(id)) : []); return history.get(id); },
      text: (id) => fs.readFileSync(at(`n/${id}.md`), "utf8"),
      // null: the file is gone (something outside Notes removed it)
      textOrGone: (id) => { try { return b.text(id); } catch (e) { if (e.code === "ENOENT") return null; throw e; } },
      versions: (id) => { let l = null; try { l = JSON.parse(fs.readFileSync(at(`v/${id}/list.json`), "utf8")); } catch (e) { if (e.code !== "ENOENT" && !(e instanceof SyntaxError)) throw e; } return Array.isArray(l) ? l : versionsFound(id); }, // (only not readable now: an error, or the next save would begin the history anew)
      // (sends: only for the device settling a change, in a 409)
      full: (id, { settling = false } = {}) => { if (!own(db.notes, id)) return null; const { wrote, sends, ...n } = db.notes[id]; return { id, ...n, ...(settling && sends ? { sends } : {}), body: b.text(id) }; },
      // One change, kept whole or not at all, whenever the server is stopped: the new files (put: path → contents; take: files
      // already written in this folder, [from, to]) wait in w/ under the fingerprint of the list they belong to. Saving the
      // list is what counts. Then the files take their places, texts move (move: between n/ and t/) and what isn't
      // needed any more goes (drop). Opening the notebook finishes what was left (above). If this fails, the list in
      // memory is no longer the one on the disk: safely() forgets it, and it's read again.
      // sealed: something was encrypted: the copy kept from before (index.json.bak) would still have it readable, so it's
      // replaced too
      // freeing: something goes for good (drop): on a full disk that is done first, to make room for the new list
      commit({ put = {}, take = [], move = [], drop = [], sealed = false, freeing = false } = {}) {
        for (const [to, data] of Object.entries(put)) { const [, id] = /^v\/([^/]+)\/list\.json$/.exec(to) ?? []; if (id) history.set(id, shows(JSON.parse(data))); }
        for (const f of drop) { const [, id] = /^v\/([^/]+)$/.exec(f) ?? []; if (id) history.set(id, []); }
        drop = [...drop, ...spare(b)];
        remember(b);
        for (const l of [db.pictures, db.books]) for (const [id, f] of Object.entries(l)) plainFile(id, f);
        db.save = crypto.randomUUID(); // (so no two lists have the same fingerprint)
        const list = signed(JSON.stringify(db)), mark = markOf(list), waits = [];
        const wait = (to) => { const f = at(`w/${mark}~${to.replaceAll("/", "~")}`); waits.push([f, to]); return f; };
        try {
          folderFor("w/x");
          for (const [to, data] of Object.entries(put)) writeFile(wait(to), data);
          for (const [from, to] of take) fs.renameSync(from, wait(to));
          if (waits.length) flushFolder(at("w"));
          try { writeSafe(file, list, { keepOld: !rescued }); }
          catch (e) {
            if (!freeing || !["ENOSPC", "EDQUOT"].includes(e.code)) throw e;
            for (const f of drop) fs.rmSync(at(f), { force: true, recursive: true });
            try { writeSafe(file, list, { keepOld: !rescued }); }
            // (still no room: the copy of the list makes some. Not when it's the only good one; the next save makes it again.)
            catch (e2) { if (rescued) throw e2; fs.rmSync(file + ".bak", { force: true }); writeSafe(file, list); }
          }
        } catch (e) {
          for (const [f] of waits) try { fs.rmSync(f, { force: true }); } catch {}
          throw e;
        }
        rescued = false;
        for (const [f, to] of waits) place(f, to);
        for (const [from, to] of move) try { place(at(from), to); } catch (e) { if (e.code !== "ENOENT") throw e; }
        for (const f of drop) try { fs.rmSync(at(f), { force: true, recursive: true }); } catch (e) { console.warn(`Notes: a file that isn't needed any more couldn't be removed: ${e.message}`); }
        if (sealed) keepCopy(file);
      },
    };
    if (late) try { b.commit(); } catch (e) { console.warn(`Notes: the list of notes couldn't be saved: ${e.message}`); }
    fillRecs(b);
    books.set(key, b);
    if (!opened.has(key)) {
      opened.add(key);
      // what was being written when the server was stopped
      for (const d of ["n", "t", "p", "b"]) for (const f of names(d)) if (f.endsWith(".tmp")) try { fs.rmSync(at(`${d}/${f}`), { force: true }); } catch {}
      // (and once soon, for a server that never runs six hours on end, as the desktop app's own)
      setTimeout(() => tidyOne(key), 60_000).unref();
    }
    return b;
  }
  // The record of the password a locked note is locked with, when the note came without it (an app up to 0.1.27 leaves it
  // out for a note locked by its folder): the nearest folder's that has one. A folder that waits in Recently deleted
  // counts too, for what was in it.
  function recFor(b, id, n) {
    if (n.set?.lock === "own") return n.lock ?? null;
    const here = lockAt(b, n.folder);
    if (here?.set.lock === "own" && here.lock) return here.lock;
    const gone = Object.entries(b.db.trash.folders), seen = new Set();
    const inBin = (list, x) => gone.find(([k, f]) => !seen.has(k) && (f[list] ?? []).includes(x))?.[0] ?? null;
    let at = inBin("notes", id) ?? n.folder;
    while (at && !seen.has(at)) {
      seen.add(at);
      const f = own(b.db.folders, at) ?? own(b.db.trash.folders, at);
      if (!f) return null;
      if (f.set?.lock === "own" && f.lock) return f.lock;
      at = inBin("folders", at) ?? f.parent ?? null;
    }
    return null;
  }
  function fillRecs(b) { for (const list of [b.db.notes, b.db.trash.notes]) for (const [id, n] of Object.entries(list)) if (n.enc === 2 && !n.lock) { const rec = recFor(b, id, n); if (rec) n.lock = rec; } }
  // The same for the versions of these notes, before a folder's lock changes or the folder goes
  function fillVersions(b, put) {
    for (const list of [b.db.notes, b.db.trash.notes]) for (const [id, n] of Object.entries(list)) {
      if (n.enc !== 2 || !n.lock) continue;
      const vs = b.versions(id), bare = vs.filter((v) => v.enc === 2 && !v.lock);
      if (!bare.length) continue;
      for (const v of bare) v.lock = n.lock;
      put[`v/${id}/list.json`] = JSON.stringify(vs);
    }
  }
  // Words locked with the notes' key are only taken while there is a Notes password, and it's the one they were locked with
  // (key: its salt, which an app up to 0.1.27 doesn't say). A device that was away while the password was turned off is
  // told "no-vault": it reads the notebook first, and sends its words again the way they are kept now.
  const noVault = (b, key) => !b.db.vault || (typeof key === "string" && key !== b.db.vault.salt);
  // ---- one file, several locks ----
  // A picture or book never belongs to one note: other notes, earlier versions and deleted notes can show it too, each
  // under a lock of its own. So a file is kept once for each lock that something showing it has: its forms, { as (the lock,
  // as tagOf; "?…": locked, and an app up to 0.1.27 didn't say how), key (as "1": which of the notes' keys, "salt:gen"), v (new
  // each time it's sent), file, stored, type, rec (as "2:…": the record of its password, as long as the file is here) }. Nothing is ever put over a form that is still shown. What a form is missing for is
  // told to the devices (lacking, needs), and a form that nothing needs any more goes (spare).
  const KINDS = { picture: "pictures", book: "books" };
  // What shows each file: pictures / books → id → Map(lock → a note that shows it so). null: a note's history can't be read now
  function shown(b) {
    const out = { pictures: new Map(), books: new Map() };
    if (![b.db.notes, b.db.trash.notes].some((l) => Object.keys(l).length)) return out;
    const add = (id, x, note) => {
      const tag = tagOf(x);
      for (const list of ["pictures", "books"]) for (const f of x[list] ?? note[list] ?? []) { if (!out[list].has(f)) out[list].set(f, new Map()); const m = out[list].get(f); if (!m.has(tag)) m.set(tag, id); }
    };
    for (const list of [b.db.notes, b.db.trash.notes]) for (const [id, n] of Object.entries(list)) add(id, n, n);
    if (![b.db.pictures, b.db.books].some((l) => Object.keys(l).length)) return out;
    try { for (const list of [b.db.notes, b.db.trash.notes]) for (const [id, n] of Object.entries(list)) for (const v of b.history(id)) add(id, v, n); } catch { return null; }
    return out;
  }
  // The record of the password a form is under stays with it: its note or folder may have another by then, or be gone for good.
  // (A form whose lock isn't known: the folders' records stay, db.recs)
  function remember(b) {
    const forms = [...Object.values(b.db.pictures), ...Object.values(b.db.books)].flatMap((f) => f.forms);
    if (forms.some((x) => x.as[0] === "?")) b.db.recs = recordsIn({ ...b.db, notes: {}, trash: { ...b.db.trash, notes: {} } }).slice(0, 50); else delete b.db.recs;
    const bare = forms.filter((x) => x.as[0] === "2" && !x.rec);
    if (!bare.length) return;
    const recs = new Map(recordsIn(b.db).map((r) => ["2:" + saltOf(r), r]));
    if (bare.some((x) => !recs.has(x.as))) for (const l of [b.db.notes, b.db.trash.notes]) for (const id of Object.keys(l)) { try { for (const v of b.history(id)) if (v.enc === 2 && v.lock) recs.set("2:" + saltOf(v.lock), v.lock); } catch { /* read at the next save */ } }
    for (const x of bare) if (recs.has(x.as)) x.rec = recs.get(x.as);
  }
  const formOf = (f, as) => f?.forms.find((x) => x.as === as);
  const keyParts = (key) => { const k = String(key ?? "").lastIndexOf(":"); return k < 0 ? [null, -1] : [key.slice(0, k), Number(key.slice(k + 1))]; };
  // Locked with the notes' key as it is now? (an earlier one still opens, once it's given: it's asked for again)
  const isNow = (b, x) => { if (x.as !== "1" || !b.db.vault) return true; const [salt, gen] = keyParts(x.key); return salt === b.db.vault.salt && gen >= b.db.vault.gen; };
  const meets = (b, f, as) => { const x = formOf(f, as); return !!x && (!x.key || !b.db.vault || keyParts(x.key)[0] === b.db.vault.salt); };
  // Which of these files aren't here under this lock. (An app up to 0.1.27 only hears of those it can do something about.)
  const lacking = (b, kind, ids, as, knows) => ids.filter((id) => { const f = own(b.db[KINDS[kind]], id); return !f || (knows ? as !== "2:null" && !(meets(b, f, as) && isNow(b, formOf(f, as))) : as === "0" && !formOf(f, as)); });
  const gaps = (b, n, knows = true) => ({ missing: lacking(b, "picture", n.pictures ?? [], tagOf(n), knows), missingBooks: lacking(b, "book", n.books ?? [], tagOf(n), knows) });
  function needs(b) {
    const all = shown(b), out = [];
    if (all) for (const kind of ["picture", "book"]) for (const [id, tags] of all[KINDS[kind]]) for (const [as, note] of tags) {
      if (out.length >= 2000) return out;
      if (!lacking(b, kind, [id], as, true).length) continue;
      // (recs: the passwords it's here under: a device that has none of them open asks for one)
      const f = own(b.db[KINDS[kind]], id), recs = f ? [...new Set(f.forms.flatMap((x) => (x.as[0] === "?" ? b.db.recs ?? [] : x.rec ? [x.rec] : [])))] : [];
      out.push({ kind, id, as, note, ...(f ? { size: f.size } : {}), ...(recs.length ? { recs } : {}) });
    }
    return out;
  }
  // The passwords of their own that something here is still under (their salts; null: it can't be told now): a device that took
  // one off keeps its key as long
  function under(b) {
    const tags = new Set([...Object.values(b.db.pictures), ...Object.values(b.db.books)].flatMap((f) => f.forms.flatMap((x) => (x.as[0] === "?" ? (b.db.recs ?? []).map((r) => "2:" + saltOf(r)) : [x.as]))));
    try { for (const list of [b.db.notes, b.db.trash.notes]) for (const [id, n] of Object.entries(list)) for (const x of [n, ...b.history(id)]) tags.add(tagOf(x)); } catch { return null; }
    return [...tags].filter((t) => t[0] === "2").map((t) => t.slice(2));
  }
  // Forms nothing needs any more. One under a lock nobody has now stays while another is missing, as it can be made from
  // it; a readable one goes as soon as the file is here locked (however: an app up to 0.1.27 may have) and nothing readable shows it.
  const without = (b, f, tags) => {
    const all = [...tags.keys()], done = all.every((t) => meets(b, f, t) && isNow(b, formOf(f, t))), some = all.some((t) => meets(b, f, t)) || f.forms.some((x) => x.as[0] === "?");
    return f.forms.filter((x) => !tags.has(x.as) && (x.as === "0" ? some : done));
  };
  function spare(b) {
    const files = ["pictures", "books"].flatMap((l) => Object.entries(b.db[l]).filter(([, f]) => f.forms.length > 1).map(([id, f]) => [l, id, f])), all = files.length ? shown(b) : null, drop = [];
    if (all) for (const [l, id, f] of files) {
      const tags = all[l].get(id);
      if (!tags) continue; // (in nothing now: all of it goes a day later, tidy)
      const go = without(b, f, tags);
      if (!go.length) continue;
      f.forms = f.forms.filter((x) => !go.includes(x));
      drop.push(...go.map((x) => `${l[0]}/${x.file}`));
    }
    return drop;
  }
  // The lock a file comes under: { as, key }. null: it doesn't say so rightly. An app up to 0.1.27 only says whether it's locked
  function comesAs(url, enc) {
    const as = url.searchParams.get("as"), key = url.searchParams.get("key");
    if (!as) return { as: enc ? "?" + crypto.randomBytes(3).toString("hex") : "0" };
    if (!/^(0|1|2:[A-Za-z0-9+/=_-]{1,64})$/.test(as) || enc !== (as !== "0")) return null;
    return { as, ...(as === "1" && key && /^[A-Za-z0-9+/=_-]{1,64}:\d{1,9}$/.test(key) ? { key } : {}) };
  }
  // Is this form wanted? Anything, of a file that isn't here at all; else only one that something showing it still needs.
  function wanted(b, kind, id, /** @type {{ as: string, key?: string }} */ { as, key }, again) {
    const f = own(b.db[KINDS[kind]], id);
    if (!f) return true;
    const tags = shown(b)?.[KINDS[kind]].get(id) ?? new Map(), x = formOf(f, as);
    if (as[0] === "?") return again || f.forms.every((y) => y.as === "0") || [...tags.keys()].some((t) => t !== "0" && !meets(b, f, t));
    if (!tags.has(as)) return false;
    if (!x) return true;
    const [salt, gen] = keyParts(key), [hadSalt, hadGen] = keyParts(x.key);
    return !isNow(b, x) && salt === b.db.vault.salt && (salt !== hadSalt || gen > hadGen);
  }
  // Kept in the list: gives the file's name. (Of a lock that wasn't said only the last two: nothing tells which is needed.)
  function addForm(b, kind, id, form, size) {
    const list = b.db[KINDS[kind]], had = own(list, id)?.forms ?? [], same = had.find((x) => x.as === form.as);
    const file = same?.file ?? (had.some((x) => x.file === id) ? nameFor(id, form.as) : id);
    let forms = [...had.filter((x) => x !== same), { ...form, v: crypto.randomBytes(6).toString("hex"), file }];
    const go = form.as[0] === "?" ? forms.filter((x) => x.as[0] === "?").slice(0, -2) : [];
    forms = forms.filter((x) => !go.includes(x));
    list[id] = { size, forms };
    return { file, drop: go.map((x) => `${KINDS[kind][0]}/${x.file}`) };
  }
  // How much room all files of a kind take once this form is here
  function roomWith(b, kind, id, form) {
    const list = b.db[KINDS[kind]], f = own(list, id), all = Object.values(list).reduce((s, x) => s + x.forms.reduce((k, y) => k + y.stored, 0), 0);
    if (!f) return all + form.stored;
    const next = { ...f, forms: [...f.forms.filter((x) => x.as !== form.as), form] }, tags = shown(b)?.[KINDS[kind]].get(id);
    return all - [...f.forms.filter((x) => x.as === form.as), ...(tags ? without(b, next, tags) : [])].reduce((s, x) => s + x.stored, 0) + form.stored;
  }
  // The form to send: the one asked for (v, or as: the lock of the note that shows it), else the likeliest to be of use, and
  // the others it's here as (have), to try next
  function formFor(b, kind, url) {
    const id = url.searchParams.get("id") ?? "", f = isId(id) ? own(b.db[KINDS[kind]], id) : null, as = url.searchParams.get("as"), v = url.searchParams.get("v");
    const here = (f?.forms ?? []).filter((x) => fs.existsSync(path.join(b.dir, KINDS[kind][0], x.file)));
    if (v) { const x = here.find((y) => y.v === v); return x ? { x, size: f.size, have: [] } : null; }
    const live = new Set(Object.values(b.db.notes).filter((n) => n[KINDS[kind]]?.includes(id)).map(tagOf));
    const rank = (x) => (as && x.as === as ? 0 : x.as[0] === "?" ? 3 : x.as === "0" ? (as ? 4 : 1) : live.has(x.as) ? 2 : 5);
    const all = here.reverse().sort((x, y) => rank(x) - rank(y) || (x.as < y.as && x.as[0] !== "?" ? -1 : 0));
    return all.length ? { x: all[0], size: f.size, have: all.map((y) => y.v) } : null;
  }
  const formHeads = ({ x, have }, more) => ({ "x-file-form": x.as[0] === "?" ? "?" : x.as, "x-file-v": x.v, "x-file-have": have.join(","), "access-control-expose-headers": ["x-file-form", "x-file-v", "x-file-have", ...more].join(", ") });
  // A change that failed (a full disk) is no change: the list is read from the disk again, as the devices were told no.
  function safely(user, fn) {
    try { return fn(book(user)); } catch (e) { books.delete(path.basename(dirOf(user))); throw e; }
  }

  // Every six hours, not at each save: it reads every note's versions (with thousands of notes, thousands of files).
  // Pictures in no note any more are removed a day after that is first seen, so undoing (here or on a device that was
  // offline) still finds them.
  function tidy(b) {
    let changed = false;
    const put = {}, drop = [];
    // (R) Recently deleted: a note or folder waits 30 days, then goes for good
    for (const [id, n] of Object.entries(b.db.trash.notes)) if (now() - n.deleted > KEEP_DELETED) { delete b.db.trash.notes[id]; drop.push(`t/${id}.md`); if (!own(b.db.notes, id)) drop.push(`v/${id}`); }
    for (const [id, f] of Object.entries(b.db.trash.folders)) if (now() - f.deleted > KEEP_DELETED) { delete b.db.trash.folders[id]; changed = true; }
    const kept = [...Object.values(b.db.notes), ...Object.values(b.db.trash.notes)]; // (a deleted note's pictures stay while it can still come back)
    // (R) a book file in no note (nor in Recently deleted) goes a day later too
    const past = tidyVersions(b, put, drop);
    for (const [list, d, used] of /** @type {[any, string, Set<string>][]} */ ([[b.db.pictures, "p", new Set([...kept, ...past].flatMap((n) => n.pictures ?? []))], [b.db.books, "b", new Set([...kept, ...past].flatMap((n) => n.books ?? []))]])) {
      for (const [id, f] of Object.entries(list)) {
        if (used.has(id)) { if (f.free) { delete f.free; changed = true; } continue; }
        if (!f.free) { f.free = now(); changed = true; }
        else if (now() - f.free > DAY) { drop.push(...f.forms.map((x) => `${d}/${x.file}`)); delete list[id]; }
      }
    }
    strays(b, drop);
    if (changed || drop.length || Object.keys(put).length) b.commit({ put, drop });
  }
  // A file no list names is left from a save that was stopped or couldn't remove it, and may be a readable copy of a
  // note that is encrypted now: it goes. Not one from the last hour, and never once the list was taken from the copy
  // before the last save (db.rescued): that one may not name everything it should.
  // A note the list doesn't know at all may have been made and deleted after an older list was put back from a backup: what
  // is left of it waits as long as Recently deleted does.
  const old = (b, f, age = 3_600_000) => { try { const s = fs.statSync(path.join(b.dir, f)); return !b.db.rescued && now() - Math.max(s.mtimeMs, s.ctimeMs) > age; } catch { return false; } };
  function strays(b, drop) {
    const names = (d) => { try { return fs.readdirSync(path.join(b.dir, d)).filter((f) => f.endsWith(".md")); } catch { return []; } };
    const notes = b.db.notes, binned = b.db.trash.notes;
    for (const f of names("t")) {
      const id = f.slice(0, -3);
      if (ID.test(id) && !own(binned, id) && (own(notes, id) ? fs.existsSync(path.join(b.dir, "n", f)) && old(b, `t/${f}`) : old(b, `t/${f}`, KEEP_DELETED))) drop.push(`t/${f}`);
    }
    for (const [d, list] of /** @type {[string, any][]} */ ([["p", b.db.pictures], ["b", b.db.books]])) {
      const named = new Set(Object.values(list).flatMap((f) => f.forms.map((x) => x.file)));
      let files = []; try { files = fs.readdirSync(path.join(b.dir, d)); } catch { /* none yet */ }
      for (const f of files) if (!named.has(f) && ID.test(f.slice(0, 36)) && old(b, `${d}/${f}`)) drop.push(`${d}/${f}`);
    }
    for (const id of [...Object.keys(notes), ...Object.keys(binned)]) {
      const files = names(`v/${id}`);
      if (!files.length) continue;
      let list;
      try { list = JSON.parse(fs.readFileSync(path.join(b.dir, "v", id, "list.json"), "utf8")); } catch { continue; } // (can't be read: it says nothing about which are needed)
      if (!Array.isArray(list)) continue;
      const named = new Set(list.map((v) => `${v.at}.md`));
      for (const f of files) if (!named.has(f) && old(b, `v/${id}/${f}`)) drop.push(`v/${id}/${f}`);
    }
  }
  // The note as it was (was: its words), kept as a version before this save, when its words were last saved a sitting ago
  // and the words or name change. What to write and remove goes into files, with the rest of the save.
  function keepVersion(b, files, id, old, next, body, was, always = false) {
    // locked from now on (encryption turned on, or a lock of its own): no readable copy of it may stay behind
    if (next.enc && !old.enc) return dropReadable(b, files, id);
    if (!always && now() - (old.wrote ?? old.at ?? 0) < SESSION) return;
    if (was === body && (old.title ?? "") === (next.title ?? "")) return;
    if (!was.trim() && !old.title) return;
    const list = b.versions(id), same = list.find((v) => v.at === old.at);
    if (same && same.title === (old.title ?? "")) { try { if (fs.readFileSync(path.join(b.dir, "v", id, `${same.at}.md`), "utf8") === was) return; } catch {} } // kept already
    let at = old.at ?? now();
    while (list.some((v) => v.at === at)) at++; // (a version goes by its time)
    files.put[`v/${id}/${at}.md`] = was;
    list.unshift({ at, kept: now(), by: old.by?.edited ?? null, title: old.title ?? "", type: old.type, enc: old.enc ?? 0, lock: old.lock ?? null, size: was.length, pictures: old.pictures ?? [], books: old.books ?? [] });
    for (const v of list.splice(KEEP_VERSIONS)) files.drop.push(`v/${id}/${v.at}.md`);
    files.put[`v/${id}/list.json`] = JSON.stringify(list);
  }
  function dropReadable(b, files, id) {
    const list = b.versions(id), keep = list.filter((v) => v.enc);
    if (keep.length === list.length) return;
    for (const v of list) if (!v.enc) files.drop.push(`v/${id}/${v.at}.md`);
    files.put[`v/${id}/list.json`] = JSON.stringify(keep);
  }
  // Old versions go after VERSION_AGE, and all of a note's once the note has gone for good. Answers the ones that stay.
  function tidyVersions(b, put, drop) {
    let ids;
    try { ids = fs.readdirSync(path.join(b.dir, "v")); } catch { return []; }
    const all = [];
    for (const id of ids) {
      if (!ID.test(id)) continue;
      if (!own(b.db.notes, id) && !own(b.db.trash.notes, id)) { if (old(b, `v/${id}`, KEEP_DELETED) && !["n", "t"].some((d) => fs.existsSync(path.join(b.dir, d, id + ".md")))) drop.push(`v/${id}`); continue; } // (with its text, never before it)
      // (kept: when it was made, or, when the server's clock stood wrong then (1970, before it was set), when its words were
      // written, if that's later; for one from before that was noted, its file says so: its words can be much older)
      const madeAt = (v) => { try { return Math.max(v.at, fs.statSync(path.join(b.dir, "v", id, `${v.at}.md`)).mtimeMs); } catch { return v.at; } };
      const list = b.versions(id), keep = list.filter((v) => now() - Math.max(v.kept ?? 0, v.at) <= VERSION_AGE || (!v.kept && now() - madeAt(v) <= VERSION_AGE));
      if (keep.length !== list.length) {
        for (const v of list) if (!keep.includes(v)) drop.push(`v/${id}/${v.at}.md`);
        put[`v/${id}/list.json`] = JSON.stringify(keep);
      }
      all.push(...keep);
    }
    return all;
  }
  // (unreadable: left alone; gone meanwhile: nothing to do)
  function tidyOne(user) { if (!fs.existsSync(dirOf(user))) return; try { safely(user, tidy); } catch (e) { console.warn(`Notes: the notes' folder couldn't be tidied: ${e.message}`); } }
  function tidyAll() {
    let users;
    try { users = fs.readdirSync(root); } catch { return; } // no notes yet
    for (const u of users) tidyOne(u);
  }
  setInterval(tidyAll, 6 * 3_600_000).unref();

  const told = (user, what) => broadcast("notebook", what, user);
  const folderIn = (b, id) => (typeof id === "string" && Object.hasOwn(b.db.folders, id) ? id : null);
  // A folder a folder may go in: not itself or one below it, and no deeper than src/lib/folders.js allows.
  const parentFor = (b, id, parent) => {
    const p = folderIn(b, parent);
    if (!p) return null;
    const list = Object.entries(b.db.folders).map(([fid, f]) => ({ id: fid, parent: f.parent ?? null }));
    return canNest(list, id, p) ? p : null;
  };
  // The nearest folder, from this one up, that sets a lock
  function lockAt(b, id) { for (let f = own(b.db.folders, id), k = 0; f && k < 50; f = own(b.db.folders, f.parent), k++) if (f.set && Object.hasOwn(f.set, "lock")) return f; return null; }
  const time = (v) => (Number.isFinite(v) && v > 0 ? Math.min(v, now() + 60_000) : now());
  // (N-63) A device that changes a folder from an older copy of it: only what it changed (changed: the names of the fields)
  // goes over what's here. A lock changed on both: the stricter one stays. (wasLock: the lock it started from)
  // A device that doesn't say what it changed (an app up to 0.1.27) never takes a lock off, puts an earlier password
  // back, or turns off encryption it hadn't heard of.
  function keepTheirs(next, old, changed, wasLock) {
    const has = (k) => changed.includes(k), take = (key, from) => { if (from.set && Object.hasOwn(from.set, key)) next.set[key] = from.set[key]; else delete next.set[key]; };
    const theirs = () => { take("lock", old); next.lock = old.lock ?? null; };
    if (!changed) {
      if (rank(old.set) > rank(next.set) || (rank(old.set) === 2 && (!next.lock || (old.recs ?? []).some((x) => sameRec(x, next.lock))))) theirs();
      if (old.set?.encrypt === true && !Object.hasOwn(next.set, "encrypt")) next.set.encrypt = true;
      return;
    }
    if (!has("name")) { next.name = old.name; if (old.enc) next.enc = 1; else delete next.enc; }
    if (!has("parent")) next.parent = old.parent ?? null;
    if (!has("link")) next.link = old.link ?? null;
    if (!has("order")) next.order = old.order ?? null;
    for (const k of Object.keys(SETTINGS.folder)) if (k !== "lock" && !has("set." + k)) take(k, old);
    const moved = (wasLock?.value ?? null) !== (old.set?.lock ?? null) || !sameRec(wasLock?.rec ?? null, old.lock ?? null);
    if (!has("set.lock") || (moved && rank(old.set) >= rank(next.set))) theirs();
  }
  // Changes only from Notes' own page (index.js ownPage).
  const change = (fn) => async (req, res, url, send) => {
    if (!ownPage(req)) return send(res, 403, { error: "not-from-app" });
    const b = await bodyJson(req, LIMITS.text * 4 + 100_000);
    return safely(req.user.id, (mine) => fn(mine, b, (code, data) => send(res, code, data), req.user.id));
  };

  const routes = {
    "GET /api/notebook": (req, res, url, send) => {
      const { db } = book(req.user.id);
      const need = needs(book(req.user.id)), still = under(book(req.user.id));
      send(res, 200, { folders: Object.entries(db.folders).map(([id, f]) => ({ id, name: f.name, parent: f.parent ?? null, set: f.set ?? {}, lock: f.lock ?? null, link: f.link ?? null, order: Number.isFinite(f.order) ? f.order : null, ...(f.enc ? { enc: 1 } : {}), ...(f.recs?.length ? { recs: f.recs } : {}) })),
        notes: Object.entries(db.notes).map(([id, n]) => ({ id, rev: n.rev })), settings: db.settings ?? {}, prefs: db.prefs ?? {}, vault: db.vault ?? null, ...(db.retired?.length ? { retired: db.retired } : {}), ...(need.length ? { need } : {}), ...(still?.length === 0 ? {} : { under: still }), caps: CAPS });
    },
    // Several notes with their text: as many of those asked for as fit in one answer (the device asks again for the rest).
    "POST /api/notebook/read": change((b, { ids }, reply) => {
      // unreadable: notes that are in the list and whose text can't be read. Said, never sent as empty ones.
      const notes = [], unreadable = [];
      let size = 0;
      for (const id of Array.isArray(ids) ? ids.slice(0, 200) : []) {
        if (!isId(id) || !own(b.db.notes, id)) continue;
        let n;
        try { n = b.full(id); }
        catch (e) {
          unreadable.push(id);
          if (!told503.has(id)) { told503.add(id); console.error(`Notes: the text of a note couldn't be read, so devices aren't sent that note: ${e.message}`); }
          continue;
        }
        if (notes.length && size + n.body.length > 4_000_000) break;
        size += n.body.length; notes.push(n);
      }
      reply(200, { notes, ...(unreadable.length ? { unreadable } : {}) });
    }),
    "PUT /api/notebook/note": change((b, { note: n, base, from, keep, sealsVersions, sameWords, send, locks, key, forms }, reply, user) => {
      if (!n || !isId(n.id) || typeof n.body !== "string") return reply(400, { error: "bad-request" });
      if (n.body.length > LIMITS.text) return reply(413, { error: "too-big" });
      const old = own(b.db.notes, n.id);
      if (!old && Object.keys(b.db.notes).length >= LIMITS.notes) return reply(409, { error: "too-many" });
      // enc: the title and text are locked on the device (src/core/vault.js): the server keeps what it's given and can't read it
      const enc = n.enc === 1 || n.enc === 2 ? n.enc : 0;
      /** @type {any} */
      const next = { title: enc ? "" : String(n.title ?? "").replace(/\s+/g, " ").trim().slice(0, 200), type: ["plain", "rich", "book"].includes(n.type) ? n.type : "rich", folder: folderIn(b, n.folder),
        pinned: !!n.pinned, at: time(n.at), created: old?.created ?? time(n.created), set: pickFrom(SETTINGS.note, n.set), enc,
        lock: enc === 2 ? (b64(n.lock, LOCK_MAX) && n.lock ? n.lock : recFor(b, n.id, { folder: n.folder, set: n.set })) : null, link: cleanLink(n.link), by: cleanBy(n.by, old?.by),
        // (CS-2) a copy made when the same note was changed on two devices: which note it's the copy of
        ...(isId(n.copyOf) ? { copyOf: n.copyOf } : old?.copyOf ? { copyOf: old.copyOf } : {}) };
      // (R) the book files it names (a locked note's are named beside it), and those not here yet: gaps
      const books = enc ? (Array.isArray(n.books) ? n.books.filter(isId).slice(0, 4) : []) : bookIds(n.body);
      // (null: the note's file is gone from this server: what this device has is then the best there is, and is taken)
      const was = old ? b.textOrGone(n.id) : "";
      // (the note as it is here goes with it: an app up to 0.1.27 settles with that, and sends its words readable next time)
      if (enc === 1 && noVault(b, key) && !(old?.enc === 1 && was === n.body)) return reply(409, { error: "no-vault", ...(old && was !== null ? { note: b.full(n.id, { settling: true }) } : {}) });
      if ((old?.rev ?? 0) !== (Number(base) || 0) && was !== null) {
        // the very same change again (its answer got lost on the way): nothing to settle
        if (old && ["title", "type", "folder", "pinned", "enc"].every((k) => (old[k] ?? 0) === (next[k] ?? 0)) && ["set", "lock", "link"].every((k) => JSON.stringify(old[k] ?? {}) === JSON.stringify(next[k] ?? {})) && was === n.body) return reply(200, { rev: old.rev, ...gaps(b, old, forms === true) });
        return reply(409, { error: "changed", note: b.full(n.id, { settling: true }) });
      }
      // (its folder was given a password of its own on another device, and the words came readable: a device that says it
      // knows what to do then (locks) is told, and sends them locked once it has the password)
      if (locks === true && enc !== 2 && !next.link && !(n.set && Object.hasOwn(n.set, "lock")) && lockAt(b, next.folder)?.set.lock === "own") return reply(409, { error: "folder-locked" });
      // (encrypted from now on: an app that can encrypt the note's readable versions first is asked to, so its history is
      // kept; with an older one they go, as before, so no readable copy stays: review of hard1)
      if (old && enc && !old.enc && sealsVersions === true && b.versions(n.id).some((v) => !v.enc)) return reply(409, { error: "versions-readable" });
      // deleted on another device and written in on this one: it's back with this one's words, and those it was deleted
      // with (the other device may have added some) are kept as a version. Readable ones, while the note comes encrypted:
      // as a version first, which the app is then asked to encrypt too (else they'd go with the readable copies, below)
      const binned = own(b.db.trash.notes, n.id);
      const binWords = () => { try { return fs.readFileSync(path.join(b.dir, "t", n.id + ".md"), "utf8"); } catch (e) { if (e.code !== "ENOENT") throw e; return null; } };
      if (!old && enc && binned && !binned.enc && sealsVersions === true) {
        const words = binned.kept ? null : binWords(), first = { put: {}, drop: [] };
        if (words !== null) { keepVersion(b, first, n.id, binned, { ...next, enc: 0 }, n.body, words, true); b.db.trash.notes[n.id] = { ...binned, kept: true }; b.commit(first); }
        if (b.versions(n.id).some((v) => !v.enc)) return reply(409, { error: "versions-readable" });
      }
      // (a locked note's pictures are named beside it: its text can't be read here)
      next.pictures = enc ? (Array.isArray(n.pictures) ? n.pictures.filter(isId).slice(0, 500) : []) : pictureIds(n.body);
      next.books = books;
      // (one that was deleted goes on counting: begun again, a third device's older copy would pass for the newest and
      // write over this one)
      next.rev = (old?.rev ?? binned?.rev ?? 0) + 1;
      // (sameWords: an encrypted note sent again with its words as they were, only locked again (a new key, M-6) or moved:
      // its encrypted text always looks new, but it's no new version; review of hard1)
      const relocked = sameWords === true && enc && old?.enc === enc, files = { put: { [`n/${n.id}.md`]: n.body }, drop: [] };
      if (old && was !== null && !(relocked && keep !== true)) keepVersion(b, files, n.id, old, next, n.body, was, keep === true);
      // wrote: when its words last changed here
      next.wrote = old && (relocked || (was === n.body && (old.title ?? "") === next.title)) ? old.wrote ?? old.at : now();
      // sends: the names devices gave the last few sends of this note. One whose answer got lost is told apart from another
      // device's change by it (src/stores/notebook.js sendNote). "-": a save without a name (an app up to 0.1.27), so the
      // name before it isn't taken for the last save.
      next.sends = [...(old?.sends ?? []), typeof send === "string" && /^[\w-]{1,16}$/.test(send) ? send : "-"].slice(-4);
      b.db.notes[n.id] = next;
      if (binned) {
        const words = binned.kept ? null : binWords();
        if (words !== null) keepVersion(b, files, n.id, binned, next, n.body, words, true);
        delete b.db.trash.notes[n.id]; files.drop.push(`t/${n.id}.md`);
      }
      b.commit({ ...files, sealed: !!(enc && (old ?? binned) && !(old ?? binned).enc) });
      told(user, { from, id: n.id });
      // folder: where it is now (a folder deleted meanwhile on another device puts it in none: the device learns so, S-16)
      reply(200, { rev: next.rev, ...gaps(b, next, forms === true), folder: next.folder });
    }),
    // (R, Round B) a note's earlier versions, newest first (without their words), and one version with its words
    "GET /api/notebook/versions": (req, res, url, send) => {
      const b = book(req.user.id), id = url.searchParams.get("id");
      if (!isId(id) || !(own(b.db.notes, id) || own(b.db.trash.notes, id))) return send(res, 404, { error: "not-found" });
      send(res, 200, { versions: b.versions(id).map(({ pictures, kept, ...v }) => v) });
    },
    "GET /api/notebook/version": (req, res, url, send) => {
      const b = book(req.user.id), id = url.searchParams.get("id"), at = Number(url.searchParams.get("at"));
      const v = isId(id) ? b.versions(id).find((x) => x.at === at) : null;
      if (!v) return send(res, 404, { error: "not-found" });
      let body;
      try { body = fs.readFileSync(path.join(b.dir, "v", id, `${at}.md`), "utf8"); } catch { return send(res, 404, { error: "not-found" }); }
      const { pictures, kept, ...meta } = v;
      send(res, 200, { ...meta, body });
    },
    // A version encrypted where it's kept, by the device that has the key (body: its cipher, as a note's): a readable one,
    // before its note goes encrypted (turning encryption on keeps the history: review of hard1), or one locked with the
    // notes' earlier key, locked again with the new one (M-6). One with a password of its own is left as it is.
    "POST /api/notebook/version/seal": change((b, { id, at, body, relock, enc, lock, title, pictures, books: names }, reply) => {
      if (!isId(id) || !(own(b.db.notes, id) || own(b.db.trash.notes, id))) return reply(404, { error: "gone" });
      if (typeof body !== "string" || (!body && !(relock === true && enc === 0)) || body.length > LIMITS.text * 2) return reply(400, { error: "bad-request" });
      if ((relock !== true || enc === 1) && noVault(b)) return reply(409, { error: "no-vault" });
      const list = b.versions(id), v = Number.isFinite(at) ? list.find((x) => x.at === at) : null;
      if (!v) return reply(404, { error: "gone" });
      // relock: under the lock the note has now: none (0), the notes' key (1) or a password of its own (2, with its record)
      if (relock === true) {
        if (![0, 1, 2].includes(enc) || (enc === 2 && !(b64(lock, LOCK_MAX) && lock))) return reply(400, { error: "bad-request" });
        Object.assign(v, { enc, title: enc ? "" : String(title ?? "").slice(0, 200), lock: enc === 2 ? lock : null, size: body.length, ...(!enc ? { pictures: pictureIds(body), books: bookIds(body) } : { ...(Array.isArray(pictures) ? { pictures: pictures.filter(isId).slice(0, 500) } : {}), ...(Array.isArray(names) ? { books: names.filter(isId).slice(0, 4) } : {}) }) });
      } else {
        if (v.enc === 2) return reply(409, { error: "own-lock" });
        Object.assign(v, { enc: 1, title: "", size: body.length });
      }
      b.commit({ put: { [`v/${id}/${v.at}.md`]: body, [`v/${id}/list.json`]: JSON.stringify(list) } });
      reply(200, { ok: true, ...gaps(b, v) });
    }),
    "POST /api/notebook/delete": change((b, { id, base, from }, reply, user) => {
      const old = own(b.db.notes, id);
      if (!old) return reply(200, { ok: true });
      // written in on another device since: it stays
      if (old.rev !== base && b.textOrGone(id) !== null) return reply(409, { error: "changed", note: b.full(id, { settling: true }) });
      // (R) into Recently deleted for 30 days, with the name of the folder it was in (to put it back there)
      b.db.trash.notes[id] = { ...old, deleted: now(), folderName: old.folder ? b.db.folders[old.folder]?.name ?? null : null, ...(old.folder && b.db.folders[old.folder]?.enc ? { folderNameEnc: 1 } : {}) };
      delete b.db.notes[id];
      b.commit({ move: [[`n/${id}.md`, `t/${id}.md`]] });
      told(user, { from, id });
      reply(200, { ok: true });
    }),
    // A folder: its name, the folder it's in (a subfolder) and its own settings (src/lib/settings.js). lock: a folder
    // with a password of its own keeps that password's check here, locked (src/core/vault.js), never the password.
    "PUT /api/notebook/folder": change((b, { id, name, enc, parent, set, lock, link, order, changed, wasLock, key, from }, reply, user) => {
      const old = own(b.db.folders, id);
      // enc: the name is encrypted on the device (an encrypted or locked folder, security audit M-7): kept as given.
      // A device from before 0.1.25 sends an encrypted name back as it got it, without saying so: it stays encrypted.
      if (!enc && old?.enc && typeof name === "string" && name.slice(0, 80) === old.name.slice(0, 80)) { name = old.name; enc = 1; }
      name = enc === 1 ? (b64(name, 1000) && name ? name : "") : String(name ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
      if (!isId(id) || !name) return reply(400, { error: "bad-request" });
      // deleted meanwhile on another device (it's in Recently deleted): it stays deleted, and the device is told,
      // instead of the folder coming back empty while it also waits there (functionality audit S-15)
      if (!old && own(b.db.trash.folders, id)) return reply(410, { error: "deleted" });
      if (!old && Object.keys(b.db.folders).length >= LIMITS.folders) return reply(409, { error: "too-many" });
      // (an app up to 0.1.27 only goes on with the rest, and sends the folder again in its next round, readable, when it's
      // told there's no room)
      if (enc === 1 && noVault(b, key) && name !== old?.name) return reply(409, { error: key === undefined ? "too-many" : "no-vault" });
      const next = { name, ...(enc === 1 ? { enc: 1 } : {}), parent: parentFor(b, id, parent), set: pickFrom(SETTINGS.folder, set), lock: b64(lock, LOCK_MAX) && lock ? lock : null, link: cleanLink(link), order: Number.isFinite(order) ? Math.max(-1e9, Math.min(1e9, order)) : null };
      if (old) keepTheirs(next, old, Array.isArray(changed) ? changed : null, wasLock);
      const files = { put: {} };
      if (old && (rank(old.set) || rank(next.set) || (old.parent ?? null) !== next.parent)) { fillRecs(b); fillVersions(b, files.put); }
      // (the records a folder had before: what's locked with one of them, by a device that hadn't heard yet, can be opened)
      const recs = [...(old?.lock && !sameRec(old.lock, next.lock) ? [old.lock] : []), ...(old?.recs ?? [])].filter((x) => !sameRec(x, next.lock)).slice(0, 20);
      b.db.folders[id] = { ...next, ...(recs.length ? { recs } : {}) };
      b.commit({ ...files, sealed: !!(enc === 1 && old && !old.enc) });
      told(user, { from });
      reply(200, { ok: true });
    }),
    // The folder goes. Its folders and notes move up into the folder it was in (or to the top). (The app first asks
    // whether to delete them or move them, and does that before it deletes the folder.)
    "POST /api/notebook/folder/delete": change((b, { id, from }, reply, user) => {
      if (own(b.db.folders, id)) {
        const up = b.db.folders[id].parent ?? null, files = { put: {} };
        // (what's locked with its password keeps the record of it: the folder leaves Recently deleted in 30 days)
        fillRecs(b); fillVersions(b, files.put);
        // (R) Recently deleted keeps the folder, and which folders and notes were in it, to put them back
        const kids = Object.entries(b.db.folders).filter(([, f]) => f.parent === id).map(([k]) => k);
        const inside = Object.entries(b.db.notes).filter(([, n]) => n.folder === id).map(([k]) => k);
        b.db.trash.folders[id] = { ...b.db.folders[id], deleted: now(), folders: kids, notes: inside };
        delete b.db.folders[id];
        for (const f of Object.values(b.db.folders)) if (f.parent === id) f.parent = up;
        for (const n of Object.values(b.db.notes)) if (n.folder === id) { n.folder = up; n.rev++; }
        b.commit(files);
        told(user, { from });
      }
      reply(200, { ok: true });
    }),
    // (R) Recently deleted: what was deleted in the last 30 days, newest first. A note's start shows unless it's locked.
    "GET /api/notebook/trash": (req, res, url, send) => {
      const b = book(req.user.id);
      const start = (id) => { try { return fs.readFileSync(path.join(b.dir, "t", id + ".md"), "utf8").slice(0, 400); } catch { return ""; } };
      const cipherOf = (id) => { try { const f = path.join(b.dir, "t", id + ".md"); return fs.statSync(f).size <= 64_000 ? fs.readFileSync(f, "utf8") : null; } catch { return null; } };
      send(res, 200, {
        keep: KEEP_DELETED,
        // (an encrypted note's start can't be read here: a small one comes whole, still encrypted, so a device with the key
        // can show its name and first line, common-sense audit CS-3; set and lock say which key)
        notes: Object.entries(b.db.trash.notes).map(([id, n]) => ({ id, title: n.title, type: n.type, enc: n.enc, folder: n.folder, folderName: n.folderName, ...(n.folderNameEnc ? { folderNameEnc: 1 } : {}), deleted: n.deleted, at: n.at, start: n.enc ? "" : start(id),
          ...(n.enc ? { set: n.set ?? {}, lock: n.lock ?? null, cipher: cipherOf(id) } : {}) })).sort((a, z) => z.deleted - a.deleted),
        folders: Object.entries(b.db.trash.folders).map(([id, f]) => ({ id, name: f.name, ...(f.enc ? { enc: 1 } : {}), parent: f.parent ?? null, deleted: f.deleted, notes: f.notes?.length ?? 0, folders: f.folders?.length ?? 0, noteIds: f.notes ?? [], folderIds: f.folders ?? [] })).sort((a, z) => z.deleted - a.deleted),
      });
    },
    // (R) a deleted note's words, to look at before putting it back (a locked note's stay locked: not sent)
    "GET /api/notebook/trash/note": (req, res, url, send) => {
      const b = book(req.user.id), id = url.searchParams.get("id"), n = own(b.db.trash.notes, id);
      if (!n) return send(res, 404, { error: "not-found" });
      let body; try { body = fs.readFileSync(path.join(b.dir, "t", id + ".md"), "utf8"); } catch { return send(res, 404, { error: "not-found" }); }
      // (a locked one goes still locked, as cipher: the device opens it with its key, if it has it: CS-3)
      if (n.enc) return send(res, 200, { id, title: n.title, type: n.type, enc: n.enc, body: "", cipher: body, folder: n.folder, set: n.set ?? {}, lock: n.lock ?? null });
      send(res, 200, { id, title: n.title, type: n.type, enc: 0, body });
    },
    // Put back: a note (to its folder, if that folder is there) or a folder (with the folders and notes that were in it
    // and are still where its deletion put them)
    "POST /api/notebook/trash/restore": change((b, { id, kind, from }, reply, user) => {
      const move = [];
      if (kind === "folder") {
        const f = own(b.db.trash.folders, id);
        if (!f) return reply(404, { error: "gone" });
        if (Object.keys(b.db.folders).length >= LIMITS.folders) return reply(409, { error: "too-many" });
        // (functionality audit S-12) the folders that were in it and were deleted with it (within a minute) come back
        // inside it; live ones move back in, as before. Notes deleted with it wait in Recently deleted, and go back
        // into it when they're put back.
        const when = f.deleted;
        const back = (fid, parentNow) => {
          const t = b.db.trash.folders[fid];
          const { deleted, folders: kids = [], notes: inside = [], ...rest } = t;
          b.db.folders[fid] = { ...rest, parent: parentNow };
          delete b.db.trash.folders[fid];
          // (where its folders and notes were moved up to when it was deleted)
          const up = fid === id ? parentNow : rest.parent ?? null;
          for (const k of kids) {
            if (own(b.db.folders, k) && (b.db.folders[k].parent ?? null) === up) b.db.folders[k].parent = fid;
            else if (own(b.db.trash.folders, k) && Math.abs(b.db.trash.folders[k].deleted - when) <= 60_000 && Object.keys(b.db.folders).length < LIMITS.folders) back(k, fid);
          }
          for (const k of inside) if (own(b.db.notes, k) && (b.db.notes[k].folder ?? null) === up) { b.db.notes[k].folder = fid; b.db.notes[k].rev++; }
        };
        back(id, f.parent && Object.hasOwn(b.db.folders, f.parent) ? f.parent : null);
      } else {
        const n = own(b.db.trash.notes, id);
        if (!n) return reply(404, { error: "gone" });
        if (Object.keys(b.db.notes).length >= LIMITS.notes) return reply(409, { error: "too-many" });
        if (!fs.existsSync(path.join(b.dir, "t", id + ".md"))) return reply(503, { error: "unreadable" }); // (its text is gone: not put back as an empty note)
        const { deleted, folderName, folderNameEnc, ...rest } = n;
        b.db.notes[id] = { ...rest, folder: rest.folder && Object.hasOwn(b.db.folders, rest.folder) ? rest.folder : null, rev: (rest.rev ?? 0) + 1 };
        delete b.db.trash.notes[id];
        move.push([`t/${id}.md`, `n/${id}.md`]);
      }
      b.commit({ move });
      told(user, { from, id });
      reply(200, { ok: true });
    }),
    // (security audit M-7) A deleted note that was there as it was when encryption was turned on: encrypted where it
    // waits, by the device that has the key (body: its cipher, as a note's). Its readable versions go.
    // rekey: an encrypted one, locked again with the notes' new key (M-6): its text is replaced, nothing else changes
    "POST /api/notebook/trash/seal": change((b, { id, body, pictures, books: names, folderName, rekey, relock, enc, lock, title, from }, reply, user) => {
      const n = own(b.db.trash.notes, id);
      if (!n) return reply(404, { error: "gone" });
      if (typeof body !== "string" || (!body && !(relock === true && enc === 0)) || body.length > LIMITS.text * 2) return reply(400, { error: "bad-request" });
      if ((relock === true ? enc === 1 : true) && noVault(b)) return reply(409, { error: "no-vault" });
      if (relock === true) {
        // under another lock, or none (enc: 0, 1 or 2), as a version (version/seal)
        if (![0, 1, 2].includes(enc) || (enc === 2 && !(b64(lock, LOCK_MAX) && lock))) return reply(400, { error: "bad-request" });
        const { folderNameEnc, ...rest } = n, ids = (l, was) => (Array.isArray(l) ? l.filter(isId).slice(0, 500) : was ?? []);
        b.db.trash.notes[id] = { ...rest, enc, lock: enc === 2 ? lock : null, title: enc ? "" : String(title ?? "").slice(0, 200), pictures: enc ? ids(pictures, n.pictures) : pictureIds(body), books: enc ? ids(names, n.books) : bookIds(body),
          ...(typeof folderName === "string" && !enc ? { folderName: folderName.slice(0, 200) } : b64(folderName, 1000) && folderName ? { folderName, folderNameEnc: 1 } : folderNameEnc ? { folderNameEnc } : {}) };
        const files = { put: { [`t/${id}.md`]: body }, drop: [] };
        if (enc && !n.enc) dropReadable(b, files, id);
        b.commit({ ...files, sealed: !!(enc && !n.enc) });
        told(user, { from });
      } else if (!n.enc) {
        b.db.trash.notes[id] = { ...n, enc: 1, title: "", pictures: Array.isArray(pictures) ? pictures.filter(isId).slice(0, 500) : n.pictures ?? [],
          ...(b64(folderName, 1000) && folderName ? { folderName, folderNameEnc: 1 } : {}) };
        const files = { put: { [`t/${id}.md`]: body }, drop: [] };
        dropReadable(b, files, id);
        b.commit({ ...files, sealed: true });
        told(user, { from });
      } else if (rekey === true && n.enc === 1) {
        if (b64(folderName, 1000) && folderName && n.folderNameEnc) b.db.trash.notes[id] = { ...n, folderName };
        b.commit({ put: { [`t/${id}.md`]: body } });
      }
      reply(200, { ok: true, ...gaps(b, b.db.trash.notes[id]) });
    }),
    // Gone for good now: one note or folder, or everything (all)
    "POST /api/notebook/trash/empty": change((b, { id, kind, all, from }, reply, user) => {
      const notes = all ? Object.keys(b.db.trash.notes) : kind === "note" && own(b.db.trash.notes, id) ? [id] : [];
      for (const k of notes) delete b.db.trash.notes[k];
      if (all) b.db.trash.folders = {}; else if (kind === "folder" && isId(id)) delete b.db.trash.folders[id];
      b.commit({ drop: notes.flatMap((k) => [`t/${k}.md`, ...(own(b.db.notes, k) ? [] : [`v/${k}`])]), freeing: true });
      told(user, { from });
      reply(200, { ok: true });
    }),
    // The account's settings (the defaults for every folder and note).
    "PUT /api/notebook/settings": change((b, { settings, from }, reply, user) => {
      b.db.settings = pickFrom(SETTINGS.account, settings); b.commit();
      told(user, { from });
      reply(200, { ok: true });
    }),
    // How Notes looks and is laid out (src/core/prefs.js), the same in the browser and the apps: the look, the
    // computer's view and sidebar, the list's width, the server's nickname. Only those, small and plain.
    "PUT /api/notebook/prefs": change((b, { prefs, from }, reply, user) => {
      const clean = cleanPrefs(prefs);
      if (!clean) return reply(400, { error: "bad-request" });
      b.db.prefs = clean; b.commit();
      told(user, { from });
      reply(200, { ok: true });
    }),
    // The encryption's keys, wrapped. Set once; changed only by a device that shows it knew the old ones (old: the
    // check it had), so a stray device can't swap in keys of its own.
    "PUT /api/notebook/vault": change((b, { vault, old, from }, reply, user) => {
      const v = vault === null ? null : cleanVault(vault);
      if (vault !== null && !v) return reply(400, { error: "bad-request" });
      if (b.db.vault && old !== b.db.vault.check) return reply(409, { error: "changed", vault: b.db.vault });
      // (an earlier record never comes back: its password may have been changed because someone else knew it)
      if (v && b.db.vault && v.salt === b.db.vault.salt && v.gen < b.db.vault.gen) return reply(409, { error: "changed", vault: b.db.vault });
      // (turned off: the record is always kept aside. What is still locked with it, here or on a device that is away, opens
      // with the password it had, and the devices see by it that it was turned off by someone who has the password: off)
      const aside = (b.db.retired ?? []).filter((x) => x.salt !== (v ?? b.db.vault)?.salt);
      b.db.retired = (!v && b.db.vault ? [b.db.vault, ...aside] : aside).slice(0, 20);
      b.db.vault = v; b.commit();
      told(user, { from });
      reply(200, { ok: true });
    }),
    // The device names the picture (a random id), so a note written without a connection already points to it.
    "POST /api/notebook/picture": async (req, res, url, send) => {
      const id = url.searchParams.get("id") ?? "";
      if (!sameOrigin(req)) return send(res, 403, { error: "not-from-app" });
      if (!isId(id)) return send(res, 400, { error: "bad-request" });
      const parts = []; let n = 0;
      for await (const d of req) { n += d.length; if (n > LIMITS.picture) return send(res, 413, { error: "too-big" }); parts.push(d); }
      // enc=1: the picture of a locked note, locked on the device: kept as it came, served as plain bytes
      const enc = url.searchParams.get("enc") === "1";
      const buf = Buffer.concat(parts), type = enc ? "application/octet-stream" : pictureType(buf), b = book(req.user.id);
      if (!type) return send(res, 415, { error: "not-a-picture" });
      // (as: the lock it comes under. Sent twice, or under a lock nothing that shows it has: it isn't needed)
      const form = comesAs(url, enc), again = ["rekey", "relock"].some((k) => url.searchParams.get(k) === "1");
      if (!form) return send(res, 400, { error: "bad-request" });
      if (form.key && keyParts(form.key)[0] !== b.db.vault?.salt) return send(res, 409, { error: "no-vault" });
      if (!wanted(b, "picture", id, form, again)) return send(res, 200, { ok: true });
      const next = { ...form, type, stored: n };
      if (roomWith(b, "picture", id, next) > LIMITS.pictures) return send(res, 413, { error: "pictures-full" });
      safely(req.user.id, (mine) => { const { file, drop } = addForm(mine, "picture", id, next, n); mine.commit({ put: { ["p/" + file]: buf }, drop }); });
      send(res, 200, { ok: true });
    },
    // A device opened a file whose lock wasn't known: it's this one (as)
    "POST /api/notebook/file/form": change((b, { kind, id, v, as, key }, reply) => {
      const f = Object.hasOwn(KINDS, kind) && isId(id) ? own(b.db[KINDS[kind]], id) : null, x = f?.forms.find((y) => y.v === v && y.as[0] === "?"), form = comesAs(new URL(`http://x/?as=${encodeURIComponent(as)}&key=${encodeURIComponent(key ?? "")}`), as !== "0");
      if (!x || !form || as === "0" || !wanted(b, kind, id, form, false)) return reply(200, { ok: true });
      const was = formOf(f, as);
      f.forms = f.forms.filter((y) => y !== was).map((y) => (y === x ? { ...y, ...form } : y));
      b.commit({ drop: was ? [`${KINDS[kind][0]}/${was.file}`] : [] });
      reply(200, { ok: true });
    }),
    "GET /api/notebook/picture": (req, res, url, send) => {
      const b = book(req.user.id), got = formFor(b, "picture", url);
      if (!got) return send(res, 404, { error: "not-found" });
      const file = path.join(b.dir, "p", got.x.file);
      res.writeHead(200, { "content-type": got.x.type, ...formHeads(got, []), "cache-control": "private, no-cache", "x-content-type-options": "nosniff", // (not kept as it is: it may be sent again under another lock)
        "content-security-policy": "default-src 'none'; sandbox", "access-control-allow-origin": "*" });
      fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
    },
    // (R) A book's file, sent once (a book never changes), straight to the disk as it comes (up to 500 MB). The device names
    // it (a random id). size: its size before locking; enc=1: locked on the device in pieces (core/rangeFile.js).
    "POST /api/notebook/book": async (req, res, url, send) => {
      const id = url.searchParams.get("id") ?? "", enc = url.searchParams.get("enc") === "1", size = Number(url.searchParams.get("size"));
      if (!sameOrigin(req)) return send(res, 403, { error: "not-from-app" });
      if (!isId(id) || !Number.isInteger(size) || size <= 0) return send(res, 400, { error: "bad-request" });
      if (size > LIMITS.book) return send(res, 413, { error: "too-big" });
      const b = book(req.user.id);
      // (as: the lock it comes under, as a picture's)
      const form = comesAs(url, enc), again = ["rekey", "relock"].some((k) => url.searchParams.get(k) === "1");
      if (!form) return send(res, 400, { error: "bad-request" });
      if (form.key && keyParts(form.key)[0] !== b.db.vault?.salt) return send(res, 409, { error: "no-vault" });
      const taken = (mine) => { const had = own(mine.db.books, id); return (!had || had.size === size) && wanted(mine, "book", id, form, again); };
      if (!taken(b)) { for await (const _ of req) { /* already here */ } return send(res, 200, { ok: true }); }
      const want = enc ? sealedSize(size) : size;
      if (roomWith(b, "book", id, { ...form, stored: want }) > LIMITS.books) return send(res, 413, { error: "books-full" });
      // (a name of its own: the same book may be on its way twice)
      const tmp = path.join(b.dir, "b", `${id}.${crypto.randomUUID()}.tmp`);
      let n = 0, head = Buffer.alloc(0), bad = null, out = null;
      try {
        fs.mkdirSync(path.dirname(tmp), { recursive: true, mode: 0o700 });
        out = fs.createWriteStream(tmp, { mode: 0o600, flush: true });
        out.on("error", () => {}); // (a full disk: once() and end() below hear of it too, and the answer says so)
        for await (const d of req) {
          n += d.length;
          if (n > want) { bad = 413; break; }
          if (head.length < 4096) { head = Buffer.concat([head, d]).subarray(0, 4096); if (!enc && head.length >= Math.min(4096, want) && !isBook(head)) { bad = 415; break; } }
          if (!out.write(d)) { if (out.errored) throw out.errored; await once(out, "drain"); }
        }
        if (!bad) await new Promise((ok, no) => out.end((e) => (e ? no(e) : ok(undefined))));
        if (!bad && n !== want) bad = 400;
        if (!bad && !enc && !isBook(head)) bad = 415;
        // (asked again: what shows it may have changed while it was on its way)
        if (!bad) safely(req.user.id, (mine) => { if (!taken(mine)) return fs.rmSync(tmp, { force: true }); const { file, drop } = addForm(mine, "book", id, { ...form, stored: n }, size); mine.commit({ take: [[tmp, "b/" + file]], drop }); });
      } catch (e) { bad = 503; if (!req.destroyed || out?.errored) console.error(`Notes: a book couldn't be kept: ${e.message}`); }
      if (bad) { out?.destroy(); fs.rmSync(tmp, { force: true }); req.resume(); return send(res, bad, { error: bad === 413 ? "too-big" : bad === 415 ? "not-a-book" : bad === 503 ? "failed" : "bad-request" }); }
      send(res, 200, { ok: true });
    },
    // A book's file, the whole of it or the part asked for (Range: bytes=a-b), so a big book opens without all of it
    "GET /api/notebook/book": (req, res, url, send) => {
      const b = book(req.user.id), got = formFor(b, "book", url);
      if (!got) return send(res, 404, { error: "not-found" });
      // (not kept as it is: asked for the same way it may come under another lock later)
      sendRange(req, res, path.join(b.dir, "b", got.x.file), { "cache-control": "private, no-cache", "x-book-size": String(got.size),
        "x-book-enc": got.x.as === "0" ? "0" : "1", ...formHeads(got, ["x-book-size", "x-book-enc", "content-range"]) });
    },
  };
  Object.defineProperty(routes, "removeUser", { value: (id) => { books.delete(path.basename(dirOf(id))); fs.rmSync(dirOf(id), { recursive: true, force: true }); } });
  Object.defineProperty(routes, "tidy", { value: tidyAll });
  return routes;
}

// A file, the whole of it or one range (Range: bytes=a-b, bytes=a-, bytes=-n): 206 with Content-Range, 416 outside it
export function sendRange(req, res, file, headers = {}) {
  let size;
  try { size = fs.statSync(file).size; } catch { res.writeHead(404, { "content-type": "application/json" }); return res.end('{"error":"not-found"}'); }
  const base = { "content-type": "application/octet-stream", "accept-ranges": "bytes", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", ...headers };
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? "").trim());
  if (!m || (!m[1] && !m[2])) {
    res.writeHead(200, { ...base, "content-length": size });
    return fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
  }
  let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2])), end = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
  if (start >= size || start > end) { res.writeHead(416, { ...base, "content-range": `bytes */${size}` }); return res.end(); }
  res.writeHead(206, { ...base, "content-length": end - start + 1, "content-range": `bytes ${start}-${end}/${size}` });
  fs.createReadStream(file, { start, end }).on("error", () => res.destroy()).pipe(res);
}
