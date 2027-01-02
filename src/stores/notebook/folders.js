// Making, changing, deleting and bringing back folders.
import { dev, deviceOnly, withoutDevice } from "../../core/deviceSets.js";
import { canNest } from "../../lib/folders.js";
import { call, noServer } from "../../core/server.js";
import { plain, notebook, mark, UNSENT, noted, page, noteById } from "./state.js";
import { rekeep } from "./settings.js";
import { lockOf, formOf, covered, isAllowed, allow, encOf } from "./locked.js";
import { writes, db, keep, changed, setWrites } from "./keep.js";
import { tell, touchNote } from "./windows.js";
import { unwritten, undelete, editNote } from "./edit.js";
import { relockHere } from "./versions.js";
import { localTrash, TRASH_FOLDERS, KEEP_DELETED } from "./trash.js";
import { later, running } from "./sync.js";

export const keepFolder = (f) => (setWrites(writes.then(() => db.put("folders", plain(f))).then(() => tell({ folder: f.id })).catch(() => { notebook.state = "failed"; })));
// Folders change (fn: moved, deleted, their lock changed): the notes whose lock is another one then go to the server again,
// locked the new way (N-61). One that isn't open now stays locked as it is, with the record of its password (rec), and
// opens with that.
export function relocking(fn) {
  const was = new Map();
  for (const n of notebook.notes) if (!n.link && !unwritten(n)) { if (n.sealed && n.enc === 2 && !n.rec) n.rec = lockOf(n).rec ?? null; was.set(n, formOf(n).tag); }
  const got = fn();
  for (const [n, tag] of was) {
    if (n.sealed) { if (n.enc === 2) keep(n); continue; }
    if (n.gone || formOf(n).tag === tag) continue;
    touchNote(n);
    if (!n.thin) Object.assign(n, { dirty: true, reform: true }); // (reform: its lock was changed here, so it's sent so, also over a newer copy)
    keep(n);
  }
  if (was.size && notebook.notes.some((n) => n.dirty)) later(100);
  relockHere();
  return got;
}
// A new folder, or a change to one: { name, parent, set, lock }. A subfolder's folder must be a top one (one level).
/** @param {string} [id] @param {Record<string, any>} [more] */
export function saveFolder(name, id = crypto.randomUUID(), more = {}) {
  let f = notebook.folders.find((x) => x.id === id);
  if (!f && name == null) return null; // (a change to one that was deleted on another device meanwhile)
  const parentOk = (p) => p && canNest(notebook.folders, id, p);
  if ("parent" in more) more.parent = parentOk(more.parent) ? more.parent : null;
  // this device's own settings stay here; only encryption and the lock go with the folder (core/deviceSets.js)
  if ("set" in more) {
    const mine = deviceOnly(more.set);
    if (Object.keys(mine).length) dev.folders[id] = mine; else delete dev.folders[id];
    more.set = { ...deviceOnly(f?.set), ...withoutDevice(more.set) };
    if (f && Object.keys(more).every((k) => JSON.stringify(f[k] ?? null) === JSON.stringify(more[k] ?? null)) && (name == null || name === f.name)) { rekeep(); return id; }
  }
  if (f) {
    const now = { name: name ?? f.name, ...more, dirty: true }, was = covered(id);
    if (("parent" in more && more.parent !== (f.parent ?? null)) || "set" in more || "lock" in more) relocking(() => Object.assign(f, now)); else Object.assign(f, now);
    if (was.length || isAllowed("f:" + id)) allow("f:" + id, was.some((x) => !encOf({ folder: x, set: {} })) || (isAllowed("f:" + id) && !covered(id).length));
  }
  else { notebook.folders.push({ id, name, parent: null, set: {}, ...more, dirty: true }); f = notebook.folders.at(-1); }
  keepFolder(f);
  if (!noServer()) mark(UNSENT, "1");
  later(100);
  if ("set" in more || "parent" in more) rekeep();
  return id;
}

// The folder goes. Its subfolders move up to the top; its notes stay, in the folder it was in (or in none). The server
// does the same with its copies.
export function deleteFolder(id) {
  const f = notebook.folders.find((x) => x.id === id);
  if (!f) return;
  const up = f.parent ?? null;
  allow("f:" + id);
  relocking(() => dropFolder(f, id, up));
  if (noServer()) return;
  mark(UNSENT, "1");
  keepFolder(f);
  later(100);
}
function dropFolder(f, id, up) {
  const movedUp = { folders: notebook.folders.filter((c) => c.parent === id).map((c) => c.id), notes: notebook.notes.filter((n) => n.folder === id && !n.gone).map((n) => n.id) };
  for (const c of notebook.folders) if (c.parent === id) { c.parent = up; keepFolder(c); }
  for (const n of notebook.notes) if (n.folder === id) { touchNote(n); n.folder = up; if (n.base) n.base.folder = up; keep(n); }
  Object.assign(f, { gone: true, dirty: true });
  if (noServer()) {
    const was = localTrash(); was.unshift({ id, name: f.name, parent: up, set: f.set ?? {}, lock: f.lock ?? null, link: f.link ?? null, order: f.order ?? null, recs: f.recs ?? [], deleted: Date.now(), folders: notebook.folders.filter((c) => c.parent === up && movedUp.folders.includes(c.id)).map((c) => c.id), notes: movedUp.notes });
    localStorage.setItem(TRASH_FOLDERS, JSON.stringify(was.filter((x) => Date.now() - x.deleted <= KEEP_DELETED).slice(0, 200))); notebook.folders = notebook.folders.filter((x) => x !== f); setWrites(writes.then(() => db.remove("folders", id)).then(() => tell({ folder: id })).catch(noted("Something deleted couldn't be cleared from this device")));
  }
}

// Undo of a folder's deletion (Flatten): the same folder comes back. A deletion already sent is taken back on the
// server first (it waits in Recently deleted, and the server refuses to have it made again), then here. was: a copy of
// the folder from before it was deleted. Throws when the server has the deletion and can't be asked.
export async function reviveFolder(was) {
  const find = () => notebook.folders.find((f) => f.id === was.id);
  if (noServer()) localStorage.setItem(TRASH_FOLDERS, JSON.stringify(localTrash().filter((x) => x.id !== was.id)));
  else {
    // a round under way may be sending the deletion: it finishes first
    while (running) await running.catch(() => {});
    const waiting = find();
    // (taken out meanwhile, so no round sends the deletion while the server is asked)
    if (waiting?.gone) notebook.folders = notebook.folders.filter((f) => f !== waiting);
    try { await call("notebook/trash/restore", { method: "POST", body: { id: was.id, kind: "folder", from: page } }); }
    // (404: the server never had the deletion. Still waiting here: it may well not have, and is told again either way)
    catch (e) { if (e.status !== 404 && !waiting) throw e; }
  }
  const have = find(), back = { ...was, gone: false, dirty: !noServer() };
  if (have) Object.assign(have, back); else notebook.folders.push(back);
  keepFolder(find());
  if (!noServer()) { mark(UNSENT, "1"); later(100); }
  rekeep();
}

// Undo of deleting a folder with what is in it: the folders come back (given outermost first), then each note in its
// folder. false: a folder couldn't be put back (reviveFolder), and so none inside it; the notes come back all the same.
export async function reviveDeleted(folders, notes) {
  const left = new Set(); // (a folder whose parent stayed deleted would be inside nothing)
  for (const f of folders) if (left.has(f.parent)) left.add(f.id); else await reviveFolder(f).catch(() => left.add(f.id));
  for (const n of notes) {
    undelete(n);
    if (!notebook.folders.some((f) => f.id === n.folder && !f.gone)) continue;
    const x = noteById(n.id);
    // (one still shut under a password of its own goes back as it is, locked)
    if (x?.sealed) { touchNote(x); relocking(() => Object.assign(x, { folder: n.folder, dirty: true })); changed(x); }
    else editNote(n.id, { folder: n.folder }, { touch: false });
  }
  return !left.size;
}
