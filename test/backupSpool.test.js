// A backup with books read from the server keeps nothing readable behind on this device, and never says it is whole when a
// book broke off.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadStore, settle, idbDump } from "./lib-store.js";

const S = await loadStore(), B = await import("../src/core/backup.js"), V = await import("../src/core/vault.js");
await S.ensureNotebook(); await S.syncNotebook();
const here = async () => Object.values(await idbDump()).flatMap((d) => d.books);
const clear = async (test) => { for (const { name } of await indexedDB.databases()) if (name.startsWith("notes-notebook:")) { const db = await new Promise((ok) => { const r = indexedDB.open(name); r.onsuccess = () => ok(r.result); }); await new Promise((ok) => { const t = db.transaction("books", "readwrite"), s = t.objectStore("books"); s.getAll().onsuccess = (e) => { for (const b of e.target.result) if (test(b)) s.delete(b.id); }; t.oncomplete = ok; }); db.close(); } };
const pdf = (w) => new File([`%PDF-1.4\n${w}\n`], `${w}.pdf`, { type: "application/pdf" });
const { lock, key } = await V.makeOwnLock("its own password"), folder = S.saveFolder("Shut", undefined, { set: { lock: "own" }, lock });
V.vault.own = new Map([[folder, key]]);
await S.addBook(pdf("Open")); await S.addBook(pdf("Secret"), { folder });
for (let k = 0; k < 100 && ((await here()).length < 2 || (await here()).some((b) => !b.sent)); k++) await settle(50);
await S.syncNotebook(); await settle(300);
// (the test server's answer, with the range the real one gives)
const real = globalThis.fetch; let cut = false;
globalThis.fetch = async (url, o = {}) => {
  const range = /bytes=(\d+)-(\d+)/.exec(o.headers?.range ?? "");
  const r = await real(url, o);
  if (!String(url).includes("notebook/book?") || !range || !r.ok) return r;
  let b = new Uint8Array(await r.arrayBuffer());
  const want = Number(range[2]) - Number(range[1]) + 1;
  if (b.length > want) b = b.subarray(Number(range[1]), Number(range[2]) + 1);
  if (cut && want > 1) { if (cut === "drop") throw new TypeError("Failed to fetch"); b = b.subarray(0, 5); }
  return new Response(b, { status: 206, headers: { "x-book-enc": r.headers.get("x-book-enc") ?? "" } });
};
test("both books are on the server only", async () => { assert.ok((await here()).every((b) => b.sent)); await clear(() => true); assert.equal((await here()).length, 0); });
test("a book with a password of its own is never put on the device for it, and the rest goes on locking and at the end", async () => {
  const r = await B.makeBackup({ unlock: async () => 0, books: true });
  assert.equal(r.books, 2); assert.equal(r.noFile, 0);
  const left = await Promise.all((await here()).filter((b) => b.id.startsWith("backup:")).map((b) => b.size));
  assert.deepEqual(left, [pdf("Open").size]);
  V.relockAll(); await settle(50); assert.equal((await here()).length, 0);
  assert.match(await r.data.text(), /Open/);
  V.vault.own = new Map([[folder, key]]); await S.unsealAll();
});
test("the connection drops, or a book comes cut short: it's counted as left out", async () => {
  for (cut of ["short", "drop"]) { const r = await B.makeBackup({ unlock: async () => 0, books: true }); assert.equal(r.books, 0); assert.equal(r.noFile, 2); assert.deepEqual(JSON.parse(r.data instanceof Blob ? JSON.stringify((await B.openBackup(r.data)).b) : r.data).files, {}); }
  cut = false;
});
test("the save stops half way: nothing is left", async () => {
  await assert.rejects(B.makeBackup({ unlock: async () => 0, books: true, onBook: (i) => { if (i === 2) throw new Error("stopped"); } }));
  assert.equal((await here()).filter((b) => b.id.startsWith("backup:")).length, 0);
});
