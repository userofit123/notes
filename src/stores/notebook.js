import { reactive } from "vue";
import { api, call, noServer, session, token } from "../core/server.js";
import { hasUnsent, openNotebookDb } from "../core/notebookDb.js";
import { PICTURE, byEdited, pictureIds, settle } from "../lib/notebook.js";
import { toast } from "./notes.js";

// The notes (stores/notes.js is the pop-ups). Every change is kept on this device first, then
// sent to the server a moment later. Without a connection it waits here and goes out by itself when the server is back;
// on a phone's own account there is no server and this device's copy is the only one.
// A note: { id, title, body (Markdown), type "rich" | "plain", folder, pinned, at, created } and, for the sending:
// rev (the server's version this copy started from, 0: not there yet), base (that version), dirty, gone (deleted here).
// state: "saving", "saved", "here" (kept on this device, not on the server yet) or "failed" (kept nowhere but on screen).
export const notebook = reactive({ loaded: false, notes: [], folders: [], state: "saved" });
const UNSENT = "notes:notebook-unsent";
const FIELDS = ["title", "body", "type", "folder", "pinned"];
const plain = (n) => JSON.parse(JSON.stringify(n));
const copyOf = (n) => Object.fromEntries(FIELDS.map((k) => [k, n[k] ?? null]));
const page = crypto.randomUUID(); // this page, so it knows its own changes when the server announces them
export const noteById = (id) => notebook.notes.find((n) => n.id === id && !n.gone);

let db = null, loading = null;
export function ensureNotebook() {
  return (loading ??= (async () => {
    db = await openNotebookDb();
    let read = true;
    const [notes, folders] = await Promise.all([db.all("notes"), db.all("folders")]).catch(() => { read = false; return [[], []]; });
    // typed in the last moment before the page closed, when the database had no time left (see leave())
    const last = JSON.parse(localStorage.getItem(LAST()) ?? "null");
    if (last) { const i = notes.findIndex((n) => n.id === last.id); if (i < 0) notes.push(last); else if (last.at >= notes[i].at) notes[i] = last; await db.put("notes", last).then(() => localStorage.removeItem(LAST())).catch(() => {}); }
    Object.assign(notebook, { notes, folders, loaded: true });
    if (notes.some((n) => n.dirty)) notebook.state = noServer() ? "saved" : "here";
    if (read) dropPictures(); // a list that couldn't be read says nothing about which pictures are used
    syncNotebook();
  })());
}

// ---- keeping on this device ----
const LAST = () => "notes:notebook-last:" + db.name;
const waiting = new Map(); // note id → timer
let writes = Promise.resolve();
function keep(n) {
  clearTimeout(waiting.get(n.id));
  waiting.delete(n.id);
  const v = plain(n);
  writes = writes.then(() => db.put("notes", v)).then(() => {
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
  if (!n || Object.keys(patch).every((k) => (n[k] ?? null) === (patch[k] ?? null))) return;
  Object.assign(n, patch, { dirty: true }, touch ? { at: Date.now() } : {});
  changed(n);
}
export function newNote({ type = "rich", folder = null } = {}) {
  const n = { id: crypto.randomUUID(), title: "", body: "", type, folder, pinned: false, at: Date.now(), created: Date.now(), rev: 0, base: null, dirty: false };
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
  // without a server there is nobody to tell: the row stays until the app is opened again, so Undo still works
  Object.assign(n, { gone: true, dirty: true });
  changed(n);
}
export function undelete(n) {
  const have = notebook.notes.find((x) => x.id === n.id);
  // the server has let go of it: it goes there as a new one
  if (have) { Object.assign(have, { gone: false, dirty: true }); changed(have); }
  else { const back = { ...n, gone: false, dirty: true, rev: 0, base: null }; notebook.notes.push(back); changed(notebook.notes.at(-1)); }
}

const keepFolder = (f) => (writes = writes.then(() => db.put("folders", plain(f))).catch(() => { notebook.state = "failed"; }));
export function saveFolder(name, id = crypto.randomUUID()) {
  let f = notebook.folders.find((x) => x.id === id);
  if (f) Object.assign(f, { name, dirty: true });
  else { notebook.folders.push({ id, name, dirty: true }); f = notebook.folders.at(-1); }
  keepFolder(f);
  if (!noServer()) localStorage.setItem(UNSENT, "1");
  later(100);
  return id;
}
// The folder goes; its notes stay, in no folder. The server does the same with its copies.
export function deleteFolder(id) {
  const f = notebook.folders.find((x) => x.id === id);
  if (!f) return;
  for (const n of notebook.notes) if (n.folder === id) { n.folder = null; if (n.base) n.base.folder = null; keep(n); }
  Object.assign(f, { gone: true, dirty: true });
  if (noServer()) { notebook.folders = notebook.folders.filter((x) => x !== f); writes = writes.then(() => db.remove("folders", id)).catch(() => {}); return; }
  localStorage.setItem(UNSENT, "1");
  keepFolder(f);
  later(100);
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
export async function addPicture(file) {
  const no = (message) => { toast(`${file.name || "The picture"} wasn't added`, { message, level: "error" }); return null; };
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
export function addNote({ title = "", body = "", type = "plain", folder = null, pinned = false, at = Date.now(), created = at } = {}) {
  const id = newNote({ type, folder }), n = noteById(id);
  Object.assign(n, { title: String(title).slice(0, 200), body: String(body), pinned: !!pinned, at, created, dirty: true });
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
    db.put("pictures", { id, blob, at: Date.now(), sent: true }).catch(() => {});
  }
  if (!blob) return null;
  if (!seen.has(id)) seen.set(id, URL.createObjectURL(blob));
  return seen.get(id);
}
const refused = new Set(); // pictures the server had no room for: asked again when Notes is next opened, not at every save
async function sendPicture(id, again = false) {
  if (refused.has(id)) return;
  const p = await db.get("pictures", id).catch(() => null);
  if (!p || (p.sent && !again)) return;
  // a picture the server won't take (too many of them) must not hold back the words around it
  try { await call("notebook/picture?id=" + id, { method: "POST", body: p.blob }); }
  catch (e) {
    if (e.status !== 413 && e.status !== 415) throw e;
    refused.add(id);
    if (!p.refused) toast("A picture stays on this device only", { message: "Your notes have no room left for pictures on the server.", level: "warn" });
    await db.put("pictures", { ...p, sent: false, refused: true }).catch(() => {});
    return;
  }
  await db.put("pictures", { ...p, sent: true, refused: false }).catch(() => {});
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
  const used = new Set(notebook.notes.filter((n) => !n.gone || !noServer()).flatMap((n) => pictureIds(n.body)));
  for (const p of await db.all("pictures").catch(() => [])) if (!used.has(p.id) && Date.now() - p.at > 86_400_000) db.remove("pictures", p.id).catch(() => {});
  if (noServer()) for (const n of notebook.notes.filter((x) => x.gone)) { notebook.notes = notebook.notes.filter((x) => x !== n); db.remove("notes", n.id).catch(() => {}); }
}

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
      wait = 0;
      if (!notebook.notes.some((n) => n.dirty && !n.stuck) && !notebook.folders.some((f) => f.dirty && !f.stuck)) {
        const stuck = [...notebook.notes, ...notebook.folders].some((x) => x.stuck);
        notebook.state = stuck ? "here" : "saved";
        if (!stuck) localStorage.removeItem(UNSENT);
      } else later(300);
    } catch (e) {
      if (notebook.state !== "failed") notebook.state = notebook.notes.some((n) => n.dirty) || notebook.folders.some((f) => f.dirty) ? "here" : "saved";
      if (e.status === 401) return;
      wait = Math.min((wait || 2500) * 2, 60_000);
      later(wait);
    }
  })();
  try { await running; } finally { running = null; if (again) { again = false; later(50); } }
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
  for (const f of notebook.folders.filter((x) => x.dirty)) {
    const name = f.name;
    if (f.gone) {
      await call("notebook/folder/delete", { method: "POST", body: { id: f.id, from: page } });
      notebook.folders = notebook.folders.filter((x) => x.id !== f.id);
      await db.remove("folders", f.id).catch(() => {});
    } else {
      try { await call("notebook/folder", { method: "PUT", body: { id: f.id, name, from: page } }); }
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
      if (f.name === name && !f.gone) f.dirty = false;
      keepFolder(f);
    }
  }
  for (const n of notebook.notes.filter((x) => x.dirty)) await sendNote(n);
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
      for (const id of pictureIds(n.body)) await sendPicture(id);
      const r = await call("notebook/note", { method: "PUT", body: { note: { ...sent, id: n.id, at, created: n.created }, base: n.rev, from: page } });
      Object.assign(n, { rev: r.rev, base: sent, stuck: undefined });
      n.dirty = !!n.gone || FIELDS.some((k) => (n[k] ?? null) !== sent[k]);
      for (const id of r.missing ?? []) await sendPicture(id, true);
    } catch (e) {
      if (e.status === 413 || (e.status === 409 && e.data?.error === "too-many")) {
        // it stays here; trying again won't help until it is shorter
        if (!n.stuck) toast("This note stays on this device only", { message: e.status === 413 ? "It's too long for the server. Split it into two notes." : "There are too many notes on the server.", level: "warn" });
        n.stuck = true;
        break;
      }
      if (e.status !== 409) throw e;
      const theirs = e.data?.note;
      if (!theirs) { Object.assign(n, { rev: 0, base: null }); continue; } // deleted there, written in here: it stays
      if (n.gone) { Object.assign(n, copyOf(theirs), { gone: false, dirty: false, rev: theirs.rev, base: copyOf(theirs), at: theirs.at }); break; } // the other way round
      const { note, copy } = settle(n.base, copyOf(n), copyOf(theirs));
      const { at: _, ...fields } = note;
      Object.assign(n, fields, { rev: theirs.rev, base: copyOf(theirs), at: Math.max(n.at, theirs.at) });
      n.dirty = FIELDS.some((k) => (n[k] ?? null) !== n.base[k]);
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
  const { folders, notes } = await call("notebook");
  const there = new Map(notes.map((n) => [n.id, n.rev]));
  const ids = new Set(folders.map((f) => f.id));
  for (const f of folders) {
    const have = notebook.folders.find((x) => x.id === f.id);
    if (have?.dirty || have?.name === f.name) continue;
    if (have) have.name = f.name; else notebook.folders.push({ id: f.id, name: f.name });
    keepFolder(f);
  }
  for (const f of notebook.folders.filter((x) => !x.dirty && !ids.has(x.id))) {
    notebook.folders = notebook.folders.filter((x) => x.id !== f.id);
    db.remove("folders", f.id).catch(() => {});
  }
  for (const n of notebook.notes.filter((x) => x.rev && !x.dirty && !there.has(x.id))) {
    notebook.notes = notebook.notes.filter((x) => x.id !== n.id);
    db.remove("notes", n.id).catch(() => {});
  }
  // a note changed here meanwhile is left alone: sending it settles the two
  let want = notes.filter((n) => { const have = notebook.notes.find((x) => x.id === n.id); return !have || (!have.dirty && have.rev !== n.rev); }).map((n) => n.id);
  while (want.length) {
    const got = (await call("notebook/read", { method: "POST", body: { ids: want.slice(0, 200) } })).notes;
    if (!got.length) break;
    for (const { pictures, ...n } of got) {
      const next = { ...n, base: copyOf(n), dirty: false };
      const have = notebook.notes.find((x) => x.id === n.id);
      if (have?.dirty) continue;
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
