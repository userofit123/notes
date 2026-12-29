import { deviceName } from "../core/device.js";
import { computed, reactive } from "vue";
import { dev, deviceOnly, withoutDevice, takeOver, tookOver, setDevice } from "../core/deviceSets.js";
import { canNest, levelOf } from "../lib/folders.js";
import { api, call, noServer, session, token } from "../core/server.js";
import { hasUnsent, openNotebookDb } from "../core/notebookDb.js";
import { PICTURE, byEdited, pictureIds, settle } from "../lib/notebook.js";
import { bookIds, bookOf, bookBody, titleFromName, sniff, zipKind, cantSay, MAX_BOOK, kindOfName, KINDS } from "../lib/books.js";
import { RangeFile, urlReader, sealPieces } from "../core/rangeFile.js";
import { seal as sealBytes } from "../core/crypto.js";
import { ACCOUNT, DEVICE_KEYS, cleanAccount, effective, chainOf } from "../lib/settings.js";
import { vault, sealWith, openWith, sealFile, openFile, loadKey, watchAway, bioCheck } from "../core/vault.js";
import { toast } from "./notes.js";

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
export const notebook = reactive({ loaded: false, firstPull: false, notes: [], folders: [], state: "saved", away: 0, settings: cleanAccount({}), settingsDirty: false, vault: null, prefs: null });
const UNSENT = "notes:notebook-unsent";
const FIELDS = ["title", "body", "type", "folder", "pinned", "set", "lock", "link"];
const plain = (n) => JSON.parse(JSON.stringify(n));
const copyOf = (n) => Object.fromEntries(FIELDS.map((k) => [k, k === "set" ? { ...(n.set ?? {}) } : n[k] ?? null]));
const sameVal = (a, b) => (a && typeof a === "object") || (b && typeof b === "object") ? JSON.stringify(a ?? {}) === JSON.stringify(b ?? {}) : (a ?? null) === (b ?? null);
const differs = (n, sent) => FIELDS.some((k) => !sameVal(n[k], sent[k]));
// ---- locked notes ----
// A note's lock: the nearest of its own, its subfolder's and its folder's ("none" when none sets one; the account's own
// lock is Notes itself, core/vault.js). { value: "none" | "app" | "own", owner (whose password, for "own"), rec }
export function lockOf(n) {
  if (n?.set && Object.hasOwn(n.set, "lock")) return { value: n.set.lock, owner: n.id, rec: n.lock ?? null };
  for (const f of chainOf(n?.folder ?? null, notebook.folders)) if (f.set && Object.hasOwn(f.set, "lock")) return { value: f.set.lock, owner: f.id, rec: f.lock ?? null, folder: f };
  return { value: "none" };
}
// How the server gets a note: 0 as it is, 1 locked with the notes' key (encryption), 2 locked with a password of its own.
export function encOf(n) {
  const l = lockOf(n);
  if (l.value === "own" && l.rec) return 2;
  return notebook.vault && effective("encrypt", { folder: n.folder, folders: notebook.folders, account: notebook.settings }).value ? 1 : 0;
}
const keyOf = (n, enc = encOf(n)) => (enc === 2 ? vault.own.get(lockOf(n).owner) ?? null : enc === 1 ? vault.key : null);
// Is it shut now (locked with the Notes password and not unlocked, or with its own and not unlocked)?
export function isShut(n) {
  if (n?.sealed) return true;
  const l = lockOf(n);
  return (l.value === "app" && !vault.open.has(l.owner)) || (l.value === "own" && !vault.own.has(l.owner));
}
// A note as the server has it (locked), read: { title, body } or null (no key for it here yet).
async function unsealed(n) {
  const key = keyOf(n, n.enc);
  if (!key) return null;
  try { const { t, b } = JSON.parse(await openWith(key, n.cipher ?? n.body)); return { title: String(t ?? ""), body: String(b ?? "") }; } catch { return null; }
}
// After the Notes password (or a lock's own) is given: the notes that were waiting for it are read.
export async function unsealAll() {
  for (const n of notebook.notes.filter((x) => x.sealed)) {
    const got = await unsealed(n);
    if (!got) continue;
    Object.assign(n, got, { sealed: false });
    if (!n.base) n.base = copyOf(n);
    keep(n);
  }
}
// Locked again: notes with a password of their own are shut (their words leave the page); the rest stay readable.
addEventListener("notes:relock", () => {
  for (const n of notebook.notes) if (n.enc === 2 && !n.sealed && !n.dirty) Object.assign(n, { sealed: true, title: "", body: "" });
});
// A lock or encryption changed (a folder's or a note's): what's in it goes to the server again, locked the new way.
export function relocked(test) {
  for (const n of notebook.notes) if (!n.gone && !n.sealed && test(n)) { n.dirty = true; n.enc = encOf(n); keep(n); }
  notebook.state = "saving";
  later(200);
}

// Is this note kept on this device? (A phone's own account keeps everything: it's the only copy.)
export const keptHere = (n) => noServer() || !!n.dirty || effective("offline", { note: n, folder: n.folder, folders: notebook.folders, account: notebook.settings }).value;
const page = crypto.randomUUID(); // this page, so it knows its own changes when the server announces them
export const noteById = (id) => notebook.notes.find((n) => n.id === id && !n.gone);

let db = null, loading = null, watching = false;
export function ensureNotebook() {
  return (loading ??= (async () => {
    db = await openNotebookDb();
    let read = true;
    const [notes, folders] = await Promise.all([db.all("notes"), db.all("folders")]).catch(() => { read = false; return [[], []]; });
    // typed in the last moment before the page closed, when the database had no time left (see leave())
    const last = JSON.parse(localStorage.getItem(LAST()) ?? "null");
    if (last) { const i = notes.findIndex((n) => n.id === last.id); if (i < 0) notes.push(last); else if (last.at >= notes[i].at) notes[i] = last; await db.put("notes", last).then(() => localStorage.removeItem(LAST())).catch(() => {}); }
    const kept = JSON.parse(localStorage.getItem(SETTINGS()) ?? "null");
    if (kept) Object.assign(notebook, { settings: cleanAccount(kept.settings), settingsDirty: !!kept.dirty, vault: kept.vault ?? null });
    // the notes' key, if this device keeps it (core/vault.js); Notes starts locked when it's set to
    await loadKey(db.name);
    if (notebook.settings.lock === "app" && notebook.vault) vault.appLocked = true;
    takeOver({ settings: kept?.settings, folders, notes });
    if (noServer()) tookOver();
    if (!watching) { watching = true; watchAway(() => accountNow.value.autolock, () => notebook.settings.lock === "app" && !!notebook.vault); bioCheck(); }
    // (R1-6) a device with nothing saved yet waits for the server's first answer before it says "No notes yet"
    Object.assign(notebook, { notes, folders, loaded: true, firstPull: !notes.length && !folders.length && !noServer() && session.status !== "out" });
    unsealAll();
    if (notes.some((n) => n.dirty)) notebook.state = noServer() ? "saved" : "here";
    if (read) dropPictures(); // a list that couldn't be read says nothing about which pictures are used
    setTimeout(sendWaitingBooks, 4000);
    syncNotebook();
  })());
}

// ---- keeping on this device ----
const LAST = () => "notes:notebook-last:" + db.name;
const SETTINGS = () => "notes:notebook-settings:" + db.name;
const keepSettings = () => { try { localStorage.setItem(SETTINGS(), JSON.stringify({ settings: notebook.settings, dirty: notebook.settingsDirty, vault: notebook.vault })); } catch {} };
const waiting = new Map(); // note id → timer
let writes = Promise.resolve();
// a note's own setting on this device (Keep offline): kept here, never sent (core/deviceSets.js)
export function setNoteHere(n, key, v) { setDevice("note", n.id, key, v); keep(n); }
function keep(n) {
  clearTimeout(waiting.get(n.id));
  waiting.delete(n.id);
  // a note this device doesn't keep: only what the list needs (its name stays, its text goes)
  // (a linked note: its file is the copy; this device keeps only where it is)
  // (R) a book's words are only what names its file: always kept (its file is kept here, or not, on its own)
  const v = n.link ? { ...plain(n), body: "", thin: true } : n.type === "book" ? { ...plain(n), thin: false } : keptHere(n) || n.thin ? plain(n) : { ...plain(n), body: "", thin: true };
  if (v.thin) { v.body = ""; if (v.base) v.base = { ...v.base, body: "" }; }
  writes = writes.then(async () => {
    // one with a password of its own is kept locked here too (its words only ever on the page, while it's unlocked)
    if (encOf(n) === 2 && !n.sealed) {
      const key = keyOf(n, 2);
      if (key) { n.cipher = await sealWith(key, JSON.stringify({ t: n.title, b: n.body })); n.enc = 2; }
      Object.assign(v, { title: "", body: "", base: null, cipher: n.cipher, enc: 2, sealed: true });
    }
    return db.put("notes", v);
  }).then(() => {
    if (!db.kept) notebook.state = noServer() ? "failed" : notebook.state;
    else if (noServer()) notebook.state = "saved";
  }).catch(() => { notebook.state = "failed"; });
  return writes;
}
function changed(n) {
  notebook.state = "saving";
  if (!noServer()) localStorage.setItem(UNSENT, "1");
  if (!waiting.has(n.id)) waiting.set(n.id, setTimeout(() => keep(n), 250)); // not started over by each key: at most 250 ms behind
  later(900);
}
// The page is going away: what isn't in the database yet goes in localStorage too, which is written at once.
function leave() {
  if (!db) return;
  for (const id of [...waiting.keys()]) {
    const n = notebook.notes.find((x) => x.id === id);
    if (!n) continue;
    try { localStorage.setItem(LAST(), JSON.stringify(n)); } catch { /* too long for it: the database write below is usually in time */ }
    keep(n).then(() => localStorage.removeItem(LAST()));
  }
  if (!noServer()) syncNotebook();
}
addEventListener("pagehide", leave);
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && leave());

// ---- changing ----
export function editNote(id, patch, { touch = true } = {}) {
  const n = noteById(id);
  if (!n || (n.thin && !n.link) || n.sealed || Object.keys(patch).every((k) => sameVal(n[k], patch[k]))) return;
  if (noServer() && ("body" in patch || "title" in patch)) keepVersionHere(n);
  // a linked note's words go to its file (src/core/linked.js), not to the server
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
// A note left without a word in it was never one.
export function dropEmpty(id) {
  const n = noteById(id);
  if (n && !n.title?.trim() && !n.body.trim()) deleteNote(id);
}
export function deleteNote(id) {
  const n = noteById(id);
  if (!n) return;
  if (!n.rev && !n.dirty) { notebook.notes = notebook.notes.filter((x) => x !== n); return; }
  // without a server there is nobody to tell: the note stays here, deleted, for Recently deleted (30 days)
  Object.assign(n, { gone: true, dirty: true, deleted: Date.now() });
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
  if (!noServer()) localStorage.setItem(UNSENT, "1");
  later(100);
  if ("set" in more || "parent" in more) rekeep();
  return id;
}
// A folder's or the account's "Keep offline" changed: each note is kept here, or let go of, again.
function rekeep() { for (const n of notebook.notes) if (!n.gone) keep(n); }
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
    localStorage.setItem(TRASH_FOLDERS, JSON.stringify(was.filter((x) => Date.now() - x.deleted <= KEEP_DELETED).slice(0, 200))); notebook.folders = notebook.folders.filter((x) => x !== f); writes = writes.then(() => db.remove("folders", id)).catch(() => {}); return; }
  localStorage.setItem(UNSENT, "1");
  keepFolder(f);
  later(100);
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
  const vals = { date: todayName(d), time: `${pad(d.getHours())}:${pad(d.getMinutes())}`, weekday: d.toLocaleDateString(undefined, { weekday: "long" }), title };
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
  }).catch(() => {});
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
  editNote(n.id, { title: v.title, body: v.body, ...(v.type && v.type !== n.type ? { type: v.type } : {}) });
}
const TRASH_FOLDERS = "notes:trash-folders";
const localTrash = () => { try { return JSON.parse(localStorage.getItem(TRASH_FOLDERS) ?? "[]").filter((x) => Date.now() - x.deleted <= KEEP_DELETED); } catch { return []; } };
const startOf = (n) => String(n.body ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
export async function trashList() {
  if (noServer()) {
    const notes = notebook.notes.filter((n) => n.gone).map((n) => ({ id: n.id, title: n.title, type: n.type, enc: 0, folder: n.folder, folderName: notebook.folders.find((f) => f.id === n.folder)?.name ?? null, deleted: n.deleted ?? n.at, start: startOf(n) }));
    return { notes: notes.sort((a, z) => z.deleted - a.deleted), folders: localTrash().map((f) => ({ ...f, notes: f.notes.length, folders: f.folders.length })) };
  }
  // a note deleted a moment ago may not have reached the server yet: send what's waiting first, so it's in the list
  if (notebook.notes.some((n) => n.gone && n.dirty) || notebook.folders.some((f) => f.gone && f.dirty)) await push().catch(() => {});
  return call("notebook/trash");
}
// (R) a deleted note's words (Recently deleted's preview); a folder's: what was in it, by name (they stay where they are)
export async function trashNote(item) {
  if (noServer()) { const n = notebook.notes.find((x) => x.id === item.id); return { id: item.id, title: n?.title, type: n?.type, enc: 0, body: n?.body ?? "" }; }
  return call(`notebook/trash/note?id=${encodeURIComponent(item.id)}`);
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
  await call("notebook/trash/restore", { method: "POST", body: { id: item.id, kind: item.kind, from: page } });
  await syncNotebook();
}
export async function forgetTrash(item) {
  if (noServer()) {
    if (item === "all") { for (const n of notebook.notes.filter((x) => x.gone)) db.remove("notes", n.id).catch(() => {}); notebook.notes = notebook.notes.filter((x) => !x.gone); localStorage.removeItem(TRASH_FOLDERS); return; }
    if (item.kind === "folder") localStorage.setItem(TRASH_FOLDERS, JSON.stringify(localTrash().filter((x) => x.id !== item.id)));
    else { notebook.notes = notebook.notes.filter((x) => x.id !== item.id); db.remove("notes", item.id).catch(() => {}); }
    return;
  }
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
export function addNote({ title = "", body = "", type = "plain", folder = null, pinned = false, at = Date.now(), created = at, link = null } = {}) {
  const id = newNote({ type, folder }), n = noteById(id);
  Object.assign(n, { title: String(title).slice(0, 200), body: String(body), pinned: !!pinned, at, created, dirty: true }, link ? { link, thin: true } : {});
  changed(n);
  return id;
}
// A picture's address on this page: from this device, else from the server (and then kept here). null: can't be had now.
export async function pictureUrl(id) {
  if (seen.has(id)) return seen.get(id);
  await ensureNotebook();
  let blob = (await db.get("pictures", id).catch(() => null))?.blob;
  if (!blob && !noServer()) {
    const res = await fetch(api("notebook/picture?id=" + id), { headers: token() ? { authorization: "Bearer " + token() } : {} }).catch(() => null);
    if (!res?.ok) return null;
    blob = await res.blob();
    // a locked note's picture: opened with the key of the note that shows it
    if (res.headers.get("content-type")?.startsWith("application/octet-stream")) {
      const shows = notebook.notes.find((n) => !n.gone && !n.sealed && pictureIds(n.body).includes(id));
      const key = shows ? keyOf(shows, shows.enc) : null;
      try { blob = key ? await openFile(key, blob, "image/webp") : null; } catch { blob = null; }
      if (!blob) return null;
      if (shows.enc === 2) { if (!seen.has(id)) seen.set(id, URL.createObjectURL(blob)); return seen.get(id); } // never kept here unlocked
    }
    // kept here only when a note that's kept here shows it
    if (notebook.notes.some((n) => !n.gone && keptHere(n) && pictureIds(n.body).includes(id))) db.put("pictures", { id, blob, at: Date.now(), sent: true, sentLocked: true }).catch(() => {});
  }
  if (!blob) return null;
  if (!seen.has(id)) seen.set(id, URL.createObjectURL(blob));
  return seen.get(id);
}
const refused = new Set(); // pictures the server had no room for: asked again when Notes is next opened, not at every save
// key: the picture is in a locked note, so it goes locked too
async function sendPicture(id, again = false, key = null) {
  if (refused.has(id)) return;
  const p = await db.get("pictures", id).catch(() => null);
  if (!p || p.locked || (p.sent && !again && (!key || p.sentLocked))) return;
  // a picture the server won't take (too many of them) must not hold back the words around it
  try { await call("notebook/picture?id=" + id + (key ? "&enc=1" : ""), { method: "POST", body: key ? await sealFile(key, p.blob) : p.blob }); }
  catch (e) {
    if (e.status !== 413 && e.status !== 415) throw e;
    refused.add(id);
    if (!p.refused) toast("A picture stays on this device only", { message: "Your notes have no room left for pictures on the server.", level: "warn" });
    await db.put("pictures", { ...p, sent: false, refused: true }).catch(() => {});
    return;
  }
  await db.put("pictures", { ...p, sent: true, refused: false, sentLocked: !!key }).catch(() => {});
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
  if (noServer()) for (const n of notebook.notes.filter((x) => x.gone && Date.now() - (x.deleted ?? 0) > KEEP_DELETED)) { notebook.notes = notebook.notes.filter((x) => x !== n); db.remove("notes", n.id).catch(() => {}); }
  const used = new Set(notebook.notes.filter((n) => !n.gone || noServer()).flatMap((n) => pictureIds(n.body)));
  for (const p of await db.all("pictures").catch(() => [])) if (!used.has(p.id) && Date.now() - p.at > 86_400_000) db.remove("pictures", p.id).catch(() => {});
  // (R) a book's file in no note any more goes a day later too
  const books = new Set(notebook.notes.filter((n) => !n.gone || noServer()).flatMap((n) => bookIds(n.body)));
  for (const b of await db.all("books").catch(() => [])) if (!books.has(b.id) && Date.now() - b.at > 86_400_000) db.remove("books", b.id).catch(() => {});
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
    const enc = entries.find((e) => e.filename === "META-INF/encryption.xml");
    got = zipKind(entries.map((e) => e.filename), { byName: got.byName, encryption: enc ? await enc.getData(new TextWriter()) : "" });
    await z.close().catch(() => {});
  }
  return got;
}
// A file as a new book in this folder: { id } or { error } (what to tell the person)
export async function addBook(file, { folder = null, kind = null } = {}) {
  await ensureNotebook();
  if (!file?.size) return { error: "The file is empty." };
  if (file.size > MAX_BOOK) return { error: "It's larger than 500 MB." };
  const got = kind ? { kind } : await bookKind(file).catch(() => null);
  if (!got?.kind) return { error: cantSay(got) };
  const fileId = crypto.randomUUID();
  // (kept as a Blob of its own, not the picked file, which can go when the page forgets it)
  const blob = file instanceof RangeFile ? await file.blob() : new Blob([file], { type: KINDS[got.kind].mime });
  try { await db.put("books", { id: fileId, blob, kind: got.kind, size: blob.size, at: Date.now(), sent: false }); } catch { return { error: "There's no room left on this device." }; }
  const id = addNote({ title: titleFromName(file.name), body: bookBody({ file: fileId, kind: got.kind, size: blob.size }), type: "book", folder });
  describeBook(id, blob, got.kind, file.name);
  return { id, kind: got.kind };
}
// The book's own title, author and cover, read from the file (the note keeps them, as a name, a line and a picture)
async function describeBook(id, blob, kind, name) {
  try {
    const { bookInfo } = await import("../lib/bookOpen.js");
    const info = await bookInfo(blob, kind, name);
    const n = noteById(id), b = n && bookOf(n.body);
    if (!b) return;
    let cover = null;
    if (info.cover) { const src = await addPicture(new File([info.cover], "Cover", { type: info.cover.type || "image/jpeg" }), { quiet: true }); cover = src ? src.slice(PICTURE.length) : null; }
    editNote(id, { ...(info.title ? { title: info.title.slice(0, 200) } : {}), body: bookBody({ ...b, cover, author: info.author }) }, { touch: false });
  } catch { /* the name of the file stays */ }
}
// The book's file, to read: from this device, else from the server in pieces (null: not here and no server now)
export async function bookFile(n) {
  await ensureNotebook();
  const b = bookOf(n?.body);
  if (!b) return null;
  const name = `${n.title || "Book"}.${KINDS[b.kind]?.ext[0] ?? "book"}`, type = KINDS[b.kind]?.mime ?? "";
  const here = await db.get("books", b.file).catch(() => null);
  if (here?.blob) return new File([here.blob], name, { type });
  if (noServer()) return null;
  const enc = n.enc || encOf(n), key = enc ? keyOf(n, enc) : null;
  if (enc && !key) return null;
  const f = new RangeFile({ size: b.size, name, type, key, read: urlReader(new URL(api("notebook/book?id=" + b.file), location.href).href, () => (token() ? { authorization: "Bearer " + token() } : {})) });
  // (review) its file gone from the server: say so plainly, never a blank page (a first byte is read to know)
  try { await f.slice(0, Math.min(1, b.size || 1)).bytes(); }
  catch (e) {
    throw Object.assign(new Error(e?.status === 404 ? "This book's file is missing on the server, so it can't be opened here. It may still be on the device that added it." : "The server can't be reached now, so this book can't be opened here."), { cant: true, missing: e?.status === 404 });
  }
  // kept here once it's opened, when the note is kept on this device (never one with a password of its own, unlocked)
  if (keptHere(n) && enc !== 2) keepBook(b.file, f, b.kind);
  return f;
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
    await new Promise((ok, no) => {
      // (an XMLHttpRequest, for how far it has got: fetch can't tell)
      const x = new XMLHttpRequest();
      x.open("POST", api(`notebook/book?id=${fileId}&size=${rec.blob.size}${key ? "&enc=1" : ""}`));
      if (token()) x.setRequestHeader("authorization", "Bearer " + token());
      x.upload.onprogress = (e) => { if (e.lengthComputable) bookState.sending[fileId] = (key ? 0.2 : 0) + (e.loaded / e.total) * (key ? 0.8 : 1); };
      x.onload = () => (x.status < 300 ? ok() : no(Object.assign(new Error("not sent"), { status: x.status })));
      x.onerror = () => no(Object.assign(new Error("not sent"), { status: 0 }));
      x.send(body);
    });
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
    if (b.sent) continue;
    const n = notebook.notes.find((x) => !x.gone && x.rev && bookIds(x.body).includes(b.id));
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
      await push();
      await pull();
      wait = 0; notebook.away = 0;
      if (!notebook.notes.some((n) => n.dirty && !n.stuck) && !notebook.folders.some((f) => f.dirty && !f.stuck) && !notebook.settingsDirty) {
        const stuck = [...notebook.notes, ...notebook.folders].some((x) => x.stuck);
        notebook.state = stuck ? "here" : "saved";
        if (!stuck) localStorage.removeItem(UNSENT);
      } else later(300);
    } catch (e) {
      if (notebook.state !== "failed") notebook.state = notebook.notes.some((n) => n.dirty) || notebook.folders.some((f) => f.dirty) ? "here" : "saved";
      if (e.status === 401) return;
      // the server can't be reached (no answer, or it's down): since when, for the line that says so
      if (!e.status || e.status >= 500) notebook.away ||= Date.now();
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
  // top folders first: a subfolder's folder must be there before it
  for (const f of notebook.folders.filter((x) => x.dirty).sort((a, b) => levelOf(notebook.folders, a.id) - levelOf(notebook.folders, b.id))) {
    const name = f.name, was = JSON.stringify([f.name, f.parent, f.set, f.lock, f.link, f.order]);
    if (f.gone) {
      await call("notebook/folder/delete", { method: "POST", body: { id: f.id, from: page } });
      notebook.folders = notebook.folders.filter((x) => x.id !== f.id);
      await db.remove("folders", f.id).catch(() => {});
    } else {
      try { await call("notebook/folder", { method: "PUT", body: { id: f.id, name, parent: f.parent ?? null, set: f.set ?? {}, lock: f.lock ?? null, link: f.link ?? null, order: f.order ?? null, from: page } }); }
      catch (e) {
        if (e.status !== 409 || e.data?.error !== "too-many") throw e;
        // it stays here and is tried again each round; the notes go out without it
        if (!f.stuck) toast("This folder stays on this device only", { message: "There are too many folders on the server. The notes in it are still sent.", level: "warn" });
        f.stuck = true;
        keepFolder(f);
        continue;
      }
      // the server has its notes in no folder: they are sent again, now that it knows the folder
      if (f.stuck) { delete f.stuck; for (const n of notebook.notes) if (n.folder === f.id && !n.gone) { n.dirty = true; keep(n); } }
      if (JSON.stringify([f.name, f.parent, f.set, f.lock, f.link, f.order]) === was && !f.gone) f.dirty = false;
      keepFolder(f);
    }
  }
  // a locked note waits for its key (the Notes password, given on this device) before it can go
  for (const n of notebook.notes.filter((x) => x.dirty)) { if (n.gone || encOf(n) === 0 || keyOf(n) || (n.enc === 2 && n.cipher)) await sendNote(n); }
  await retryPictures();
}

async function sendNote(n) {
  for (let tries = 0; n.dirty && tries < 5; tries++) {
    const sent = copyOf(n), at = n.at, gone = n.gone;
    try {
      if (gone) {
        if (n.rev) await call("notebook/delete", { method: "POST", body: { id: n.id, base: n.rev, from: page } });
        if (!n.gone) { Object.assign(n, { rev: 0, base: null }); continue; } // brought back meanwhile
        notebook.notes = notebook.notes.filter((x) => x.id !== n.id);
        await db.remove("notes", n.id).catch(() => {});
        return;
      }
      const enc = n.link ? 0 : encOf(n), key = keyOf(n, enc), pics = n.link ? [] : pictureIds(n.body), books = n.link ? [] : bookIds(n.body);
      for (const id of pics) await sendPicture(id, false, key);
      // locked: the title and text go as one locked piece (a note with a password of its own: as kept here)
      let out = { ...sent, id: n.id, at, created: n.created, enc, by: n.by ?? null };
      // a linked note's words are its file's (src/core/linked.js): the server only keeps where the file is
      if (n.link) out = { ...out, body: "", enc: 0 };
      if (enc) {
        const cipher = enc === 2 && (!key || n.sealed) ? n.cipher : await sealWith(key, JSON.stringify({ t: sent.title ?? "", b: sent.body ?? "" }));
        if (enc === 2) n.cipher = cipher;
        out = { ...out, title: "", body: cipher, pictures: pics, books, lock: enc === 2 && lockOf(n).owner === n.id ? n.lock ?? null : null };
      }
      n.enc = enc;
      // keep: a version is going back in (Version history): what the server has now is kept as a version first
      const r = await call("notebook/note", { method: "PUT", body: { note: out, base: n.rev, from: page, ...(n.keepWas ? { keep: true } : {}) } });
      Object.assign(n, { rev: r.rev, base: sent, stuck: undefined, keepWas: undefined });
      n.dirty = !!n.gone || differs(n, sent);
      for (const id of r.missing ?? []) await sendPicture(id, true, key);
      // (R) a book's file goes after its note, on its own (it may be big): the note doesn't wait for it
      for (const id of r.missingBooks ?? []) queueBook(id, n.id);
    } catch (e) {
      if (e.status === 413 || (e.status === 409 && e.data?.error === "too-many")) {
        // it stays here; trying again won't help until it is shorter
        if (!n.stuck) toast("This note stays on this device only", { message: e.status === 413 ? "It's too long for the server. Split it into two notes." : "There are too many notes on the server.", level: "warn" });
        n.stuck = true;
        break;
      }
      if (e.status !== 409) throw e;
      let theirs = e.data?.note;
      if (!theirs) { Object.assign(n, { rev: 0, base: null }); continue; } // deleted there, written in here: it stays
      if (theirs.enc) { const got = await unsealed({ ...theirs, cipher: theirs.body }); if (!got) throw Object.assign(new Error("locked"), { status: 0 }); theirs = { ...theirs, ...got }; }
      if (n.gone) { Object.assign(n, copyOf(theirs), { gone: false, dirty: false, rev: theirs.rev, base: copyOf(theirs), at: theirs.at }); break; } // the other way round
      const { note, copy } = settle(n.base, copyOf(n), copyOf(theirs));
      const { at: _, ...fields } = note;
      Object.assign(n, fields, { rev: theirs.rev, base: copyOf(theirs), at: Math.max(n.at, theirs.at) });
      n.dirty = differs(n, n.base);
      if (copy) {
        const id = newNote(copy), c = noteById(id);
        Object.assign(c, copy, { dirty: true, at: theirs.at });
        keep(c);
        toast("This note was also changed on another device", { message: "Both are kept: the other one is next to it in the list.", level: "warn" });
        again = true;
      }
    }
  }
  keep(n);
}

async function pull() {
  const { folders, notes, settings, vault, prefs } = await call("notebook");
  // how Notes looks and is laid out, the same on every device of this account (core/prefs.js); an older server has none
  // (R) every device is its own: the look and the layout are no longer read from the server. The first time, this
  // device keeps the server's nickname and these settings as they were (core/deviceSets.js, core/prefs.js).
  if (!dev.done) { takeOver({ settings, folders, notes }); if (prefs?.nick && !notebook.prefs?.nick) notebook.prefs = { ...(notebook.prefs ?? {}), nick: prefs.nick }; tookOver(); }
  if (!notebook.settingsDirty && settings && JSON.stringify(cleanAccount(settings)) !== JSON.stringify(notebook.settings)) { notebook.settings = cleanAccount(settings); rekeep(); }
  notebook.vault = vault ?? null;
  keepSettings();
  const there = new Map(notes.map((n) => [n.id, n.rev]));
  const ids = new Set(folders.map((f) => f.id));
  let moved = false;
  for (const f of folders) {
    const have = notebook.folders.find((x) => x.id === f.id);
    const next = { name: f.name, parent: f.parent ?? null, set: f.set ?? {}, lock: f.lock ?? null, link: f.link ?? null, order: f.order ?? null };
    if (have?.dirty || (have && JSON.stringify([have.name, have.parent ?? null, have.set ?? {}, have.lock ?? null, have.link ?? null, have.order ?? null]) === JSON.stringify(Object.values(next)))) continue;
    moved = true;
    if (have) Object.assign(have, next); else notebook.folders.push({ id: f.id, ...next });
    keepFolder(notebook.folders.find((x) => x.id === f.id));
  }
  if (moved) rekeep();
  for (const f of notebook.folders.filter((x) => !x.dirty && !ids.has(x.id))) {
    notebook.folders = notebook.folders.filter((x) => x.id !== f.id);
    db.remove("folders", f.id).catch(() => {});
  }
  for (const n of notebook.notes.filter((x) => x.rev && !x.dirty && !there.has(x.id))) {
    notebook.notes = notebook.notes.filter((x) => x.id !== n.id);
    db.remove("notes", n.id).catch(() => {});
  }
  // a note changed here meanwhile is left alone: sending it settles the two. One not kept here is read for this visit.
  let want = notes.filter((n) => { const have = notebook.notes.find((x) => x.id === n.id); return !have || (!have.dirty && (have.rev !== n.rev || (have.thin && !have.link))); }).map((n) => n.id);
  while (want.length) {
    const got = (await call("notebook/read", { method: "POST", body: { ids: want.slice(0, 200) } })).notes;
    if (!got.length) break;
    for (const { pictures, ...raw } of got) {
      let n = raw;
      // locked on the server: read with its key, or kept shut until the key is given here
      if (raw.enc) {
        const opened = await unsealed({ ...raw, cipher: raw.body });
        n = opened ? { ...raw, ...opened, cipher: raw.enc === 2 ? raw.body : undefined, sealed: false } : { ...raw, title: "", body: "", cipher: raw.body, sealed: true };
      }
      const next = { set: {}, ...n, base: n.sealed ? null : copyOf(n), dirty: false, thin: !!n.link };
      const have = notebook.notes.find((x) => x.id === n.id);
      if (have?.dirty) continue;
      if (have?.link && next.link) { next.body = have.body; next.thin = have.thin; } // its words are its file's, read here
      if (have) Object.assign(have, next); else notebook.notes.push(next);
      keep(next);
    }
    const done = new Set(got.map((n) => n.id));
    want = want.filter((id) => !done.has(id));
  }
}

addEventListener("notes:notebook", (e) => { if (e.detail?.from !== page && notebook.loaded) later(50); });
addEventListener("online", () => notebook.loaded && later(50));

export const liveNotes = () => notebook.notes.filter((n) => !n.gone).sort(byEdited);
