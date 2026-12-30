// (layout audit L-18) A folder's lock is worked out once for all folders and kept until a folder changes: the same
// answer as walking the folders each time (with locks set, taken off and moved, folders moved and deleted), and with
// 400 folders a lookup for each of 1,500 notes takes next to nothing (918d360: each lookup walked every folder).
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadStore } from "./lib-store.js";

const S = await loadStore();
await S.ensureNotebook();
const walk = (n) => S.lockOf(n, [...S.notebook.folders]); // (another list: the plain walk, as before)
const same = (n) => { const a = S.lockOf(n), b = walk(n); return a.value === b.value && a.owner === b.owner && (a.rec ?? null) === (b.rec ?? null); };

test("the kept answer is the walked one, through every kind of change", () => {
  const ids = [];
  for (let i = 0; i < 30; i++) ids.push(S.saveFolder(`F${i}`, undefined, { parent: i && i % 3 ? ids[i - 1] : undefined }));
  const f = (i) => S.notebook.folders.find((x) => x.id === ids[i]);
  const all = () => ids.every((id) => same({ folder: id, set: {} })) && same({ folder: null, set: {} });
  assert.ok(all(), "at first");
  f(1).set = { ...f(1).set, lock: "app" }; assert.ok(all(), "a lock set"); assert.equal(S.lockOf({ folder: ids[2], set: {} }).value, "app", "and its subfolder has it");
  f(2).set = { ...f(2).set, lock: "own" }; f(2).lock = "rec"; assert.ok(all(), "a lock of its own below it"); assert.equal(S.lockOf({ folder: ids[2], set: {} }).rec, "rec");
  delete f(1).set.lock; assert.ok(all(), "a lock taken off"); assert.equal(S.lockOf({ folder: ids[1], set: {} }).value, "none");
  f(4).parent = ids[2]; assert.ok(all(), "a folder moved under a locked one"); assert.equal(S.lockOf({ folder: ids[4], set: {} }).value, "own");
  f(2).gone = true; assert.ok(all(), "a folder deleted");
  S.notebook.folders.push({ id: "11111111-1111-4111-8111-111111111111", name: "New", parent: ids[1], set: { lock: "app" } }); assert.ok(same({ folder: "11111111-1111-4111-8111-111111111111", set: {} }), "a folder added");
  assert.equal(S.lockOf({ folder: ids[5], set: { lock: "none" } }).value, "none", "a note's own setting first");
});

test("with 400 folders, a lookup for each of 1,500 notes takes next to nothing", () => {
  const ids = [];
  for (let i = 0; i < 400; i++) ids.push(S.saveFolder(`Many ${i}`, undefined, { parent: i % 10 ? ids[i - 1] : undefined }));
  const notes = Array.from({ length: 1500 }, (_, k) => ({ folder: ids[k % 400], set: {} }));
  S.lockOf(notes[0]); // (worked out once)
  const t0 = performance.now();
  for (let r = 0; r < 5; r++) for (const n of notes) S.lockOf(n);
  const ms = (performance.now() - t0) / 5;
  assert.ok(ms < 15, `${ms.toFixed(1)} ms for 1,500 lookups`);
});
