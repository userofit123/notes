// A new device's first sync: the notes from the server are kept on it in a few writes, not one transaction for each
// note (best-practice audit P-H6: 10 s on a phone for 1,500 notes). Failed on 0.1.22.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { server, loadStore, settle, idbDump } from "./lib-store.js";

test("P-H6: 1,500 notes from the server are kept in a handful of writes", async () => {
  // the server has them already (written by another device)
  for (let i = 0; i < 1500; i++) {
    const id = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
    const req = Object.assign(Readable.from([JSON.stringify({ note: { id, title: `Note ${i}`, body: `Text ${i}` }, base: 0 })]), { user: { id: "me" }, headers: { "content-type": "application/json" } });
    await server["PUT /api/notebook/note"](req, {}, new URL("http://x/"), () => {});
  }
  let tx = 0;
  const real = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (...a) { if (a[1] === "readwrite" && [].concat(a[0]).includes("notes")) tx++; return real.apply(this, a); };
  const S = await loadStore();
  try { await S.ensureNotebook(); await S.syncNotebook(); await settle(200); }
  finally { IDBDatabase.prototype.transaction = real; }
  const here = Object.values(await idbDump())[0].notes;
  assert.equal(here.length, 1500, "all of them kept");
  assert.ok(tx <= 20, `${tx} writes to keep them`);
});
