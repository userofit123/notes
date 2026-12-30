// A write to the device's database that fails leaves a trace in Settings > About > Problems on this device, instead of
// vanishing (best-practice audit BP-8). Failed on 0.1.22.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { loadStore, settle } from "./lib-store.js";

const S = await loadStore();
await S.ensureNotebook();
await S.syncNotebook();

test("BP-8: a note deleted on another device that can't be cleared from this device's database is logged", async () => {
  const E = await import(new URL(`file://${path.resolve(import.meta.dirname, "../src/core/errorLog.js")}`).href).catch(() => null);
  assert.ok(E, "0.1.22 has no error log on the device");
  const id = S.newNote({}); S.editNote(id, { title: "Doomed", body: "x" });
  await S.syncNotebook(); await settle(300);
  // another device deletes it; this device's database refuses the delete
  await fetch("api/notebook/delete", { method: "POST", body: JSON.stringify({ id, base: (await (await fetch("api/notebook")).json()).notes.find((n) => n.id === id).rev }) });
  const del = IDBObjectStore.prototype.delete;
  IDBObjectStore.prototype.delete = function () { throw new DOMException("The disk is full", "QuotaExceededError"); };
  try { await S.syncNotebook(); await settle(300); } finally { IDBObjectStore.prototype.delete = del; }
  assert.ok(E.errorLog.lines.some((l) => /couldn't be cleared from this device/.test(l.text) && /disk is full/.test(l.text)), JSON.stringify(E.errorLog.lines));
});
