// Where this device keeps the notes and pictures: a database of its own (IndexedDB), because pictures
// don't fit in localStorage. One per account and person, so switching accounts or signing in as someone else never mixes
// them. With no server (a phone's own account) it is the only copy; with one, notes open and can be written offline.
const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
export const notebookPrefix = (account = read("notes:accounts")?.active ?? "here") => `notes-notebook:${account}:`;
export const nameNow = () => notebookPrefix() + (localStorage.getItem("notes:user") ?? "local");

// versions: a note's earlier versions on a device with no server (stores/notebook.js, Version history)
// and words typed in a linked file that its file doesn't have yet (TYPED, stores/notebook.js keepTypedHere)
export const TYPED = "typed:";
// books: (R) book files kept on this device (core/books.js)
const STORES = ["notes", "folders", "pictures", "versions", "books"];
const ask = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
function open(name) {
  const r = indexedDB.open(name, 3);
  r.onupgradeneeded = () => STORES.forEach((s) => { if (!r.result.objectStoreNames?.contains?.(s)) r.result.createObjectStore(s, { keyPath: "id" }); });
  return ask(r);
}

// kept: false when this browser gives no database (some private windows): notes then live only until the page closes.
export async function openNotebookDb() {
  const name = nameNow();
  let db = null;
  try { db = await open(name); db.onversionchange = () => db.close(); } catch { /* none: kept in memory */ }
  const mem = Object.fromEntries(STORES.map((s) => [s, new Map()]));
  const run = (store, mode, fn) => new Promise((ok, no) => {
    const t = db.transaction(store, mode), r = fn(t.objectStore(store));
    t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => no(t.error);
  });
  return {
    name, kept: !!db,
    all: (s) => (db ? run(s, "readonly", (o) => o.getAll()) : Promise.resolve([...mem[s].values()])),
    get: (s, id) => (db ? run(s, "readonly", (o) => o.get(id)) : Promise.resolve(mem[s].get(id))),
    put: (s, v) => (db ? run(s, "readwrite", (o) => void o.put(v)) : Promise.resolve(void mem[s].set(v.id, v))),
    // v in the place of the copy that was last seen here (known: its stamp, w). Another window of Notes wrote it since:
    // nothing is written, and that copy is given back. In one transaction, so two windows never write over each other.
    swap: async (s, v, known) => {
      const other = (cur) => !!cur?.w && cur.w !== known && cur.w !== v.w;
      if (!db) { const cur = mem[s].get(v.id); if (other(cur)) return cur; mem[s].set(v.id, v); return null; }
      let got = null;
      await run(s, "readwrite", (o) => { const q = o.get(v.id); q.onsuccess = () => { if (other(q.result)) got = q.result; else o.put(v); }; });
      return got;
    },
    // many at once, in one transaction (all of them or none)
    putMany: (s, list) => (db ? run(s, "readwrite", (o) => { for (const v of list) o.put(v); }) : Promise.resolve(void list.forEach((v) => mem[s].set(v.id, v)))),
    remove: (s, id) => (db ? run(s, "readwrite", (o) => void o.delete(id)) : Promise.resolve(void mem[s].delete(id))),
  };
}

// Does this database hold something that never reached its server?
async function unsentIn(name) {
  const db = await open(name);
  const t = db.transaction(["notes", "folders", "versions"], "readonly");
  // (TYPED: words typed in a linked file that its file doesn't have yet)
  const [n, f, v] = await Promise.all([ask(t.objectStore("notes").getAll()), ask(t.objectStore("folders").getAll()), ask(t.objectStore("versions").getAllKeys())]);
  db.close();
  return [...n, ...f].some((x) => x.dirty) || v.some((id) => String(id).startsWith(TYPED));
}
// The same for the person signed in now, without making a database for someone who has none.
export async function hasUnsent() {
  const name = nameNow();
  try { return (await indexedDB.databases()).some((d) => d.name === name) && await unsentIn(name); } catch { return false; }
}

// Removes the databases whose name fits: after signing out (session.js), or an account taken off this device
// (accounts.js). One holding something that never reached its server is kept, unless unsent is true: it belongs to that
// person alone, and goes out when they sign in again.
// (and what a closing page put beside them in localStorage: words that may be nowhere else, so kept and gone alike)
const LASTS = ["notes:linked-last:", "notes:notebook-last:"];
export async function clearNotebooks(fits, { unsent = false } = {}) {
  const beside = (name) => LASTS.some((p) => localStorage.getItem(p + name));
  if (unsent) for (const k of Array.from({ length: localStorage.length ?? 0 }, (_, i) => localStorage.key(i))) { const p = LASTS.find((x) => k?.startsWith(x)); if (p && fits(k.slice(p.length))) localStorage.removeItem(k); }
  try {
    for (const { name } of await indexedDB.databases()) {
      if (!name?.startsWith("notes-notebook:") || !fits(name)) continue;
      if (!unsent && (beside(name) || await unsentIn(name))) continue;
      indexedDB.deleteDatabase(name);
    }
  } catch { /* no databases here */ }
}
