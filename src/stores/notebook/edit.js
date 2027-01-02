// Making, changing, deleting and bringing back notes.
import { deviceName } from "../../core/device.js";
import { noServer } from "../../core/server.js";
import { byEdited, pictureIds } from "../../lib/notebook.js";
import { bookIds } from "../../lib/books.js";
import { effective } from "../../lib/settings.js";
import { sealWith, ownKeys, saltOf, recOf } from "../../core/vault.js";
import { noteById, sameVal, notebook, plain, noted } from "./state.js";
import { formOf, held } from "./locked.js";
import { changed, handIn } from "./keep.js";
import { touchNote } from "./windows.js";
import { deleteFolder, saveFolder } from "./folders.js";
import { keepVersionHere } from "./versions.js";
import { forgetGone } from "./trash.js";

// ---- changing ----
export function editNote(id, patch, { touch = true } = {}) {
  const n = noteById(id);
  if (!n || (n.thin && !n.link) || n.sealed || Object.keys(patch).every((k) => sameVal(n[k], patch[k]))) return;
  if (noServer() && ("body" in patch || "title" in patch)) keepVersionHere(n);
  // a linked note's words go to its file (src/core/linked.js), not to the server
  // (thin: its file hasn't been read into it, so what's on the page isn't the file's text and never goes over it)
  if (n.link && n.thin && "body" in patch) { const { body: _, ...rest } = patch; patch = rest; if (!Object.keys(patch).length) return; }
  if (n.link && "body" in patch) { n.body = patch.body; dispatchEvent(new CustomEvent("notes:linked-edit", { detail: n.id })); delete patch.body; if (!Object.keys(patch).length) return; }
  touchNote(n);
  if ("folder" in patch || "set" in patch) delete n.stay; // (moved or set by the person here: that counts)
  Object.assign(n, patch, { dirty: true }, touch ? { at: Date.now(), by: { made: n.by?.made ?? null, edited: deviceName } } : {});
  changed(n);
}
export function newNote({ type = null, folder = null } = {}) {
  type ??= effective("type", { folder, folders: notebook.folders, account: notebook.settings }).value;
  const n = { id: crypto.randomUUID(), title: "", body: "", type, folder, pinned: false, set: {}, at: Date.now(), created: Date.now(), by: { made: deviceName, edited: deviceName }, rev: 0, base: null, dirty: false };
  notebook.notes.push(n); // kept once something is written in it
  return n.id;
}
// No title and no words, as far as can be told here: a locked note, one whose words aren't on this device and a linked one
// look empty too and aren't (a locked note went to Recently deleted when its tab was left).
export const wordless = (n) => !n.sealed && !n.thin && !n.link && !n.title?.trim() && !n.body?.trim();
// A new note nothing was written in yet: only on the page, neither kept on this device nor sent.
export const unwritten = (n) => !!n && !n.rev && !n.dirty && wordless(n);
// A note left without a word in it was never one.
export function dropEmpty(id) {
  handIn();
  const n = noteById(id);
  if (n && wordless(n)) deleteNote(id);
}
export function deleteNote(id) {
  const n = noteById(id);
  if (!n) return;
  if (!n.rev && !n.dirty) { notebook.notes = notebook.notes.filter((x) => x !== n); return; }
  // without a server there is nobody to tell: the note stays here, deleted, for Recently deleted (30 days)
  touchNote(n);
  // (unsent: written in here and locked before it was sent: those words go first, unsentWords)
  Object.assign(n, { gone: true, dirty: true, deleted: Date.now() }, n.dirty && n.sealed ? { unsent: true } : {});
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
// A note as it is, for the Undo of its deletion. One with a password of its own goes with its locked copy: after Notes locked
// again its words leave this copy too, and Undo brings the note back locked.
export const undos = new Set(); // (only held weakly: each goes with the pop-up that has its Undo)
export function forUndo(n) {
  const f = formOf(n), was = plain(n), t = n.title ?? "", b = n.body ?? "";
  if (n.sealed || n.link || f.enc !== 2 || !f.key) return was;
  Object.assign(was, { enc: 2, rec: f.rec });
  if (!held(n)) { delete was.cipher; sealWith(f.key, JSON.stringify({ t, b }), n.id).then((c) => { was.cipher = c; }).catch(noted("A deleted note couldn't be locked for its Undo")); }
  undos.add(new WeakRef(was));
  return was;
}
// Such a copy, without its words when its password isn't given now
export function shutCopy(was) {
  if (was.sealed || was.link || was.enc !== 2 || !was.cipher || ownKeys().some((k) => saltOf(recOf(k)) === saltOf(was.rec))) return was;
  return Object.assign(was, { sealed: true, unsent: true, pics: pictureIds(was.body), bks: bookIds(was.body), title: "", body: "", base: null });
}
export function undelete(n) {
  const have = notebook.notes.find((x) => x.id === n.id);
  // the server has let go of it: it goes there as a new one
  if (have) { touchNote(have); Object.assign(have, { gone: false, dirty: true }); delete have.deleted; changed(have); }
  else { const back = { ...shutCopy({ ...n }), gone: false, dirty: true, rev: 0, base: null }; notebook.notes.push(back); changed(notebook.notes.at(-1)); }
}
// A note put back or added from a file: a new note with these words, kept and sent like one written here.
export function addNote({ title = "", body = "", type = "plain", folder = null, pinned = false, at = Date.now(), created = at, link = null, set = {}, lock = null } = {}) {
  const id = newNote({ type, folder }), n = noteById(id);
  Object.assign(n, { title: String(title).slice(0, 200), body: String(body), pinned: !!pinned, at, created, dirty: true, set: { ...set }, ...(lock ? { lock } : {}) }, link ? { link, thin: true } : {});
  changed(n);
  return id;
}

export const liveNotes = () => notebook.notes.filter((n) => !n.gone).sort(byEdited);
