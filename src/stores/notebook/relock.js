// After a lock, a password or encryption changed: what the server keeps (versions, deleted notes, files) is locked the new
// way too.
import { toRaw } from "vue";
import { call, noServer } from "../../core/server.js";
import { pictureIds } from "../../lib/notebook.js";
import { bookIds, bookOf } from "../../lib/books.js";
import { vault, sealWith, openNotesText, allKeys, saltOf } from "../../core/vault.js";
import { notebook, page, mark, noted, noteById } from "./state.js";
import { saveVault } from "./settings.js";
import { askedOff, formOf, unsealed, encOf, atRest, relocked } from "./locked.js";
import { db, keep, writes } from "./keep.js";
import { keepFolder } from "./folders.js";
import { versionWords, relockHere } from "./versions.js";
import { owe, giveFiles, hasForms, lacking } from "./files.js";
import { sendPicture } from "./pictures.js";
import { bookState, giveBook } from "./books.js";
import { later, setAgain } from "./sync.js";
import { blocked } from "./waits.js";

// (security audit M-7) Notes that were in Recently deleted when encryption was turned on wait there as they were: the
// device with the key encrypts them where they wait (their pictures too), once a visit, and again after a change of
// lock or encryption. Their readable versions go with it (server/notebook.js).
let trashSealed = false, trashDone = false;
export const setTrashSealed = (v) => (trashSealed = v);
export async function sealTrash() {
  if (trashSealed || askedOff() || !(await allKeys(notebook.vault)).length || noServer() || !notebook.caps.includes("trash-seal")) return;
  trashSealed = true; trashDone = false;
  const { notes = [] } = await call("notebook/trash");
  for (const n of notes) {
    const folder = notebook.folders.some((f) => f.id === n.folder && !f.gone) ? n.folder : null;
    const here = !n.folder || !!folder, want = formOf({ id: n.id, folder, set: n.set ?? {}, lock: n.set?.lock === "own" ? n.lock ?? null : null });
    // (one locked with the notes' key or a password of its own, and its folder's lock or encryption is another one now:
    // locked again that way, or readable again. Not when its folder is gone: it comes back as it went, M-6, N-65, N-71)
    if (n.enc) {
      const same = n.enc === want.enc && (n.enc === 1 || saltOf(n.lock) === saltOf(want.rec));
      if ((n.enc === 2 && same) || (want.enc && !want.key) || (!here && want.enc !== n.enc && notebook.vault && !notebook.off)) continue;
      if (!here && n.enc === 2) continue;
      const cipher = n.cipher ?? (await call(`notebook/trash/note?id=${encodeURIComponent(n.id)}`).catch(() => null))?.cipher;
      const got = cipher ? await unsealed({ id: n.id, enc: n.enc, cipher, folder, set: n.set ?? {}, lock: n.lock ?? null }) : null;
      if (!got || (same && !got.old)) continue;
      const name = n.folderNameEnc && n.folderName ? await openNotesText(notebook.vault, n.folderName).catch(() => null) : null;
      const text = JSON.stringify({ t: got.title, b: got.body }), body = want.key ? await sealWith(want.key, text, n.id) : got.body;
      const folderName = name ? { folderName: vault.key && notebook.vault && !notebook.off ? await sealWith(vault.key, name.text) : name.text } : {};
      if (!notebook.caps.includes("relock")) { if (n.enc === 1 && want.enc === 1) await call("notebook/trash/seal", { method: "POST", body: { id: n.id, body, rekey: true, ...folderName, from: page } }); continue; }
      await relockVersions(n.id, want);
      owe([...pictureIds(got.body), ...bookIds(got.body)], want);
      await giveFiles(await call("notebook/trash/seal", { method: "POST", body: { id: n.id, relock: true, enc: want.enc, lock: want.rec, title: got.title, body, pictures: pictureIds(got.body), books: bookIds(got.body), ...folderName, from: page } }), want, bookOf(got.body));
      continue;
    }
    if (want.enc !== 1 || !vault.key) continue;
    const { title = "", body = "" } = await call(`notebook/trash/note?id=${encodeURIComponent(n.id)}`), pics = pictureIds(body);
    if (!hasForms()) for (const id of pics) await sendPicture(id, want);
    const name = n.folderName && !n.folderNameEnc && notebook.caps.includes("folder-names") ? await sealWith(vault.key, n.folderName) : undefined;
    await relockVersions(n.id, want); // (its versions too, before the readable ones go: review of hard1)
    await giveFiles(await call("notebook/trash/seal", { method: "POST", body: { id: n.id, body: await sealWith(vault.key, JSON.stringify({ t: title, b: body }), n.id), pictures: pics, ...(name ? { folderName: name } : {}), from: page } }), want, bookOf(body));
  }
  trashDone = true;
}
// ---- (security audit M-6) a new key for the notes, after the Notes password changed ----
// Everything locked with the notes' key goes to the server again with the new one: the notes kept here (sent again),
// encrypted folders' names, their pictures, and Recently deleted. Notes not kept here, and anything another device
// sends later with the earlier key, are found as they're read (unsealed: old) and sent again the same way. Nothing is
// lost if it stops halfway: the earlier keys stay in the vault's record, so every copy opens with one of them; the
// mark below (with the key's generation) starts the pass again at the next start, and the notes it marked stay marked
// (kept on this device as waiting to be sent). Older versions keep the key they had (they open with the earlier key).
const REKEY = () => "notes:rekey:" + (db?.name ?? "");
export const markRekey = (gen) => mark(REKEY(), String(gen));
let rekeying = null;
export function resumeRekey() {
  const want = Number(localStorage.getItem(REKEY()) ?? NaN);
  if (!Number.isFinite(want) || !vault.key || !notebook.vault || rekeying) return rekeying;
  // (the new record never reached the server: nothing to do, the old key is still the key)
  if ((notebook.vault.gen ?? 0) < want) { if (!noServer()) localStorage.removeItem(REKEY()); return null; }
  return (rekeying = rekeyNotes().catch(noted("The notes couldn't all be locked with the new key yet (tried again later)")).finally(() => { rekeying = null; }));
}
async function rekeyNotes() {
  let n0 = 0;
  for (const n of notebook.notes) if (!n.gone && !n.sealed && !n.thin && !n.link && n.rev && encOf(n) === 1) { if (!hasForms()) n.redo = true; if (!n.dirty) { n.dirty = true; n0++; } keep(n); } // (redo: its files too; a newer server asks for them)
  for (const n of notebook.notes) if (!n.gone && !n.sealed && atRest(n)) keep(n); // (locked here again with the new key)
  for (const f of notebook.folders) if (!f.gone && f.enc && !f.sealedName && !f.dirty) { f.dirty = true; keepFolder(f); n0++; }
  trashSealed = false;
  await writes;
  if (n0) { notebook.state = "saving"; later(100); }
  if (noServer()) { localStorage.removeItem(REKEY()); return; }
  // versions too, of the notes and of Recently deleted's (review of hard1: the earlier keys go in time, the history stays)
  const ids = notebook.notes.filter((n) => !n.gone && !n.link && n.rev && encOf(n) === 1).map((n) => n.id);
  if (notebook.caps.includes("version-seal")) for (const t of (await call("notebook/trash").catch(() => null))?.notes ?? []) if (t.enc === 1) ids.push(t.id);
  for (const id of ids) await sealVersions(id);
  // (the pass is done: the notes it marked are kept as waiting to be sent; a stop before here starts it again)
  localStorage.removeItem(REKEY());
}
// (review of hard1, N-65, N-70, N-71) A note's versions on the server, kept there the way the note is now (f: formOf):
// before the note itself goes encrypted, so turning encryption on keeps its history, and after its lock changed. One that
// none of the keys here opens stays as it is, with the record of its password. Done again, it changes nothing.
export const canRelock = () => notebook.caps.includes("relock");
export async function relockVersions(id, f) {
  if (noServer() || (f.enc && !f.key) || !(canRelock() || (f.enc === 1 && notebook.caps.includes("version-seal")))) return;
  const gone = (e) => { if (e.status === 404) return null; throw e; };
  for (const v of (await call(`notebook/versions?id=${id}`).catch(gone))?.versions ?? []) {
    if ((!f.enc && !v.enc) || (v.enc === 2 && (!canRelock() || (f.enc === 2 && saltOf(v.lock) === saltOf(f.rec))))) continue;
    const got = await call(`notebook/version?id=${id}&at=${v.at}`).catch(gone);
    if (!got) continue;
    const words = got.enc ? await versionWords({ id, enc: got.enc, cipher: got.body, folder: null, set: {} }) : { title: got.title ?? "", body: got.body ?? "" };
    if (!words || (got.enc === 1 && f.enc === 1 && !("old" in words && words.old))) continue;
    const body = f.key ? await sealWith(f.key, JSON.stringify({ t: words.title, b: words.body }), id) : words.body;
    owe([...pictureIds(words.body), ...bookIds(words.body)], f);
    await giveFiles(await call("notebook/version/seal", { method: "POST", body: { id, at: v.at, body, ...(canRelock() ? { relock: true, enc: f.enc, lock: f.rec, title: words.title, pictures: pictureIds(words.body), books: bookIds(words.body) } : {}), from: page } }), f, bookOf(words.body));
  }
}
export const notesForm = () => ({ enc: 1, key: vault.key, rec: null, tag: "1" });
export const sealVersions = (id) => relockVersions(id, notesForm());
// A note that went to the server under another lock than before (redo): its versions follow.
// Each opens with the keys it had until it's done (so do its files: giveFiles), and the mark stays on the note, so a stop halfway is
// finished at the next start.
const redone = new Set(); // (on a server that can't keep them another way: once a visit)
export async function relockRest() {
  if (noServer()) return;
  for (const n of notebook.notes.filter((x) => x.redo && !x.dirty && !x.gone && !x.sealed && !x.thin && !x.link && x.rev && (canRelock() || !redone.has(x.id)))) {
    const f = formOf(n);
    if (f.enc && !f.key) continue;
    await relockVersions(n.id, f);
    // (a newer server says which of them it still lacks. One that can't be had here yet, as it's only there under a lock that
    // isn't open here: it goes once that password is given, giveNeeds)
    const give = async (id, send) => { const k = `${id} ${f.tag}`; if ((!hasForms() || lacking.has(k)) && (await send())) lacking.delete(k); };
    for (const id of pictureIds(n.body)) await give(id, () => sendPicture(id, f));
    const book = bookOf(n.body);
    if (book && book.file in bookState.sending) continue; // (on its way now: the notes don't wait for it, sendBook)
    if (book) await give(book.file, () => giveBook(book, f));
    if (!canRelock()) { redone.add(n.id); continue; }
    if (!n.dirty && formOf(n).tag === f.tag) { delete n.redo; keep(n); }
  }
}
// (had: it was on the server before. A note kept by an earlier version of Notes doesn't say how it was locked there: taken as
// changed, so its history and files are looked at once)
export const formNow = (n, tag, had) => { if (had && n.form !== tag) n.redo = true; n.form = tag; };
// ---- turning the Notes password off (N-65) ----
// Everything goes back to the server readable while the key is still there, and only then does the vault's record go. The
// record says it's going off (off), so it can stop anywhere: this device, or another that has the key, finishes it at its
// next sync, and until then the password still opens what is left.
export async function finishOff() {
  if (!notebook.off || !vault.key) return !notebook.vault;
  const left = (x) => !x.gone && !x.link && !x.dirty && !x.sealed && !x.thin && x.enc === 1;
  if (notebook.notes.some(left) || notebook.folders.some((f) => !f.gone && !f.dirty && !f.sealedName && f.enc)) relocked(left);
  await writes;
  if (notebook.state === "failed") return false;
  if (!noServer()) {
    if (notebook.notes.some((n) => !n.gone && !n.link && !n.stuck && (n.rest || (n.dirty && !blocked.has(n.id)) || (n.redo && !n.sealed))) || notebook.folders.some((f) => !f.gone && (f.enc || (f.dirty && !f.stuck)))) return false;
    if (!trashDone) return false; // (what no key here opens stays locked, and the server keeps the record of its password)
  } else { if (notebook.notes.some((n) => n.rest)) return false; await relockHere(); }
  await saveVault(null, notebook.vault.check);
  return true;
}

// Notes the server has readable though their folder or they themselves are locked by now: two devices changed both at the same
// time, and each took it for the other's. Seen so at two syncs (another device may be sending them just now), they go again,
// locked, from a device that has the key
let bare = new Map(); // (note id → the rev it was seen so at)
export async function lockBare() {
  if (askedOff()) return;
  const now = new Map();
  for (const n of toRaw(notebook.notes)) if (n.form === "0" && n.rev && !n.dirty && !n.gone && !n.sealed && !n.thin && !n.link && encOf(n) && formOf(n).key) now.set(n.id, n.rev);
  const left = [...now].filter(([id, rev]) => bare.get(id) === rev).map(([id]) => noteById(id));
  bare = now;
  for (const n of left) { Object.assign(n, { dirty: true, redo: true }); keep(n); }
  if (left.length) setAgain(true); else if (now.size) later(5000);
}
