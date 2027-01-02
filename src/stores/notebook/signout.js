// Before signing out: what waits here is sent first, and what stays waits locked (core/locks.js leave).
import { SPOOL, TYPED } from "../../core/notebookDb.js";
import { pictureIds } from "../../lib/notebook.js";
import { bookIds } from "../../lib/books.js";
import { vault, stopRemembering } from "../../core/vault.js";
import { notebook } from "./state.js";
import { encOf, keyOf } from "./locked.js";
import { ensureNotebook, handIn, waiting, keep, writes, db, putAtRest } from "./keep.js";
import { lastTyped, relockTyped } from "./typed.js";
import { needsRun } from "./files.js";
import { syncNotebook } from "./sync.js";

// ---- signing out (core/locks.js leave) ----
// What waits here is sent first, for as long as ms. Gives what is then still only on this device, or null: how many { notes,
// books, pictures }, lost: this browser keeps nothing, open: encrypted notes that can't be locked, as their key isn't here
export async function sendLast(ms = 10_000) {
  await ensureNotebook();
  handIn();
  for (const id of [...waiting.keys()]) { const n = notebook.notes.find((x) => x.id === id); if (n) keep(n); }
  let over = false;
  const sending = (async () => { for (let k = 0; k < 5 && !over && (k === 0 || (await onlyHere())); k++) { await syncNotebook(); await needsRun; if (notebook.away) break; } })();
  await Promise.race([sending, new Promise((ok) => setTimeout(ok, ms))]);
  over = true;
  return onlyHere();
}
async function onlyHere() {
  await writes;
  const [notes, folders, versions, pictures, books] = await Promise.all(["notes", "folders", "versions", "pictures", "books"].map((s) => db.all(s).catch(() => [])));
  const ids = new Set([...notes, ...notebook.notes].filter((n) => n.dirty && !n.gone).map((n) => n.id));
  for (const x of [...versions.filter((v) => v.id.startsWith(TYPED)), ...Object.values(lastTyped())]) ids.add(x.of);
  // (a picture pasted and taken out again is in no note, and isn't said)
  const shown = new Set(notebook.notes.filter((n) => !n.gone).flatMap((n) => (n.sealed ? n.pics ?? [] : pictureIds(n.body))));
  const out = { notes: ids.size, books: books.filter((b) => b.sent === false && !b.id.startsWith(SPOOL)).length, pictures: pictures.filter((p) => (p.sent === false || p.refused) && shown.has(p.id)).length };
  const more = [...notes, ...notebook.notes, ...folders, ...notebook.folders].some((x) => x.dirty);
  if (!more && !out.notes && !out.books && !out.pictures) return null;
  return { ...out, lost: !db.kept || notebook.state === "failed", open: vault.key ? 0 : notebook.notes.filter((n) => n.dirty && !n.gone && !n.sealed && !n.link && encOf(n) && !keyOf(n)).length };
}
// What stays here waits locked, as it does on a device that doesn't remember the notes' key (core/vault.js stopRemembering)
export async function lockLast() {
  stopRemembering();
  for (const n of notebook.notes) if (n.dirty && !n.sealed) keep(n);
  await relockTyped();
  // (another window's, which this one only has in the database)
  if (vault.key) for (const v of await db.all("notes")) if (v.dirty && !v.sealed && !v.link && encOf(v)) await db.put("notes", await putAtRest(v, vault.key, { pics: pictureIds(v.body), bks: bookIds(v.body) }));
}
