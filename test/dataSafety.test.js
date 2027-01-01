// What is typed is never lost, and a large notebook syncs without freezing the app (best-practice audit, section 1 and
// P-C1, P-H6, P-M5). Each of these failed on 0.1.22.
import { test } from "node:test";
import assert from "node:assert/strict";
import { storage, loadStore, onServer, serverNote, idbDump, hidePage, settle } from "./lib-store.js";

const S = await loadStore();
await S.ensureNotebook();
await S.syncNotebook();

test("BP-1: with localStorage full, typing is still kept on the device and reaches the server", async () => {
  const id = S.newNote({});
  storage.full = true;
  try {
    S.editNote(id, { title: "Shopping", body: "Milk, eggs" });
    await settle(400); // the device's own copy is written 250 ms after a key
    const here = Object.values(await idbDump())[0].notes.find((n) => n.id === id);
    assert.equal(here?.body, "Milk, eggs", "kept in the database");
    await S.syncNotebook();
    assert.equal((await serverNote(id))?.body, "Milk, eggs", "and on the server");
    assert.equal(S.notebook.state, "saved", "never left saying Saving…");
  } finally { storage.full = false; }
});

test("BP-1: the page going away with localStorage full loses nothing either", async () => {
  const id = S.newNote({});
  storage.full = true;
  try {
    S.editNote(id, { title: "Last words", body: "typed just before the tab closed" });
    assert.doesNotThrow(() => hidePage());
    // (the database write takes its time: waited for, up to 2 s, not a fixed 50 ms that a busy test computer misses)
    let here = null;
    for (let t = 0; t < 40 && here?.body !== "typed just before the tab closed"; t++) { await settle(50); here = Object.values(await idbDump())[0].notes.find((n) => n.id === id); }
    assert.equal(here?.body, "typed just before the tab closed");
  } finally { storage.full = false; }
});

test("P-H6: a note's base (the server's copy it started from) isn't kept a second time when it's the same", async () => {
  const id = S.newNote({});
  S.editNote(id, { title: "Twice?", body: "x".repeat(5000) });
  await S.syncNotebook();
  await settle(50);
  const rec = Object.values(await idbDump())[0].notes.find((n) => n.id === id);
  assert.equal(rec.body.length, 5000);
  assert.ok(!rec.base?.body, "the same words, stored once");
  // and read back whole
  assert.equal(S.noteById(id).base.body, "x".repeat(5000));
});

test("P-C1: a sync with 3,000 notes and nothing new doesn't freeze the app", async () => {
  const base = S.notebook.notes.length;
  for (let i = 0; i < 3000 - base; i++) S.addNote({ title: `Note ${i}`, body: `Text ${i}` });
  await S.syncNotebook();
  await S.syncNotebook();
  assert.equal((await onServer()).notes.length, 3000);
  const times = [];
  for (let i = 0; i < 3; i++) { const t = performance.now(); await S.syncNotebook(); times.push(performance.now() - t); }
  const best = Math.min(...times);
  assert.ok(best < 120, `a sync with nothing new took ${best.toFixed(0)} ms`);
});

test("P-M5: a folder renamed on another device doesn't rewrite every note kept here", async () => {
  const f = S.saveFolder("Work");
  await S.syncNotebook();
  // renamed on another device: only the folder comes back
  await fetch("api/notebook/folder", { method: "PUT", body: JSON.stringify({ id: f, name: "Work (old)" }) });
  let writes = 0;
  const realPut = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...a) { if (this.name === "notes") writes++; return realPut.apply(this, a); };
  for (let last = -1; last !== writes;) { last = writes; await settle(1500); } // (the writes of the tests before have finished)
  writes = 0;
  try { await S.syncNotebook(); await settle(100); } finally { IDBObjectStore.prototype.put = realPut; }
  assert.equal(S.notebook.folders.find((x) => x.id === f).name, "Work (old)");
  assert.ok(writes < 10, `${writes} of ${S.notebook.notes.length} notes were written again for a folder's new name`);
});
