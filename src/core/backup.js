// A backup of every note, folder and picture in one file (Settings > Backup), and putting one back. Made from this
// device's copy of the notes, so it works without a server too.
//
// What a backup holds (backup: 2): folders with the folder they're in, their place and their settings, so a restore
// gives back the same tree (best-practice audit BP-2: every folder came back at the top, and same-named folders became
// one); notes with their own settings. A note this device can't read now is never put in empty: a note not kept on
// this device that the server can't give now, or a locked one, is left out and counted, so the person knows (BP-3).
import { notebook, ensureNotebook, liveNotes, pictureBlob, putPicture, addNote, editNote, noteById, saveFolder, syncNotebook, isShut } from "../stores/notebook.js";
import { pictureIds } from "../lib/notebook.js";
import { cleanFolderSet, cleanNoteSet } from "../lib/settings.js";
import { noServer } from "./server.js";
import { vault } from "./vault.js";
import { needKey } from "./locks.js";

const FIELDS = ["id", "title", "body", "type", "folder", "pinned", "at", "created", "set", "lock"];
const dataBlob = (d) => { const [head, b64] = d.split(","); const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); return new Blob([bytes], { type: head.slice(5).split(";")[0] }); };
const asData = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsDataURL(blob); });

// { data (the file's contents), notes, unread (not on this device and not to be had from the server now), locked, missed (pictures) }
export async function makeBackup({ unlock = needKey } = {}) {
  await ensureNotebook();
  // the notes this device doesn't keep are read from the server first, as opening them would
  if (!noServer()) await syncNotebook().catch(() => {});
  // encrypted notes waiting for the key: the password once, so they can be in it
  if (notebook.vault && !vault.key && liveNotes().some((n) => n.sealed && (n.enc === 1 || n.rest))) await unlock("Some of your notes are encrypted. Unlock them, so the backup has them too.").catch(() => false);
  const all = liveNotes();
  const unread = all.filter((n) => n.thin && !n.link);
  const locked = all.filter((n) => !(n.thin && !n.link) && (n.sealed || isShut(n)));
  const skip = new Set([...unread, ...locked]);
  const notes = all.filter((n) => !skip.has(n)).map((n) => Object.fromEntries(FIELDS.map((k) => [k, n[k] ?? null])));
  const pictures = {};
  let missed = 0;
  // (the picture itself, never fetched back from its page address: the page may not read blob: addresses, S-4)
  for (const id of new Set(notes.flatMap((n) => pictureIds(n.body)))) {
    try { const blob = await pictureBlob(id); if (!blob) throw new Error("gone"); pictures[id] = await asData(blob); } catch { missed++; }
  }
  const folders = notebook.folders.filter((f) => !f.gone).map((f) => ({ id: f.id, name: f.name, parent: f.parent ?? null, order: Number.isFinite(f.order) ? f.order : null, set: f.set ?? {}, lock: f.lock ?? null }));
  const data = JSON.stringify({ app: "notes", backup: 2, made: new Date().toISOString(), folders, notes, pictures });
  return { data, notes: notes.length, unread: unread.length, locked: locked.length, missed };
}

// Puts a backup back: its folders in their tree (a folder already here with the same name in the same place is used
// as it is), then its notes as new notes next to the ones here, so nothing here is changed or lost. A note already
// here, word for word, is left out. { added, same }
export async function putBack(b) {
  if (b?.app !== "notes" || !Array.isArray(b.notes)) throw new Error("not a backup");
  await ensureNotebook();
  const list = (Array.isArray(b.folders) ? b.folders : []).filter((f) => typeof f?.name === "string" && f.name.trim() && typeof f.id === "string");
  const byId = new Map(list.map((f) => [f.id, f]));
  const depth = (f) => { let d = 0; for (let p = f.parent, i = 0; p && byId.has(p) && i < 20; p = byId.get(p).parent, i++) d++; return d; };
  const folderOf = new Map();
  for (const f of [...list].sort((a, z) => depth(a) - depth(z))) {
    const name = f.name.trim().slice(0, 80), parent = f.parent ? folderOf.get(f.parent) ?? null : null;
    const same = notebook.folders.find((x) => !x.gone && x.name.toLowerCase() === name.toLowerCase() && (x.parent ?? null) === parent);
    if (same) { folderOf.set(f.id, same.id); continue; }
    const set = cleanFolderSet(f.set ?? {});
    if (set.lock === "own" && typeof f.lock !== "string") delete set.lock; // (a lock without its record can't be opened)
    folderOf.set(f.id, saveFolder(name, undefined, { parent, set, ...(Number.isFinite(f.order) ? { order: f.order } : {}), ...(set.lock === "own" ? { lock: f.lock } : {}) }));
  }
  // (read from the file itself, never fetched: the page may not fetch data: addresses, and one picture that can't be
  // read never stops the rest from coming back, S-5)
  let badPictures = 0;
  for (const [id, data] of Object.entries(b.pictures ?? {})) {
    if (!/^[0-9a-f-]{36}$/.test(id) || typeof data !== "string" || !/^data:image\/(png|jpeg|gif|webp);base64,/.test(data)) continue;
    try { await putPicture(id, dataBlob(data)); } catch { badPictures++; }
  }
  const here = new Map(liveNotes().map((n) => [`${n.title ?? ""}\n${n.body}`, n.id]));
  const newId = new Map(); // the backup's note ids → the notes here, so links between notes still lead somewhere (S-11)
  let added = 0, same = 0;
  for (const n of b.notes) {
    if (!n || typeof n.body !== "string") continue;
    const k = `${n.title ?? ""}\n${n.body}`;
    if (here.has(k)) { same++; if (typeof n.id === "string") newId.set(n.id, here.get(k)); continue; }
    const set = cleanNoteSet(n.set ?? {});
    if (set.lock === "own" && typeof n.lock !== "string") delete set.lock;
    const id = addNote({ title: n.title ?? "", body: n.body, type: n.type === "plain" ? "plain" : "rich", folder: folderOf.get(n.folder) ?? null, pinned: n.pinned,
      at: Number(n.at) || Date.now(), created: Number(n.created) || Number(n.at) || Date.now(), set, lock: set.lock === "own" ? n.lock : null });
    if (typeof n.id === "string") newId.set(n.id, id);
    added++;
  }
  for (const id of new Set(newId.values())) {
    const n = noteById(id);
    if (!n || !/#note=/.test(n.body)) continue;
    const body = n.body.replace(/#note=([0-9a-f-]{36})/gi, (m, old) => (newId.has(old) ? `#note=${newId.get(old)}` : m));
    if (body !== n.body) editNote(id, { body }, { touch: false });
  }
  return { added, same, badPictures };
}

// (R, decision 18) Every note as a Markdown file, in a .zip with the folders as folders: files any app can read, not a
// backup to put back. Pictures go in a "pictures" folder beside them, and links between notes lead to the other file.
// Books (their own files) and notes this device can't read now are left out and counted, as in a backup.
// { blob, notes, unread, locked, books, missed }
const SAFE = (s, max = 80) => String(s ?? "").replace(/\p{Cc}+/gu, " ").replace(/[/\\:*?"<>|]+/g, " ").replace(/\s+/g, " ").replace(/^[.\s]+|[.\s]+$/g, "").slice(0, max).trim();
export async function exportMarkdown({ unlock = needKey } = {}) {
  await ensureNotebook();
  if (!noServer()) await syncNotebook().catch(() => {});
  if (notebook.vault && !vault.key && liveNotes().some((n) => n.sealed && (n.enc === 1 || n.rest))) await unlock("Some of your notes are encrypted. Unlock them, so the export has them too.").catch(() => false);
  const [{ default: JSZip }, { htmlToMarkdown, isHtml }] = await Promise.all([import("jszip"), import("../lib/noteFormat.js")]);
  const all = liveNotes();
  const books = all.filter((n) => n.type === "book");
  const unread = all.filter((n) => n.type !== "book" && n.thin && !n.link);
  const locked = all.filter((n) => n.type !== "book" && !(n.thin && !n.link) && (n.sealed || isShut(n)));
  const skip = new Set([...books, ...unread, ...locked]);
  const notes = all.filter((n) => !skip.has(n));
  // each folder's path, its name made safe for a file system, and two same-named folders side by side kept apart
  const folders = notebook.folders.filter((f) => !f.gone), byId = new Map(folders.map((f) => [f.id, f]));
  const dirOf = new Map(), taken = new Map();
  const unique = (dir, name, ext = "") => {
    const used = taken.get(dir) ?? new Set(); taken.set(dir, used);
    let out = name, i = 2;
    while (used.has((out + ext).toLowerCase())) out = `${name} (${i++})`;
    used.add((out + ext).toLowerCase());
    return out + ext;
  };
  const dir = (id, depth = 0) => {
    if (!id || !byId.has(id) || depth > 20) return "";
    if (dirOf.has(id)) return dirOf.get(id);
    const f = byId.get(id), up = dir(f.parent ?? null, depth + 1);
    const d = up + unique(up, SAFE(f.name) || "Folder") + "/";
    dirOf.set(id, d);
    return d;
  };
  const pathOf = new Map();
  for (const n of notes) { const d = dir(n.folder); pathOf.set(n.id, d + unique(d, SAFE(n.title, 100) || "Untitled", ".md")); }
  const zip = new JSZip();
  // (the file's way back to the top, for its pictures and links: "../" for each folder it's in)
  // (the way from one file to another: up out of the folders they don't share, then down; each part spelt for a link)
  const enc = (parts) => parts.map(encodeURIComponent).join("/");
  const relTo = (from, to) => {
    const a = from.split("/").slice(0, -1), z = to.split("/");
    let i = 0; while (i < a.length && i < z.length - 1 && a[i] === z[i]) i++;
    return "../".repeat(a.length - i) + enc(z.slice(i));
  };
  const pics = new Map();
  let missed = 0;
  for (const id of new Set(notes.flatMap((n) => pictureIds(n.body)))) {
    try {
      const blob = await pictureBlob(id); if (!blob) throw new Error("gone");
      const ext = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" }[blob.type] ?? "png";
      zip.file(`pictures/${id}.${ext}`, blob); pics.set(id, `pictures/${id}.${ext}`);
    } catch { missed++; }
  }
  for (const n of notes) {
    const p = pathOf.get(n.id);
    let md = n.type === "rich" && isHtml(n.body) ? htmlToMarkdown(n.body) : String(n.body ?? "");
    md = md.replace(/note-image:([0-9a-f-]{36})/g, (m, id) => (pics.has(id) ? relTo(p, pics.get(id)) : m))
      .replace(/\(#note=([0-9a-f-]{36})\)/gi, (m, id) => (pathOf.has(id) ? `(${relTo(p, pathOf.get(id))})` : m));
    const title = String(n.title ?? "").trim();
    zip.file(p, (title ? `# ${title}\n\n` : "") + md.replace(/\s+$/, "") + "\n", { date: new Date(Number(n.at) || Date.now()) });
  }
  const blob = await zip.generateAsync({ type: "blob", mimeType: "application/zip", compression: "DEFLATE" });
  return { blob, notes: notes.length, unread: unread.length, locked: locked.length, books: books.length, missed };
}
