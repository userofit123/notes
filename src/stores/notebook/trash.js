// Recently deleted: on the server, or on this device without one.
import { call, noServer } from "../../core/server.js";
import { allKeys } from "../../core/vault.js";
import { notebook, page, noted } from "./state.js";
import { folderName, unsealed } from "./locked.js";
import { keep, db } from "./keep.js";
import { touchNote } from "./windows.js";
import { keepFolder, relocking } from "./folders.js";
import { dropVersions } from "./versions.js";
import { syncNotebook } from "./sync.js";
import { push, waitsKey, sendNote } from "./push.js";

export async function forgetGone(items) {
  if (!noServer()) await push().catch(() => {});
  for (const it of items) await forgetTrash(it).catch(() => {});
}

// ---- (R) Recently deleted: deleted notes and folders wait 30 days and can be put back (the server keeps them; without
// a server, this device does) ----
export const KEEP_DELETED = 30 * 86_400_000;
export const TRASH_FOLDERS = "notes:trash-folders";
export const localTrash = () => { try { return JSON.parse(localStorage.getItem(TRASH_FOLDERS) ?? "[]").filter((x) => Date.now() - x.deleted <= KEEP_DELETED); } catch { return []; } };
const startOf = (n) => String(n.body ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
// What a deleted item's encrypted parts say, opened with the keys this device has: its title and first line, and the
// name of the folder it was in (common-sense audit CS-3: Recently deleted showed "Locked note" on an unlocked device)
async function openTrashNote(n) {
  const out = { ...n };
  if (n.folderNameEnc && n.folderName) out.folderName = (await folderName({ enc: 1, name: n.folderName })).name;
  if (n.enc) {
    let cipher = n.cipher;
    if (cipher == null && (await allKeys(notebook.vault)).length) cipher = (await call(`notebook/trash/note?id=${encodeURIComponent(n.id)}`).catch(() => null))?.cipher ?? null;
    const got = cipher ? await unsealed({ id: n.id, enc: n.enc, cipher, folder: n.folder ?? null, set: n.set ?? {}, lock: n.lock ?? null }) : null;
    if (got) Object.assign(out, { enc: 0, title: got.title, start: startOf({ body: got.body }), body: got.body });
    else if (n.enc === 2) out.rec = n.lock ?? null; // (which password opens it)
  }
  delete out.cipher; delete out.set; delete out.lock; delete out.folderNameEnc;
  return out;
}
// A deleted note the server has no room for (too long, or too many notes) waits in Recently deleted on this device only;
// so does one whose newest words can't be sent before the Notes password is given.
export const waitsHere = () => notebook.notes.filter((n) => n.gone && !n.forget && (n.stuck || waitsKey(n)));
export async function trashList() {
  if (noServer()) {
    const notes = notebook.notes.filter((n) => n.gone).map((n) => ({ id: n.id, title: n.title, type: n.type, enc: 0, folder: n.folder, folderName: notebook.folders.find((f) => f.id === n.folder)?.name ?? null, deleted: n.deleted ?? n.at, start: startOf(n) }));
    return { notes: notes.sort((a, z) => z.deleted - a.deleted), folders: localTrash().map((f) => ({ ...f, notes: f.notes.length, folders: f.folders.length })) };
  }
  // a note deleted a moment ago may not have reached the server yet: send what's waiting first, so it's in the list
  if (notebook.notes.some((n) => n.gone && n.dirty) || notebook.folders.some((f) => f.gone && f.dirty)) await push().catch(() => {});
  const list = await call("notebook/trash");
  const notes = [];
  const here = waitsHere();
  for (const n of here) notes.push({ id: n.id, title: n.title, type: n.type, enc: n.sealed ? n.enc || 1 : 0, folder: n.folder, folderName: notebook.folders.find((f) => f.id === n.folder)?.name ?? null, deleted: n.deleted ?? n.at, start: startOf(n) });
  for (const n of list.notes ?? []) if (!here.some((x) => x.id === n.id)) notes.push(await openTrashNote(n));
  if (here.length) notes.sort((a, z) => z.deleted - a.deleted);
  const folders = [];
  for (const f of list.folders ?? []) folders.push(f.enc ? { ...f, ...(await folderName(f)), sealedName: undefined, enc: undefined } : f);
  return { ...list, notes, folders };
}

// (R) a deleted note's words (Recently deleted's preview); a folder's: what was in it, by name (they stay where they are)
export async function trashNote(item) {
  if (noServer()) { const n = notebook.notes.find((x) => x.id === item.id); return { id: item.id, title: n?.title, type: n?.type, enc: 0, body: n?.body ?? "" }; }
  const here = waitsHere().find((x) => x.id === item.id);
  if (here) return { id: here.id, title: here.title, type: here.type, enc: here.sealed ? here.enc || 1 : 0, body: here.body };
  const n = await call(`notebook/trash/note?id=${encodeURIComponent(item.id)}`);
  return n.enc ? openTrashNote(n) : n;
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
      notebook.folders.push({ id: rec.id, name: rec.name, parent, set: rec.set ?? {}, lock: rec.lock ?? null, link: rec.link ?? null, order: rec.order ?? null, recs: rec.recs ?? [], dirty: false }); keepFolder(notebook.folders.at(-1));
      relocking(() => {
      for (const c of notebook.folders) if (rec.folders.includes(c.id) && (c.parent ?? null) === parent) { c.parent = rec.id; keepFolder(c); }
      for (const n of notebook.notes) if (rec.notes.includes(n.id) && (n.folder ?? null) === parent) { touchNote(n); n.folder = rec.id; keep(n); }
      });
      localStorage.setItem(TRASH_FOLDERS, JSON.stringify(localTrash().filter((x) => x.id !== rec.id)));
    } else {
      const n = notebook.notes.find((x) => x.id === item.id && x.gone); if (!n) return;
      touchNote(n);
      Object.assign(n, { gone: false, folder: n.folder && notebook.folders.some((f) => f.id === n.folder) ? n.folder : null }); delete n.deleted; keep(n);
    }
    return;
  }
  const here = item.kind === "folder" ? null : waitsHere().find((x) => x.id === item.id);
  if (here) { Object.assign(here, { gone: false, stuck: undefined, unsent: undefined }); delete here.deleted; keep(here); return syncNotebook(); }
  await call("notebook/trash/restore", { method: "POST", body: { id: item.id, kind: item.kind, from: page } });
  await syncNotebook();
}
export async function forgetTrash(item) {
  if (noServer()) {
    const going = new Set(notebook.notes.filter((x) => x.gone && (item === "all" || (item.kind !== "folder" && x.id === item.id))).map((x) => x.id));
    if (going.size) dropVersions((id) => going.has(id));
    if (item === "all") { for (const n of notebook.notes.filter((x) => x.gone)) db.remove("notes", n.id).catch(noted("Something deleted couldn't be cleared from this device")); notebook.notes = notebook.notes.filter((x) => !x.gone); localStorage.removeItem(TRASH_FOLDERS); return; }
    if (item.kind === "folder") localStorage.setItem(TRASH_FOLDERS, JSON.stringify(localTrash().filter((x) => x.id !== item.id)));
    else { notebook.notes = notebook.notes.filter((x) => x.id !== item.id); db.remove("notes", item.id).catch(noted("Something deleted couldn't be cleared from this device")); }
    return;
  }
  for (const n of waitsHere()) if (item === "all" || (item.kind !== "folder" && item.id === n.id)) { n.forget = true; await sendNote(n); }
  await call("notebook/trash/empty", { method: "POST", body: item === "all" ? { all: true, from: page } : { id: item.id, kind: item.kind, from: page } });
}
