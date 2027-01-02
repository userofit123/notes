// Books in an encrypted folder, with the security fixes of 0.1.25 (merge of hard1 and the ebook reader of 0.1.24):
// - a book's file sent before its note was encrypted (sent before there was a Notes password, or moved into an
//   encrypted folder later) is locked on the server once its note is encrypted (it was left there as it came);
// - after a new Notes password (M-6) every book still opens, on a device that never had it too, while the server's
//   copies still have the earlier key; then they are locked again with the new key only;
// - a device whose notes are locked on it (the key not remembered) keeps its copies of the books, days later;
// - a book whose file couldn't be sent before the app closed goes once the notes are unlocked again.
// Each device runs in a process of its own (test/books-device.mjs), stopped and started again from its copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notes-books-"));
fs.mkdirSync(path.join(dir, "server"));
const run = (step) => {
  const r = spawnSync(process.execPath, [path.join(import.meta.dirname, "books-device.mjs"), step, dir], { encoding: "utf8", timeout: 180_000 });
  assert.equal(r.status, 0, `${step}: ${r.stderr.slice(-1500)}`);
};
const root = path.resolve(import.meta.dirname, "..");
const C = await import(new URL(`file://${path.join(root, "src/core/crypto.js")}`).href);
const me = path.join(dir, "server", "notebook", "me");
const index = () => JSON.parse(fs.readFileSync(path.join(me, "index.json"), "utf8"));
const sizeOf = (id) => index().books[id]?.size ?? 0;
const outs = () => JSON.parse(fs.readFileSync(path.join(dir, "out.json"), "utf8"));
const expected = () => JSON.parse(fs.readFileSync(path.join(dir, "expected.json"), "utf8"));
async function keyOf(password) {
  const v = index().vault;
  const raw = await C.open(await C.fromPassword(password, v.salt, v.iter), C.unb64(v.key));
  return { key: await C.keyFrom(raw), v };
}
const PIECE = 1024 * 1024, EXTRA = 28;
// a book's file on the server, opened piece by piece with this key (null: it doesn't open with it)
async function openFile(id, size, key) {
  const parts = [];
  try {
    const buf = new Uint8Array(fs.readFileSync(path.join(me, "b", index().books[id].forms[0].file)));
    for (let i = 0; i * PIECE < size; i++) { const plain = Math.min(PIECE, size - i * PIECE), at = i * (PIECE + EXTRA); parts.push(await C.open(key, buf.subarray(at, at + plain + EXTRA))); }
  } catch { return null; }
  return Buffer.from(await crypto.subtle.digest("SHA-256", Buffer.concat(parts))).toString("hex");
}

test("books in an encrypted folder: locked on the server, read on every device after a new password, kept while locked, sent after a restart", async () => {
  // (every check is made, and those that fail are named together at the end: a later one is worth knowing too)
  const failed = [], soft = (fn, ...a) => { try { fn(...a); } catch (e) { failed.push(e.message.split("\n")[0]); } };
  run("A-setup");
  const e = expected(), titles = ["Early one", "Early two", "Moved in", "Late one"];
  soft(assert.deepEqual, Object.keys(e.files).sort(), [...titles].sort());
  soft(assert.deepEqual, outs().A, e.want, "the first device reads every book");
  const { key: first } = await keyOf("first password one");
  for (const t of titles) {
    const id = e.files[t], rec = index().books[id];
    soft(assert.ok, rec, `${t}: its file is on the server`);
    if (!rec) continue;
    soft(assert.deepEqual, rec.forms.map((x) => x.as), ["1"], `${t}: its file is on the server once, locked as its note is`);
    soft(assert.notEqual, fs.readFileSync(path.join(me, "b", index().books[id].forms[0].file)).subarray(0, 5).toString("latin1"), "%PDF-", `${t}: not readable on the server`);
    soft(assert.equal, await openFile(id, rec.size, first), e.want[t], `${t}: opens with the notes' key`);
  }

  run("B-setup");
  soft(assert.deepEqual, outs().B1, e.want, "the second device reads every book");

  run("A-change");
  const { key: second, v } = await keyOf("second password two");
  const old = await C.keyFrom(await C.open(second, C.unb64(v.old[0].k)));
  for (const t of titles) soft(assert.ok, await openFile(e.files[t], sizeOf(e.files[t]), old), `${t}: still with the earlier key on the server`);

  run("C-read");
  soft(assert.deepEqual, outs().C, e.want, "a new device, with only the new password, reads every book locked with the earlier key");

  run("B-new-key");
  soft(assert.deepEqual, [...outs()["B-kept"]].sort(), Object.values(e.files).sort(), "the second device kept its copies of the books, two days later, with its notes locked on it");
  soft(assert.deepEqual, outs().B2, e.want, "the second device reads every book with the new password");

  run("A-resume");
  soft(assert.deepEqual, outs().A2, e.want);
  for (const t of titles) {
    const id = e.files[t], size = sizeOf(id);
    soft(assert.equal, await openFile(id, size, second), e.want[t], `${t}: on the server with the new key`);
    soft(assert.equal, await openFile(id, size, old), null, `${t}: not with the earlier key any more`);
  }

  run("B-waiting");
  const fromB = () => Object.entries(index().books).filter(([id]) => !Object.values(e.files).includes(id));
  soft(assert.equal, fromB().length, 0, "the book added on the second device isn't on the server yet");
  run("B-reopen");
  const e2 = expected();
  soft(assert.equal, fromB().length, 1, "it went once the notes were unlocked again");
  const [id, rec] = fromB()[0] ?? [null, {}];
  soft(assert.deepEqual, rec.forms?.map((x) => x.as), ["1"], "the book from the second device: locked");
  soft(assert.equal, id && (await openFile(id, rec.size, second)), e2.want["From B"], "the book from the second device: with the new key");

  run("A-last");
  soft(assert.deepEqual, outs().A3, e2.want, "the first device reads all five");
  assert.deepEqual(failed, []);
});
