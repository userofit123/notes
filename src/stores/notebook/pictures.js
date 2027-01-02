// Pictures: added, shown, sent.
import { api, call, noServer, token } from "../../core/server.js";
import { PICTURE, pictureIds } from "../../lib/notebook.js";
import { sealFile, openAnyFile } from "../../core/vault.js";
import { toast } from "../notes.js";
import { notebook, noted } from "./state.js";
import { formOf } from "./locked.js";
import { db, ensureNotebook, keptHere } from "./keep.js";
import { editNote } from "./edit.js";
import { ownPicture, copiesIn, isPicture, begins, formIn, hasForms, sayForm, formName } from "./files.js";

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
let relocks = 0;
// …if it's known already: a print copy can't wait (null: not yet)
export const pictureNow = (id) => seen.get(id) ?? null;
// Locked again: the addresses of locked notes' pictures are freed, and asked for anew with the key.
export function freeLockedPictures() {
  relocks++;
  // (all but the ones an unlocked note shows: one taken out of a locked note before locking is in no note's words)
  const open = new Set(notebook.notes.filter((n) => !n.gone && !n.enc && !n.sealed).flatMap((n) => pictureIds(n.body)));
  for (const [id, url] of seen) if (!open.has(id)) { URL.revokeObjectURL(url); seen.delete(id); }
}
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
// A picture itself: from this device, else from the server (opened with its note's key when it's locked there, and
// kept here when a note kept here shows it). { blob, ownLocked } or null: can't be had now.
async function pictureBlobOf(id) {
  await ensureNotebook();
  let blob = (await ownPicture(id))?.blob;
  if (blob || noServer()) return blob ? { blob } : null;
  const shows = notebook.notes.filter((n) => !n.gone && !n.sealed && pictureIds(n.body).includes(id)), got = await pictureFrom(id, shows.length ? formOf(shows[0]).tag : null).catch(() => null);
  if (!got) return null;
  ({ blob } = got);
  if (got.key && (!shows.length || shows.some((n) => n.enc === 2))) return { blob, ownLocked: true }; // never kept here unlocked
  // kept here only when a note that's kept here shows it (sentLocked: the server's copy is locked already, S-9)
  if (notebook.notes.some((n) => !n.gone && keptHere(n) && pictureIds(n.body).includes(id))) db.put("pictures", { id, blob, at: Date.now(), sent: true, sentLocked: !!got.key }).catch(noted("A picture couldn't be kept on this device"));
  return { blob };
}
// The picture as a Blob (Settings > Backup reads it so: a page address can't be read back, S-4)
export async function pictureBlob(id) { return (await pictureBlobOf(id))?.blob ?? null; }
// A picture's address on this page: from this device, else from the server (and then kept here). null: can't be had now.
export async function pictureUrl(id) {
  if (seen.has(id)) return seen.get(id);
  const was = relocks, got = await pictureBlobOf(id);
  // (one with a password of its own, opened while Notes was locking again, isn't kept)
  if (!got || (got.ownLocked && was !== relocks)) return null;
  if (!seen.has(id)) seen.set(id, URL.createObjectURL(got.blob));
  return seen.get(id);
}
// A picture as the server has it. (With a time limit: one that never comes would hold up everything that waits to be sent.
// A page in the server's place, as a Wi-Fi's sign-in, is no picture: null, as with no answer.)
const pictureThere = (id, form = "") => fetch(api("notebook/picture?id=" + id + form), { cache: "no-store", headers: token() ? { authorization: "Bearer " + token() } : {}, signal: AbortSignal.timeout?.(180_000) }).then((r) => (/^text\/html/i.test(r.headers?.get?.("content-type") ?? "") ? null : r)).catch(() => null);
// A picture from the server, opened: { blob, key (what opened it; null: it was readable), v, form }. null: it isn't there, or
// nothing here opens it. tag: the lock of what shows it
async function pictureFrom(id, tag = null) {
  let res = await pictureThere(id, tag ? "&as=" + encodeURIComponent(tag) : "");
  if (!res) throw new TypeError("Failed to fetch");
  if (!res.ok) return null;
  for (const v of copiesIn(res)) {
    if (v) res = await pictureThere(id, "&v=" + v);
    if (!res) throw new TypeError("Failed to fetch");
    if (!res.ok) continue;
    const blob = await res.blob(), got = res.headers.get("content-type")?.startsWith("application/octet-stream") ? await openAnyFile(notebook.vault, blob) : { blob, key: null };
    if (got && isPicture(await begins(got.blob, 16))) return { ...got, ...formIn(res) };
  }
  return null;
}
const refused = new Set(); // pictures the server had no room for: asked again when Notes is next opened, not at every save
export async function sendPicture(id, f) {
  if (refused.has(id) || (f.enc && !f.key)) return;
  const p = await ownPicture(id);
  let blob = p?.blob;
  if (!blob || (!hasForms() && p.sent && p.sentLocked)) {
    const got = await pictureFrom(id, f.tag);
    if (!got && !blob) return;
    if (got && got.key === f.key) { if (got.form === "?") await sayForm("picture", id, got, f); return true; }
    blob ??= got.blob;
  }
  // a picture the server won't take (too many of them) must not hold back the words around it
  try { await call(`notebook/picture?id=${id}${formName(f)}`, { method: "POST", body: f.key ? await sealFile(f.key, blob) : blob }); }
  catch (e) {
    if (e.status === 409) return; // (the Notes password is another one now: told by the notebook, and asked for again then)
    if (e.status !== 413 && e.status !== 415) throw e;
    refused.add(id);
    if (!p) return;
    if (!p.refused) toast("A picture stays on this device only", { message: "Your notes have no room left for pictures on the server.", level: "warn" });
    await db.put("pictures", { ...p, sent: false, refused: true }).catch(noted("A picture couldn't be kept on this device"));
    return;
  }
  if (p) await db.put("pictures", { ...p, sent: true, refused: false, sentLocked: !!f.key }).catch(noted("A picture couldn't be kept on this device"));
  return true;
}
// A note's pictures, before the note itself goes: those the server never had (the rest it asks for, once it has the note)
export async function sendNewPictures(ids, f) {
  for (const id of ids) {
    const p = await db.get("pictures", id).catch(() => null);
    if (p ? !p.sent || (!hasForms() && f.key && !p.sentLocked) : !hasForms() && f.key) await sendPicture(id, f);
  }
}

// A build before 0.1.28 could write a picture's name as "undefined" when it was pasted into a note that had a copy of
// it. The copy's name was made from the picture's, the note's and the lock's, so it's found again that way.
let toMend = true; // (looked for once a visit, and again once a password is given)
export const setToMend = (v) => (toMend = v);
const mended = new Set(), BROKEN = PICTURE + "undefined";
export async function mendPictures() {
  if (!toMend) return;
  toMend = false;
  for (const n of notebook.notes.filter((x) => !x.gone && !x.sealed && !x.thin && !x.link && !mended.has(x.id) && x.body.includes(BROKEN))) {
    mended.add(n.id);
    const mine = new Set((await db.all("pictures").catch(() => [])).map((p) => p.id)), known = new Set([...mine, ...notebook.notes.flatMap((x) => (x.sealed ? x.pics ?? [] : pictureIds(x.body)))]), found = new Set();
    for (const id of known) for (const tag of new Set([formOf(n).tag, "0", "1"])) {
      const h = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${id}:${n.id}:${tag}`)))].map((x) => x.toString(16).padStart(2, "0")).join("");
      const name = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
      if (mine.has(name) || (await pictureThere(name))?.ok) found.add(name);
    }
    if (found.size === 1 && n.body.includes(BROKEN)) editNote(n.id, { body: n.body.replaceAll(BROKEN, PICTURE + [...found][0]) }, { touch: false });
  }
}
