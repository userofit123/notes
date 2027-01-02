// Words typed in a linked file that its file doesn't have yet (core/linked.js).
import { TYPED } from "../../core/notebookDb.js";
import { pictureIds } from "../../lib/notebook.js";
import { sealWith, openWith, remembers, openNotesText, ownKeys } from "../../core/vault.js";
import { mark, page, noted, notebook, TAB_LOCK } from "./state.js";
import { encOf, lockOf, keyOf, tagOf } from "./locked.js";
import { db, writes, setWrites } from "./keep.js";
import { CLAIM } from "./windows.js";

// ---- words typed in a linked file that its file doesn't have yet (core/linked.js) ----
// A linked note's words are kept in its file, not here. Until the file has what was typed, it waits on this device, so
// closing Notes (or a server that is away) never loses it: kept among the versions, each page of Notes its own, and
// locked as the note is (rec: the record of the password of its own it's locked with), and again when the note's lock
// changes (relockTyped). rec given: what core/linked.js needs to put it in the file later.
const LAST_TYPED = () => "notes:linked-last:" + db.name;
export const lastTyped = () => { try { return JSON.parse(localStorage.getItem(LAST_TYPED()) ?? "{}"); } catch { return {}; } };
const dropLastTyped = (id, at = Infinity) => { const all = lastTyped(); if (!all[id] || all[id].at > at) return; delete all[id]; if (Object.keys(all).length) mark(LAST_TYPED(), JSON.stringify(all)); else localStorage.removeItem(LAST_TYPED()); };
const typedId = (id) => `${TYPED}${id}:${page}`;
// How they're kept as the note is now: { enc (0: readable, as the notes' key is on this device too), key, rec, tag }
export function typedForm(n) {
  const e = encOf(n), enc = e === 1 && remembers() ? 0 : e, rec = enc === 2 ? lockOf(n).rec : null;
  return { enc, key: keyOf(n, enc), rec, tag: tagOf(enc, rec) };
}
export const typedTag = (n) => { const f = typedForm(n); return `${n.id}:${f.tag}:${!!f.key}`; };
// closing: the page is going away, so it goes in localStorage too, which is written at once (as leave() does)
// Gives true once it's on this device to stay (not where the browser gives no database, or has no room)
export function keepTypedHere(n, rec, closing = false) {
  const { enc, key, rec: lock } = typedForm(n);
  if (!db || (enc && !key)) return Promise.resolve(false);
  const v = { id: typedId(n.id), of: n.id, tab: page, at: Date.now(), enc, rec: lock, pics: pictureIds(rec.body) }, text = JSON.stringify(rec);
  if (closing && !enc) mark(LAST_TYPED(), JSON.stringify({ ...lastTyped(), [v.id]: { ...v, text } }));
  const done = writes.then(async () => {
    await db.put("versions", { ...v, text: enc ? await sealWith(key, text, n.id) : text });
    if (closing && db.kept) dropLastTyped(v.id, v.at);
    return db.kept;
  }).catch((e) => { noted("Words typed in a linked file couldn't be kept on this device")(e); return false; });
  setWrites(done);
  return done;
}
// Such words, read: with the key their lock had, if it's open here
async function typedText(x, keys = ownKeys()) {
  if (!x.enc) return x.text;
  if (x.enc === 1) return (await openNotesText(notebook.vault, x.text, x.of)).text;
  for (const k of keys) { try { return await openWith(k, x.text, x.of); } catch { /* the next */ } }
  throw new Error("locked");
}
// A note's lock changed, or this device forgets the notes' key: the words this page has waiting are kept the way the
// note is now. Ones that can't be opened, or whose new key isn't here yet, stay as they are.
const taken = new Set(); // (rows of pages that are closed, now this page's: takeTyped)
export function relockTyped() {
  if (!db) return writes;
  const now = new Map(notebook.notes.filter((n) => n.link).map((n) => [n.id, typedForm(n)])), keys = ownKeys();
  return (setWrites(writes.then(async () => {
    const last = lastTyped(), rows = new Map((await db.all("versions")).filter((x) => x.id.startsWith(TYPED)).map((x) => [x.id, x]));
    for (const x of Object.values(last)) if (!(rows.get(x.id)?.at > x.at)) rows.set(x.id, x);
    for (const x of rows.values()) {
      const f = now.get(x.of);
      if ((x.tab !== page && !taken.has(x.id)) || !f || (f.enc && !f.key) || tagOf(x.enc, x.rec) === f.tag) continue;
      const text = await typedText(x, keys).catch(() => null);
      if (text === null) continue;
      const row = { ...x, tab: page, enc: f.enc, rec: f.rec, text: f.enc ? await sealWith(f.key, text, x.of) : text };
      const put = await db.put("versions", row).then(() => db.kept, () => false);
      if (put) dropLastTyped(x.id); else mark(LAST_TYPED(), JSON.stringify({ ...lastTyped(), [x.id]: row }));
    }
  }).catch(noted("Words typed in a linked file couldn't be locked again"))));
}
export function dropTyped(row) {
  if (!db) return writes;
  const id = row.row ?? typedId(row);
  dropLastTyped(id);
  return (setWrites(writes.then(() => db.remove("versions", id)).catch(noted("Words typed in a linked file, now saved, couldn't be cleared"))));
}
// What other pages of Notes left (ones that are closed; one still open saves its own). Called under the claim lock.
async function typedRows() {
  const locks = globalThis.navigator?.locks, held = new Set(locks?.query ? ((await locks.query()).held ?? []).map((l) => l.name) : []);
  const rows = new Map((await db.all("versions")).filter((x) => x.id.startsWith(TYPED)).map((x) => [x.id, x]));
  for (const x of Object.values(lastTyped())) if (!(rows.get(x.id)?.at > x.at)) rows.set(x.id, x);
  return [...rows.values()].filter((x) => !x.id.endsWith(":" + page) && (x.tab === page || !held.has(TAB_LOCK + x.tab))).sort((a, z) => z.at - a.at);
}
const claimed = (fn) => (globalThis.navigator?.locks?.query ? navigator.locks.request(CLAIM(), fn) : fn());
// The notes that have such words waiting
export async function typedWaiting() { await writes; return db ? [...new Set((await claimed(typedRows)).map((x) => x.of))] : []; }
// A note's, newest first, now this page's to put in the file (dropTyped once they're safe). n: the note, or only its id
// when it has left Notes. { left, shut }: shut are the ones locked with a key that isn't here, which stay as they are.
export async function takeTyped(n) {
  await writes;
  const rows = await claimed(async () => {
    const mine = (await typedRows()).filter((x) => x.of === n.id);
    for (const x of mine) {
      taken.add(x.id);
      if (x.tab === page) continue;
      // (no database, or no room in it: the copy in localStorage is the only one that lasts, and stays)
      try { await db.put("versions", { ...x, tab: page }); if (db.kept) dropLastTyped(x.id, x.at); } catch (e) { noted("Words typed in a linked file couldn't be moved into the device's database (they stay kept beside it)")(e); }
    }
    return mine;
  });
  const left = [], shut = [];
  for (const x of rows) { try { left.push({ ...JSON.parse(await typedText(x)), row: x.id }); } catch { shut.push(x); } }
  if (rows.length) relockTyped();
  return { left, shut };
}
