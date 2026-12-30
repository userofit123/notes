// The notes, folders and the pictures in them, under DATA_DIR/notebook/<person>/.
//   index.json   folders (and the folder each subfolder is in), the account's settings, and what is known of each note
//                (name, folder, version…), without its text
//   n/<id>.md    a note's text, as Markdown
//   p/<id>       a picture, as it was sent
// Each note has a version (rev). A change says which version it started from (base); if another device saved in between,
// the answer is 409 with the note as it is here, and the device settles the two (src/lib/notebook.js settle).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { bodyJson } from "./net.js";
import { canNest } from "./folders.js";

// What this server can do that older ones can't (a device only does these when its server says so):
// folder-names: a folder's name kept encrypted (enc: 1); trash-seal: a deleted note encrypted where it waits.
// key-chain: the vault keeps the notes' earlier keys (old), locked with the current one, so a device may give the notes
// a new key when the password changes (security audit M-6). A server without it would drop them.
// book-seal: a book's file locked on the device may take the place of the same file sent before its note was encrypted, or
// of one locked with the notes' earlier key (rekey=1).
export const CAPS = ["folder-names", "trash-seal", "key-chain", "version-seal", "book-seal"];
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
  return ok ? { salt: v.salt, iter: v.iter, key: v.key, recovery: v.recovery, check: v.check, at: Number(v.at) || 0, gen: Number.isInteger(v.gen) && v.gen >= 0 ? v.gen : 0, ...(old.length ? { old } : {}) } : null;
}
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DAY = 86_400_000;
export const KEEP_DELETED = 30 * DAY;
// (R, Round B) Version history: a note's earlier versions, kept on the server under v/<id>/ (list.json and <at>.md).
// One version per sitting: when a save comes and the note was last saved more than SESSION ago, the note as it was is
// kept first. Up to KEEP_VERSIONS, none older than VERSION_AGE. A locked note's versions stay locked (kept as given).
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
  const books = new Map();
  function book(user) {
    if (books.has(user)) return books.get(user);
    const dir = dirOf(user), file = path.join(dir, "index.json");
    let db = { folders: {}, notes: {}, pictures: {}, books: {}, settings: {}, prefs: {}, vault: null, locks: {}, trash: { notes: {}, folders: {} } };
    // A list that can't be read is an error, not an empty one: saving over it would lose every note. The one before
    // the last save is kept beside it (index.json.bak): a list cut short by a power cut is read from that instead
    // (best-practice audit BP-5).
    if (fs.existsSync(file)) {
      let got;
      try { got = JSON.parse(fs.readFileSync(file, "utf8")); }
      catch (e) {
        try { got = JSON.parse(fs.readFileSync(file + ".bak", "utf8")); } catch { throw e; }
        console.warn(`Notes: ${file} couldn't be read; the copy kept before the last save (index.json.bak) is used, and the unreadable one kept as index.json.bad.`);
        try { fs.copyFileSync(file, file + ".bad"); } catch {}
      }
      db = { ...db, ...got };
    }
    // only the server's own user may look in here (other users of the computer could list the notes' ids: L-13)
    for (const d of [root, dir, ...["n", "t", "p", "v", "b"].map((x) => path.join(dir, x))]) { try { if (fs.statSync(d).mode & 0o077) fs.chmodSync(d, 0o700); } catch {} }
    db.books ??= {}; db.trash ??= { notes: {}, folders: {} }; db.trash.notes ??= {}; db.trash.folders ??= {};
    const b = {
      dir, db,
      text: (id) => { try { return fs.readFileSync(path.join(dir, "n", id + ".md"), "utf8"); } catch { return ""; } },
      versions: (id) => { try { const l = JSON.parse(fs.readFileSync(path.join(dir, "v", id, "list.json"), "utf8")); return Array.isArray(l) ? l : []; } catch { return []; } },
      full: (id) => (db.notes[id] ? { id, ...db.notes[id], body: b.text(id) } : null),
      // written beside, then swapped in, so a crash never leaves half a file
      // (synced to the disk before it's swapped in, and the folder after: a power cut never leaves an empty file in its
      // place; BP-5)
      write(f, data, { keepOld = false } = {}) {
        const to = path.join(dir, f);
        fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
        const fd = fs.openSync(to + ".tmp", "w", 0o600);
        try { fs.writeSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        if (keepOld) { try { fs.rmSync(to + ".bak", { force: true }); fs.linkSync(to, to + ".bak"); } catch { /* the first save */ } }
        fs.renameSync(to + ".tmp", to);
        try { const d = fs.openSync(path.dirname(to), "r"); try { fs.fsyncSync(d); } finally { fs.closeSync(d); } } catch { /* not on every system */ }
      },
      save: () => b.write("index.json", JSON.stringify(db), { keepOld: true }),
      // after something was encrypted: the copy kept from before (index.json.bak) would still have it readable, so it's
      // replaced too
      saveSealed: () => { b.save(); b.save(); },
    };
    books.set(user, b);
    return b;
  }

  // Pictures in no note any more are removed a day later, so undoing (here or on a device that was offline) still finds them.
  function tidy(b) {
    let changed = false;
    // (R) Recently deleted: a note or folder waits 30 days, then goes for good
    for (const [id, n] of Object.entries(b.db.trash.notes)) if (now() - n.deleted > KEEP_DELETED) { delete b.db.trash.notes[id]; fs.rmSync(path.join(b.dir, "t", id + ".md"), { force: true }); changed = true; }
    for (const [id, f] of Object.entries(b.db.trash.folders)) if (now() - f.deleted > KEEP_DELETED) { delete b.db.trash.folders[id]; changed = true; }
    // a deleted note's pictures stay while it can still come back
    const used = new Set([...Object.values(b.db.notes), ...Object.values(b.db.trash.notes)].flatMap((n) => n.pictures ?? []).concat(tidyVersions(b)));
    for (const [id, p] of Object.entries(b.db.pictures)) {
      if (used.has(id)) { if (p.free) { delete p.free; changed = true; } continue; }
      if (!p.free) { p.free = now(); changed = true; }
      else if (now() - p.free > DAY) { fs.rmSync(path.join(b.dir, "p", id), { force: true }); delete b.db.pictures[id]; changed = true; }
    }
    // (R) a book file in no note (nor in Recently deleted) goes a day later too
    const books = new Set([...Object.values(b.db.notes), ...Object.values(b.db.trash.notes)].flatMap((n) => n.books ?? []));
    for (const [id, f] of Object.entries(b.db.books)) {
      if (books.has(id)) { if (f.free) { delete f.free; changed = true; } continue; }
      if (!f.free) { f.free = now(); changed = true; }
      else if (now() - f.free > DAY) { fs.rmSync(path.join(b.dir, "b", id), { force: true }); delete b.db.books[id]; changed = true; }
    }
    return changed;
  }
  // The note as it was, kept as a version before this save, when the last save was a sitting ago and the words or name change
  function keepVersion(b, id, old, next, body, now_ = false) {
    // locked from now on (encryption turned on, or a lock of its own): no readable copy of it may stay behind
    if (next.enc && !old.enc) {
      const list = b.versions(id), keep = list.filter((v) => v.enc);
      for (const v of list.filter((x) => !x.enc)) fs.rmSync(path.join(b.dir, "v", id, `${v.at}.md`), { force: true });
      if (keep.length !== list.length) b.write(`v/${id}/list.json`, JSON.stringify(keep));
      return;
    }
    if (!now_ && now() - (old.at ?? 0) < SESSION) return;
    const was = b.text(id);
    if (was === body && (old.title ?? "") === (next.title ?? "")) return;
    if (!was.trim() && !old.title) return;
    const list = b.versions(id), at = old.at ?? now();
    if (list.some((v) => v.at === at)) return;
    b.write(`v/${id}/${at}.md`, was);
    list.unshift({ at, by: old.by?.edited ?? null, title: old.title ?? "", type: old.type, enc: old.enc ?? 0, lock: old.lock ?? null, size: was.length, pictures: old.pictures ?? [] });
    for (const v of list.splice(KEEP_VERSIONS)) fs.rmSync(path.join(b.dir, "v", id, `${v.at}.md`), { force: true });
    b.write(`v/${id}/list.json`, JSON.stringify(list));
  }
  // Old versions go after VERSION_AGE, and all of a note's once the note has gone for good
  function tidyVersions(b) {
    let ids = [];
    try { ids = fs.readdirSync(path.join(b.dir, "v")); } catch { return []; }
    const pics = [];
    for (const id of ids) {
      if (!ID.test(id)) continue;
      if (!Object.hasOwn(b.db.notes, id) && !Object.hasOwn(b.db.trash.notes, id)) { fs.rmSync(path.join(b.dir, "v", id), { recursive: true, force: true }); continue; }
      const list = b.versions(id), keep = list.filter((v) => now() - v.at <= VERSION_AGE);
      if (keep.length !== list.length) {
        for (const v of list.filter((x) => !keep.includes(x))) fs.rmSync(path.join(b.dir, "v", id, `${v.at}.md`), { force: true });
        b.write(`v/${id}/list.json`, JSON.stringify(keep));
      }
      for (const v of keep) pics.push(...(v.pictures ?? []));
    }
    return pics;
  }
  function tidyAll() {
    let users = [];
    try { users = fs.readdirSync(root); } catch { return; } // no notes yet
    for (const u of users) { try { const b = book(u); if (tidy(b)) b.save(); } catch { /* unreadable: left alone */ } }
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
  const time = (v) => (Number.isFinite(v) && v > 0 ? Math.min(v, now() + 60_000) : now());
  // Changes only from Notes' own page (index.js ownPage).
  const change = (fn) => async (req, res, url, send) => {
    if (!ownPage(req)) return send(res, 403, { error: "not-from-app" });
    const b = await bodyJson(req, LIMITS.text * 4 + 100_000);
    return fn(book(req.user.id), b, (code, data) => send(res, code, data), req.user.id);
  };

  const routes = {
    "GET /api/notebook": (req, res, url, send) => {
      const { db } = book(req.user.id);
      send(res, 200, { folders: Object.entries(db.folders).map(([id, f]) => ({ id, name: f.name, parent: f.parent ?? null, set: f.set ?? {}, lock: f.lock ?? null, link: f.link ?? null, order: Number.isFinite(f.order) ? f.order : null, ...(f.enc ? { enc: 1 } : {}) })),
        notes: Object.entries(db.notes).map(([id, n]) => ({ id, rev: n.rev })), settings: db.settings ?? {}, prefs: db.prefs ?? {}, vault: db.vault ?? null, caps: CAPS });
    },
    // Several notes with their text: as many of those asked for as fit in one answer (the device asks again for the rest).
    "POST /api/notebook/read": change((b, { ids }, reply) => {
      const notes = [];
      let size = 0;
      for (const id of Array.isArray(ids) ? ids.slice(0, 200) : []) {
        if (!ID.test(id) || !Object.hasOwn(b.db.notes, id)) continue;
        const n = b.full(id);
        if (notes.length && size + n.body.length > 4_000_000) break;
        size += n.body.length; notes.push(n);
      }
      reply(200, { notes });
    }),
    "PUT /api/notebook/note": change((b, { note: n, base, from, keep, sealsVersions, sameWords }, reply, user) => {
      if (!n || !ID.test(n.id) || typeof n.body !== "string") return reply(400, { error: "bad-request" });
      if (n.body.length > LIMITS.text) return reply(413, { error: "too-big" });
      const old = Object.hasOwn(b.db.notes, n.id) ? b.db.notes[n.id] : null;
      if (!old && Object.keys(b.db.notes).length >= LIMITS.notes) return reply(409, { error: "too-many" });
      // enc: the title and text are locked on the device (src/core/vault.js): the server keeps what it's given and can't read it
      const enc = n.enc === 1 || n.enc === 2 ? n.enc : 0;
      /** @type {any} */
      const next = { title: enc ? "" : String(n.title ?? "").replace(/\s+/g, " ").trim().slice(0, 200), type: ["plain", "rich", "book"].includes(n.type) ? n.type : "rich", folder: folderIn(b, n.folder),
        pinned: !!n.pinned, at: time(n.at), created: old?.created ?? time(n.created), set: pickFrom(SETTINGS.note, n.set), enc,
        lock: enc === 2 && b64(n.lock, 400) ? n.lock : null, link: cleanLink(n.link), by: cleanBy(n.by, old?.by),
        // (CS-2) a copy made when the same note was changed on two devices: which note it's the copy of
        ...(ID.test(n.copyOf ?? "") ? { copyOf: n.copyOf } : old?.copyOf ? { copyOf: old.copyOf } : {}) };
      const missing = () => (enc ? (Array.isArray(n.pictures) ? n.pictures.filter((p) => ID.test(p)) : []) : pictureIds(n.body)).filter((p) => !Object.hasOwn(b.db.pictures, p));
      // (R) the book files it names (a locked note's are named beside it), and those not here yet
      const books = enc ? (Array.isArray(n.books) ? n.books.filter((p) => ID.test(p)).slice(0, 4) : []) : bookIds(n.body);
      const missingBooks = () => books.filter((p) => !Object.hasOwn(b.db.books, p));
      if ((old?.rev ?? 0) !== (Number(base) || 0)) {
        // the very same change again (its answer got lost on the way): nothing to settle
        if (old && ["title", "type", "folder", "pinned", "enc"].every((k) => (old[k] ?? 0) === (next[k] ?? 0)) && JSON.stringify(old.set ?? {}) === JSON.stringify(next.set) && b.text(n.id) === n.body) return reply(200, { rev: old.rev, missing: missing(), missingBooks: missingBooks() });
        return reply(409, { error: "changed", note: b.full(n.id) });
      }
      // (encrypted from now on: an app that can encrypt the note's readable versions first is asked to, so its history is
      // kept; with an older one they go, as before, so no readable copy stays: review of hard1)
      if (old && enc && !old.enc && sealsVersions === true && b.versions(n.id).some((v) => !v.enc)) return reply(409, { error: "versions-readable" });
      // (a locked note's pictures are named beside it: its text can't be read here)
      next.pictures = enc ? (Array.isArray(n.pictures) ? n.pictures.filter((p) => ID.test(p)).slice(0, 500) : []) : pictureIds(n.body);
      next.books = books;
      next.rev = (old?.rev ?? 0) + 1;
      // (sameWords: an encrypted note sent again with its words as they were, only locked again (a new key, M-6) or moved:
      // its encrypted text always looks new, but it's no new version; review of hard1)
      if (old && !(sameWords === true && keep !== true && enc && old.enc === enc)) keepVersion(b, n.id, old, next, n.body, keep === true);
      b.write(`n/${n.id}.md`, n.body);
      b.db.notes[n.id] = next;
      if (b.db.trash.notes[n.id]) { delete b.db.trash.notes[n.id]; fs.rmSync(path.join(b.dir, "t", n.id + ".md"), { force: true }); }
      tidy(b); if (enc && !old?.enc && old) b.saveSealed(); else b.save();
      told(user, { from, id: n.id });
      // folder: where it is now (a folder deleted meanwhile on another device puts it in none: the device learns so, S-16)
      reply(200, { rev: next.rev, missing: missing(), missingBooks: missingBooks(), folder: next.folder });
    }),
    // (R, Round B) a note's earlier versions, newest first (without their words), and one version with its words
    "GET /api/notebook/versions": (req, res, url, send) => {
      const b = book(req.user.id), id = url.searchParams.get("id");
      if (!ID.test(id ?? "") || !(Object.hasOwn(b.db.notes, id) || Object.hasOwn(b.db.trash.notes, id))) return send(res, 404, { error: "not-found" });
      send(res, 200, { versions: b.versions(id).map(({ pictures, ...v }) => v) });
    },
    "GET /api/notebook/version": (req, res, url, send) => {
      const b = book(req.user.id), id = url.searchParams.get("id"), at = Number(url.searchParams.get("at"));
      const v = ID.test(id ?? "") ? b.versions(id).find((x) => x.at === at) : null;
      if (!v) return send(res, 404, { error: "not-found" });
      let body = "";
      try { body = fs.readFileSync(path.join(b.dir, "v", id, `${at}.md`), "utf8"); } catch { return send(res, 404, { error: "not-found" }); }
      const { pictures, ...meta } = v;
      send(res, 200, { ...meta, body });
    },
    // A version encrypted where it's kept, by the device that has the key (body: its cipher, as a note's): a readable one,
    // before its note goes encrypted (turning encryption on keeps the history: review of hard1), or one locked with the
    // notes' earlier key, locked again with the new one (M-6). One with a password of its own is left as it is.
    "POST /api/notebook/version/seal": change((b, { id, at, body }, reply) => {
      if (!ID.test(id ?? "") || !(Object.hasOwn(b.db.notes, id) || Object.hasOwn(b.db.trash.notes, id))) return reply(404, { error: "gone" });
      if (typeof body !== "string" || !body || body.length > LIMITS.text * 2) return reply(400, { error: "bad-request" });
      const list = b.versions(id), v = Number.isFinite(at) ? list.find((x) => x.at === at) : null;
      if (!v) return reply(404, { error: "gone" });
      if (v.enc === 2) return reply(409, { error: "own-lock" });
      b.write(`v/${id}/${v.at}.md`, body);
      Object.assign(v, { enc: 1, title: "", size: body.length });
      b.write(`v/${id}/list.json`, JSON.stringify(list));
      reply(200, { ok: true });
    }),
    "POST /api/notebook/delete": change((b, { id, base, from }, reply, user) => {
      const old = typeof id === "string" && Object.hasOwn(b.db.notes, id) ? b.db.notes[id] : null;
      if (!old) return reply(200, { ok: true });
      // written in on another device since: it stays
      if (old.rev !== base) return reply(409, { error: "changed", note: b.full(id) });
      // (R) into Recently deleted for 30 days, with the name of the folder it was in (to put it back there)
      b.db.trash.notes[id] = { ...old, deleted: now(), folderName: old.folder ? b.db.folders[old.folder]?.name ?? null : null, ...(old.folder && b.db.folders[old.folder]?.enc ? { folderNameEnc: 1 } : {}) };
      delete b.db.notes[id];
      try { fs.mkdirSync(path.join(b.dir, "t"), { recursive: true, mode: 0o700 }); fs.renameSync(path.join(b.dir, "n", id + ".md"), path.join(b.dir, "t", id + ".md")); } catch { /* no text */ }
      tidy(b); b.save();
      told(user, { from, id });
      reply(200, { ok: true });
    }),
    // A folder: its name, the folder it's in (a subfolder) and its own settings (src/lib/settings.js). lock: a folder
    // with a password of its own keeps that password's check here, locked (src/core/vault.js), never the password.
    "PUT /api/notebook/folder": change((b, { id, name, enc, parent, set, lock, link, order, from }, reply, user) => {
      const old = Object.hasOwn(b.db.folders, id) ? b.db.folders[id] : null;
      // enc: the name is encrypted on the device (an encrypted or locked folder, security audit M-7): kept as given.
      // A device from before 0.1.25 sends an encrypted name back as it got it, without saying so: it stays encrypted.
      if (!enc && old?.enc && typeof name === "string" && name.slice(0, 80) === old.name.slice(0, 80)) { name = old.name; enc = 1; }
      name = enc === 1 ? (b64(name, 1000) && name ? name : "") : String(name ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
      if (!ID.test(id) || !name) return reply(400, { error: "bad-request" });
      // deleted meanwhile on another device (it's in Recently deleted): it stays deleted, and the device is told,
      // instead of the folder coming back empty while it also waits there (functionality audit S-15)
      if (!old && Object.hasOwn(b.db.trash.folders, id)) return reply(410, { error: "deleted" });
      if (!old && Object.keys(b.db.folders).length >= LIMITS.folders) return reply(409, { error: "too-many" });
      b.db.folders[id] = { name, ...(enc === 1 ? { enc: 1 } : {}), parent: parentFor(b, id, parent), set: pickFrom(SETTINGS.folder, set), lock: b64(lock, 400) ? lock : null, link: cleanLink(link), order: Number.isFinite(order) ? Math.max(-1e9, Math.min(1e9, order)) : null };
      if (enc === 1 && old && !old.enc) b.saveSealed(); else b.save();
      told(user, { from });
      reply(200, { ok: true });
    }),
    // The folder goes. Its folders and notes move up into the folder it was in (or to the top). (The app first asks
    // whether to delete them or move them, and does that before it deletes the folder.)
    "POST /api/notebook/folder/delete": change((b, { id, from }, reply, user) => {
      if (typeof id === "string" && Object.hasOwn(b.db.folders, id)) {
        const up = b.db.folders[id].parent ?? null;
        // (R) Recently deleted keeps the folder, and which folders and notes were in it, to put them back
        const kids = Object.entries(b.db.folders).filter(([, f]) => f.parent === id).map(([k]) => k);
        const inside = Object.entries(b.db.notes).filter(([, n]) => n.folder === id).map(([k]) => k);
        b.db.trash.folders[id] = { ...b.db.folders[id], deleted: now(), folders: kids, notes: inside };
        delete b.db.folders[id];
        for (const f of Object.values(b.db.folders)) if (f.parent === id) f.parent = up;
        for (const n of Object.values(b.db.notes)) if (n.folder === id) { n.folder = up; n.rev++; }
        b.save();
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
      const b = book(req.user.id), id = url.searchParams.get("id"), n = ID.test(id ?? "") ? b.db.trash.notes[id] : null;
      if (!n) return send(res, 404, { error: "not-found" });
      let body = ""; try { body = fs.readFileSync(path.join(b.dir, "t", id + ".md"), "utf8"); } catch { /* gone */ }
      // (a locked one goes still locked, as cipher: the device opens it with its key, if it has it: CS-3)
      if (n.enc) return send(res, 200, { id, title: n.title, type: n.type, enc: n.enc, body: "", cipher: body, folder: n.folder, set: n.set ?? {}, lock: n.lock ?? null });
      send(res, 200, { id, title: n.title, type: n.type, enc: 0, body });
    },
    // Put back: a note (to its folder, if that folder is there) or a folder (with the folders and notes that were in it
    // and are still where its deletion put them)
    "POST /api/notebook/trash/restore": change((b, { id, kind, from }, reply, user) => {
      if (kind === "folder") {
        const f = b.db.trash.folders[id];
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
            if (b.db.folders[k] && (b.db.folders[k].parent ?? null) === up) b.db.folders[k].parent = fid;
            else if (b.db.trash.folders[k] && Math.abs(b.db.trash.folders[k].deleted - when) <= 60_000 && Object.keys(b.db.folders).length < LIMITS.folders) back(k, fid);
          }
          for (const k of inside) if (b.db.notes[k] && (b.db.notes[k].folder ?? null) === up) { b.db.notes[k].folder = fid; b.db.notes[k].rev++; }
        };
        back(id, f.parent && Object.hasOwn(b.db.folders, f.parent) ? f.parent : null);
      } else {
        const n = b.db.trash.notes[id];
        if (!n) return reply(404, { error: "gone" });
        if (Object.keys(b.db.notes).length >= LIMITS.notes) return reply(409, { error: "too-many" });
        const { deleted, folderName, folderNameEnc, ...rest } = n;
        b.db.notes[id] = { ...rest, folder: rest.folder && Object.hasOwn(b.db.folders, rest.folder) ? rest.folder : null, rev: (rest.rev ?? 0) + 1 };
        try { fs.mkdirSync(path.join(b.dir, "n"), { recursive: true, mode: 0o700 }); fs.renameSync(path.join(b.dir, "t", id + ".md"), path.join(b.dir, "n", id + ".md")); } catch { /* no text */ }
        delete b.db.trash.notes[id];
      }
      tidy(b); b.save();
      told(user, { from, id });
      reply(200, { ok: true });
    }),
    // (security audit M-7) A deleted note that was there as it was when encryption was turned on: encrypted where it
    // waits, by the device that has the key (body: its cipher, as a note's). Its readable versions go.
    // rekey: an encrypted one, locked again with the notes' new key (M-6): its text is replaced, nothing else changes
    "POST /api/notebook/trash/seal": change((b, { id, body, pictures, folderName, rekey, from }, reply, user) => {
      const n = ID.test(id ?? "") ? b.db.trash.notes[id] : null;
      if (!n) return reply(404, { error: "gone" });
      if (typeof body !== "string" || !body || body.length > LIMITS.text * 2) return reply(400, { error: "bad-request" });
      if (!n.enc) {
        b.write(`t/${id}.md`, body);
        b.db.trash.notes[id] = { ...n, enc: 1, title: "", pictures: Array.isArray(pictures) ? pictures.filter((p) => ID.test(p)).slice(0, 500) : n.pictures ?? [],
          ...(b64(folderName, 1000) && folderName ? { folderName, folderNameEnc: 1 } : {}) };
        const list = b.versions(id), keep = list.filter((v) => v.enc);
        for (const v of list.filter((x) => !x.enc)) fs.rmSync(path.join(b.dir, "v", id, `${v.at}.md`), { force: true });
        if (keep.length !== list.length) b.write(`v/${id}/list.json`, JSON.stringify(keep));
        b.saveSealed();
        told(user, { from });
      } else if (rekey === true && n.enc === 1) {
        b.write(`t/${id}.md`, body);
        if (b64(folderName, 1000) && folderName && n.folderNameEnc) b.db.trash.notes[id] = { ...n, folderName };
        b.save();
      }
      reply(200, { ok: true });
    }),
    // Gone for good now: one note or folder, or everything (all)
    "POST /api/notebook/trash/empty": change((b, { id, kind, all, from }, reply, user) => {
      const notes = all ? Object.keys(b.db.trash.notes) : kind === "note" && b.db.trash.notes[id] ? [id] : [];
      for (const k of notes) { delete b.db.trash.notes[k]; fs.rmSync(path.join(b.dir, "t", k + ".md"), { force: true }); }
      if (all) b.db.trash.folders = {}; else if (kind === "folder") delete b.db.trash.folders[id];
      tidy(b); b.save();
      told(user, { from });
      reply(200, { ok: true });
    }),
    // The account's settings (the defaults for every folder and note).
    "PUT /api/notebook/settings": change((b, { settings, from }, reply, user) => {
      b.db.settings = pickFrom(SETTINGS.account, settings); b.save();
      told(user, { from });
      reply(200, { ok: true });
    }),
    // How Notes looks and is laid out (src/core/prefs.js), the same in the browser and the apps: the look, the
    // computer's view and sidebar, the list's width, the server's nickname. Only those, small and plain.
    "PUT /api/notebook/prefs": change((b, { prefs, from }, reply, user) => {
      const clean = cleanPrefs(prefs);
      if (!clean) return reply(400, { error: "bad-request" });
      b.db.prefs = clean; b.save();
      told(user, { from });
      reply(200, { ok: true });
    }),
    // The encryption's keys, wrapped. Set once; changed only by a device that shows it knew the old ones (old: the
    // check it had), so a stray device can't swap in keys of its own.
    "PUT /api/notebook/vault": change((b, { vault, old, from }, reply, user) => {
      const v = vault === null ? null : cleanVault(vault);
      if (vault !== null && !v) return reply(400, { error: "bad-request" });
      if (b.db.vault && old !== b.db.vault.check) return reply(409, { error: "changed", vault: b.db.vault });
      b.db.vault = v; b.save();
      told(user, { from });
      reply(200, { ok: true });
    }),
    // The device names the picture (a random id), so a note written without a connection already points to it.
    "POST /api/notebook/picture": async (req, res, url, send) => {
      const id = url.searchParams.get("id") ?? "";
      if (!sameOrigin(req)) return send(res, 403, { error: "not-from-app" });
      if (!ID.test(id)) return send(res, 400, { error: "bad-request" });
      const parts = []; let n = 0;
      for await (const d of req) { n += d.length; if (n > LIMITS.picture) return send(res, 413, { error: "too-big" }); parts.push(d); }
      // enc=1: the picture of a locked note, locked on the device: kept as it came, served as plain bytes
      const enc = url.searchParams.get("enc") === "1";
      const buf = Buffer.concat(parts), type = enc ? "application/octet-stream" : pictureType(buf), b = book(req.user.id);
      if (!type) return send(res, 415, { error: "not-a-picture" });
      // sent twice: a picture never changes, except that a locked copy may take the place of one sent before it was locked,
      // or of one locked with the notes' earlier key (rekey=1, M-6)
      const rekey = enc && url.searchParams.get("rekey") === "1";
      if (Object.hasOwn(b.db.pictures, id) && !(enc && (rekey || b.db.pictures[id].type !== "application/octet-stream"))) return send(res, 200, { ok: true });
      if (Object.values(b.db.pictures).reduce((s, p) => s + p.size, 0) + n > LIMITS.pictures) return send(res, 413, { error: "pictures-full" });
      b.write("p/" + id, buf);
      b.db.pictures[id] = { type, size: n };
      tidy(b); b.save();
      send(res, 200, { ok: true });
    },
    "GET /api/notebook/picture": (req, res, url, send) => {
      const id = url.searchParams.get("id") ?? "", b = book(req.user.id);
      const file = path.join(b.dir, "p", id);
      if (!ID.test(id) || !Object.hasOwn(b.db.pictures, id) || !fs.existsSync(file)) return send(res, 404, { error: "not-found" });
      res.writeHead(200, { "content-type": b.db.pictures[id].type, "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox", "access-control-allow-origin": "*" });
      fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
    },
    // (R) A book's file, sent once (a book never changes), straight to the disk as it comes (up to 500 MB). The device names
    // it (a random id). size: its size before locking; enc=1: locked on the device in pieces (core/rangeFile.js).
    "POST /api/notebook/book": async (req, res, url, send) => {
      const id = url.searchParams.get("id") ?? "", enc = url.searchParams.get("enc") === "1", size = Number(url.searchParams.get("size"));
      if (!sameOrigin(req)) return send(res, 403, { error: "not-from-app" });
      if (!ID.test(id) || !Number.isInteger(size) || size <= 0) return send(res, 400, { error: "bad-request" });
      if (size > LIMITS.book) return send(res, 413, { error: "too-big" });
      const b = book(req.user.id), had = Object.hasOwn(b.db.books, id) ? b.db.books[id] : null;
      // sent twice: a book never changes, except that a locked copy (the same size) may take the place of one sent before
      // its note was encrypted, or of one locked with the notes' earlier key (rekey=1, M-6)
      const replaces = !!had && enc && had.size === size && (!had.enc || url.searchParams.get("rekey") === "1");
      if (had && !replaces) { for await (const _ of req) { /* already here */ } return send(res, 200, { ok: true }); }
      const want = enc ? sealedSize(size) : size;
      if (Object.values(b.db.books).reduce((s, f) => s + f.stored, 0) - (had?.stored ?? 0) + want > LIMITS.books) return send(res, 413, { error: "books-full" });
      const to = path.join(b.dir, "b", id), tmp = to + ".tmp";
      fs.mkdirSync(path.dirname(to), { recursive: true });
      const out = fs.createWriteStream(tmp, { mode: 0o600 });
      let n = 0, head = Buffer.alloc(0), bad = null;
      try {
        for await (const d of req) {
          n += d.length;
          if (n > want) { bad = 413; break; }
          if (head.length < 4096) { head = Buffer.concat([head, d]).subarray(0, 4096); if (!enc && head.length >= Math.min(4096, want) && !isBook(head)) { bad = 415; break; } }
          if (!out.write(d)) await new Promise((ok) => out.once("drain", () => ok(undefined)));
        }
        await new Promise((ok, no) => out.end((e) => (e ? no(e) : ok())));
      } catch { bad ??= 500; out.destroy(); }
      if (!bad && n !== want) bad = 400;
      if (!bad && !enc && !isBook(head)) bad = 415;
      if (bad) { fs.rmSync(tmp, { force: true }); req.resume(); return send(res, bad, { error: bad === 413 ? "too-big" : bad === 415 ? "not-a-book" : "bad-request" }); }
      fs.renameSync(tmp, to);
      b.db.books[id] = { ...(had ?? {}), size, stored: n, enc };
      tidy(b); b.save();
      send(res, 200, { ok: true });
    },
    // A book's file, the whole of it or the part asked for (Range: bytes=a-b), so a big book opens without all of it
    "GET /api/notebook/book": (req, res, url, send) => {
      const id = url.searchParams.get("id") ?? "", b = book(req.user.id);
      const file = path.join(b.dir, "b", id);
      if (!ID.test(id) || !Object.hasOwn(b.db.books, id) || !fs.existsSync(file)) return send(res, 404, { error: "not-found" });
      // (not kept as it is: a locked copy may take its place, book-seal)
      sendRange(req, res, file, { "cache-control": "private, no-cache", "x-book-size": String(b.db.books[id].size),
        // (locked on the device or not: one sent before its note was encrypted is still as it came, until it's sent again)
        "x-book-enc": b.db.books[id].enc ? "1" : "0", "access-control-expose-headers": "x-book-size, x-book-enc, content-range" });
    },
  };
  Object.defineProperty(routes, "removeUser", { value: (id) => { books.delete(id); fs.rmSync(dirOf(id), { recursive: true, force: true }); } });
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
