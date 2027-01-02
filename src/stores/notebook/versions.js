// Version history: a note's earlier versions.
import { toRaw } from "vue";
import { call, noServer } from "../../core/server.js";
import { TYPED } from "../../core/notebookDb.js";
import { nameOf, pictureIds } from "../../lib/notebook.js";
import { vault, sealWith, ownKeys, saltOf, recOf } from "../../core/vault.js";
import { noted, notebook, noteById, copyOf } from "./state.js";
import { formOf, atRest, unsealed, newWords } from "./locked.js";
import { writes, db, handIn, setWrites } from "./keep.js";
import { aside } from "./windows.js";
import { editNote } from "./edit.js";
import { syncNotebook } from "./sync.js";
import { push } from "./push.js";

// ---- (R, Round B) Version history: a note's earlier versions. With a server it keeps them (one per sitting, the note as
// it was before a save that comes a sitting later: server/notebook.js); on a phone's own account this device does the
// same. A locked note's versions are read here with its key, as the note is.
export const SESSION = 10 * 60_000;
const KEEP_HERE = 30;
export function keepVersionHere(n) {
  if (!n.created || Date.now() - (n.at ?? 0) < SESSION || (!n.title?.trim() && !String(n.body ?? "").trim())) return;
  const v = { id: `${n.id}:${n.at}`, note: n.id, at: n.at, by: n.by?.edited ?? null, title: n.title ?? "", body: n.body ?? "", type: n.type, enc: 0, size: String(n.body ?? "").length }, f = versionForm(n);
  setWrites(writes.then(async () => {
    await db.put("versions", await lockVersion(v, f));
    const mine = (await db.all("versions")).filter((x) => x.note === n.id).sort((a, z) => z.at - a.at);
    for (const x of mine.slice(KEEP_HERE)) await db.remove("versions", x.id);
  }).catch(noted("A version of a note couldn't be kept on this device")));
}
// How this device keeps a note's earlier versions: as the note itself, so one with a password of its own (or kept locked
// here: atRest) has no readable version either
function versionForm(n) {
  if (n.sealed) return n.rest ? { enc: 1, key: vault.key } : { enc: n.enc ?? 0, rec: n.rec, key: n.enc === 2 ? ownKeys().find((k) => recOf(k) && saltOf(recOf(k)) === saltOf(n.rec)) ?? null : vault.key };
  const f = formOf(n);
  return f.enc === 2 ? f : atRest(n) ? { enc: 1, key: vault.key } : { enc: 0, key: null };
}
// (pics: what it shows, which can't be read from it any more: dropPictures)
const lockVersion = async (v, f) => (f.enc && f.key ? { ...v, title: "", body: await sealWith(f.key, JSON.stringify({ t: v.title, b: v.body }), v.note), enc: f.enc, lock: f.enc === 2 ? f.rec : null, pics: pictureIds(v.body) } : { ...v, enc: 0, lock: null });
// A lock changed, or its password was given: the versions kept here follow (with a server they are there: relockVersions)
export function relockHere() {
  if (!db || !noServer()) return writes;
  return (setWrites(writes.then(async () => {
    const notes = new Map(toRaw(notebook.notes).map((n) => [n.id, n]));
    for (const v of await db.all("versions")) {
      const n = v.id.startsWith(TYPED) ? null : notes.get(v.note), f = n && versionForm(n);
      if (!f || (f.enc && !f.key) || ((v.enc ?? 0) === f.enc && (f.enc !== 2 || saltOf(v.lock) === saltOf(f.rec)))) continue;
      const got = v.enc ? await unsealed({ id: v.note, enc: v.enc, cipher: v.body, folder: null, set: {} }) : v;
      if (got) await db.put("versions", await lockVersion({ ...v, title: got.title ?? "", body: got.body ?? "" }, f));
    }
  }).catch(noted("A note's earlier versions couldn't be locked as the note is"))));
}
// A note gone for good from a device without a server: its versions go with it
export const dropVersions = (gone) => { setWrites(writes.then(async () => { for (const v of await db.all("versions")) if (!v.id.startsWith(TYPED) && gone(v.note)) await db.remove("versions", v.id); }).catch(noted("Something deleted couldn't be cleared from this device"))); return writes; };
export async function versionList(n) {
  if (noServer()) return (await db.all("versions").catch(() => [])).filter((x) => x.note === n.id).sort((a, z) => z.at - a.at).map(({ body, ...v }) => v);
  if (n.dirty) await push().catch(() => {});
  return (await call(`notebook/versions?id=${n.id}`)).versions ?? [];
}
// A version's words. One from a list the server had to make again (its own was lost) may say the other kind of lock: the
// server can't tell them apart, so both are tried.
export const versionWords = async (v) => (await unsealed(v)) ?? (await unsealed({ ...v, enc: v.enc === 2 ? 1 : 2 }));
// One version with its words: { title, body, type } or { shut: true } when this device has no key for it
export async function versionOf(n, at) {
  const v = noServer() ? await db.get("versions", `${n.id}:${at}`) : await call(`notebook/version?id=${n.id}&at=${at}`);
  if (!v) throw new Error("gone");
  if (!v.enc) return { title: v.title ?? "", body: v.body ?? "", type: v.type ?? n.type, at: v.at, by: v.by };
  const open = await versionWords({ ...n, enc: v.enc, cipher: v.body, body: v.body });
  return open ? { ...open, type: v.type ?? n.type, at: v.at, by: v.by } : { shut: true, at: v.at, by: v.by, type: v.type, enc: v.enc, rec: v.lock ?? null, id: n.id, cipher: v.body };
}
// Back to an earlier version: it becomes the note's words (what was there becomes a version itself, as any change).
// With a server the versions are there, so words it doesn't have yet go first; false: they couldn't, and nothing changes
// (put over them, they'd be in no version). Ones it never takes (too long) go in a note of their own beside it.
export async function restoreVersion(n, v) {
  handIn();
  const unsent = () => n.dirty && !n.link && newWords(n);
  for (let k = 0; k < 3 && !noServer() && unsent() && !n.stuck; k++) { await syncNotebook(); handIn(); }
  if (!noteById(n.id) || n.sealed) return false;
  if (!noServer() && unsent()) {
    if (!n.stuck) return false;
    aside(n, { ...copyOf(n), title: `${nameOf(n)} (before going back)`.slice(0, 200), pinned: false }, { at: n.at });
  }
  if (noServer()) keepVersionHere({ ...n, at: Math.min(n.at, Date.now() - SESSION - 1) });
  else n.keepWas = true;
  // (a linked note's versions are only its name's: its words are in its file, which stays as it is)
  editNote(n.id, { title: v.title, ...(n.link ? {} : { body: v.body }), ...(v.type && v.type !== n.type ? { type: v.type } : {}) });
  return true;
}
