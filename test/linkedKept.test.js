// Words typed in a linked file are never lost when Notes closes before the file has them: they wait on this device and go
// in the file at the next start, or in a note beside it when the file can't take them any more. Each run is a start of
// Notes in a process of its own, stopped at once (test/linked-device.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notes-linked-"));
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
let k = 0;
// a device: run(steps) starts Notes, does them and stops it
const device = () => {
  const file = path.join(dir, `d${++k}.json`), data = path.join(dir, `s${k}`);
  return (...steps) => JSON.parse(execFileSync(process.execPath, [path.join(import.meta.dirname, "linked-device.mjs"), file, JSON.stringify(steps)], { env: { ...process.env, NOTES_TEST_DATA: (fs.mkdirSync(data, { recursive: true }), data) }, encoding: "utf8", timeout: 60_000 }).match(/^FOUND (.*)$/m)[1]);
};
const TEXT = "# List\n\n- milk\n", link = { link: "a.md", text: TEXT };

for (const [where, more] of [["on this device", {}], ["on the server", { server: true }]]) {
  test(`a file ${where}: the page closes, and there's time to write it: it's in the file at once`, () => {
    const run = device(), r = run({ ...link, ...more }, { type: "- eggs\n" }, { hide: true });
    assert.equal(r.disk["/a.md"], TEXT + "- eggs\n"); assert.equal(r.waiting, 0);
  });
  test(`a file ${where}: Notes stops before the file is written: the words go in at the next start`, () => {
    const run = device(), a = run({ ...link, ...more }, { type: "- eggs\n" }, { wait: 300 });
    assert.equal(a.disk["/a.md"], TEXT); assert.equal(a.waiting, 1);
    const b = run({ wait: 1700 });
    assert.equal(b.disk["/a.md"], TEXT + "- eggs\n"); assert.equal(b.waiting, 0); assert.deepEqual(b.beside, []);
  });
  test(`a file ${where}: the last write breaks off as the page closes: the words go in at the next start`, () => {
    const run = device(); run({ ...link, ...more }, { disk: "hang" }, { type: "- eggs\n" }, { hide: true });
    const b = run({ wait: 1700 });
    assert.equal(b.disk["/a.md"], TEXT + "- eggs\n"); assert.deepEqual(b.beside, []);
  });
  test(`a file ${where}: it got the words but Notes closed before it heard: nothing comes twice`, () => {
    const run = device(), a = run({ ...link, ...more }, { disk: "lost" }, { type: "- eggs\n" }, { hide: true });
    assert.equal(a.disk["/a.md"], TEXT + "- eggs\n");
    const b = run({ wait: 1700 });
    assert.equal(b.disk["/a.md"], TEXT + "- eggs\n"); assert.equal(b.writes, 0); assert.equal(b.waiting, 0); assert.deepEqual(b.beside, []);
  });
  test(`a file ${where} that is away when Notes closes, and at the next start: the words wait for it`, () => {
    const run = device(); run({ ...link, ...more }, { disk: "away" }, { type: "- eggs\n" }, { wait: 1500 });
    const b = run({ start: "away" }, { wait: 300 });
    assert.equal(b.waiting, 1); assert.match(b.why, /kept on this device/);
    assert.equal(run({ wait: 1700 }).disk["/a.md"], TEXT + "- eggs\n");
  });
  test(`a file ${where} changed elsewhere meanwhile: it stays as it is, and the words are in a note beside it`, () => {
    const run = device(); run({ ...link, ...more }, { type: "- eggs\n" }, { wait: 300 }, { change: "a.md", text: "theirs\n" });
    const b = run({ wait: 1700 });
    assert.equal(b.disk["/a.md"], "theirs\n"); assert.deepEqual(b.beside, [TEXT + "- eggs\n"]); assert.equal(b.waiting, 0);
    assert.equal(run({ wait: 500 }).beside.length, 1, "once");
  });
}
test("a file on the server that is gone: the words are in a note beside it", () => {
  const run = device(); run({ ...link, server: true }, { type: "- eggs\n" }, { wait: 300 }, { gone: "a.md" });
  assert.deepEqual(run({ wait: 500 }).beside, [TEXT + "- eggs\n"]);
});
const latin = { link: "old.txt", b64: Buffer.from("caf\xe9\n", "latin1").toString("base64") };
test("a question is open when Notes stops: it's asked again, and the answer saves the words", () => {
  const run = device(), a = run(latin, { type: "\u0142\n" }, { wait: 1500 });
  assert.equal(a.asked, 1); assert.equal(a.waiting, 1);
  const b = run({ wait: 1700 }, { answer: true });
  assert.equal(b.asked, 1); assert.match(b.disk["/old.txt"], /caf\u00e9\n\u0142/); assert.equal(b.waiting, 0);
});
test("the question was answered with Cancel: not asked again, the words are in a note beside the file", () => {
  const run = device(); run(latin, { type: "\u0142\n" }, { wait: 1500 }, { answer: false });
  const b = run({ wait: 1700 });
  assert.equal(b.asked, 0); assert.equal(b.writes, 0); assert.equal(b.beside.length, 1); assert.match(b.beside[0], /\u0142/);
});
test("in a folder with a password of its own: the words wait locked, and go in the file once it's unlocked", () => {
  const run = device(), a = run({ ...link, lock: true }, { type: "- secret eggs\n" }, { hide: true, disk: "hang" });
  assert.equal(a.waiting, 1); assert.doesNotMatch(a.raw, /secret eggs/);
  assert.equal(run({ wait: 500 }).waiting, 1);
  const b = run({ unlock: true }, { saved: true });
  assert.equal(b.disk["/a.md"], TEXT + "- secret eggs\n"); assert.equal(b.waiting, 0);
});
test("typed in a locked folder, the note moved out of it, then closed: the words go in the file", () => {
  const run = device(), a = run({ ...link, lock: true }, { disk: "away" }, { type: "- eggs\n" }, { wait: 1500 }, { move: true }, { wait: 300 });
  assert.equal(a.waiting, 1);
  const b = run({ saved: true });
  assert.equal(b.disk["/a.md"], TEXT + "- eggs\n"); assert.equal(b.waiting, 0); assert.equal(b.state, "saved");
});
test("words still locked with a password the note no longer has: the file opens, they stay, and can be unlocked", () => {
  const run = device(); run({ ...link, lock: true }, { type: "- secret eggs\n" }, { hide: true, disk: "hang" });
  const a = run({ move: true }, { wait: 300 }, { open: true });
  assert.equal(a.state, "linked"); assert.equal(a.body, TEXT); assert.equal(a.waiting, 1); assert.doesNotMatch(a.raw, /secret eggs/);
  const b = run({ open: true }, { unlockWords: true }, { saved: true });
  assert.equal(b.disk["/a.md"], TEXT + "- secret eggs\n"); assert.equal(b.waiting, 0);
});
test("words that wait readable are locked once their note goes in a folder with a password of its own", () => {
  for (const more of [{}, { nodb: true }]) {
    const run = device(); run({ ...link, ...more, server: true }, { disk: "away" }, { type: "- secret eggs\n" }, { hide: true });
    assert.doesNotMatch(run({ start: "away", ...more }, { wait: 500 }, { shutIn: true }).raw, /secret eggs/);
  }
});
test("a browser without a database: the words wait as long as the file is away, and go once it has them", () => {
  const run = device(); run({ ...link, server: true, nodb: true }, { disk: "away" }, { type: "- eggs\n" }, { hide: true });
  for (const k of [1, 2]) assert.match(run({ nodb: true, start: "away" }, { wait: 500 }).raw, /- eggs/, `start ${k}`);
  const b = run({ nodb: true }, { saved: true });
  assert.equal(b.disk["/a.md"], TEXT + "- eggs\n"); assert.doesNotMatch(b.raw, /- eggs/);
});
test("no room left on the device: the file opens, and the words stay until it has them", () => {
  const run = device(); run({ ...link, server: true }, { type: "- eggs\n" }, { full: true, hide: true, disk: "hang" });
  const a = run({ full: true }, { disk: "hang" }, { wait: 1700 });
  assert.equal(a.body, TEXT + "- eggs\n"); assert.match(a.raw, /- eggs/);
  const b = run({ full: true }, { saved: true });
  assert.equal(b.disk["/a.md"], TEXT + "- eggs\n"); assert.deepEqual(b.beside, []); assert.doesNotMatch(b.raw, /- eggs/);
});
test("after signing out they wait for the same person; with the account removed they are gone", async () => {
  const { kept } = await import("./lib-store.js"), { clearNotebooks } = await import("../src/core/notebookDb.js");
  Object.defineProperties(localStorage, { length: { get: () => kept.size }, key: { value: (i) => [...kept.keys()][i] ?? null } });
  const make = (name, rows) => new Promise((ok) => { const r = indexedDB.open(name, 3); r.onupgradeneeded = () => { for (const s of ["notes", "folders", "versions"]) r.result.createObjectStore(s, { keyPath: "id" }); for (const x of rows) r.transaction.objectStore("versions").put(x); }; r.onsuccess = () => { r.result.close(); ok(); }; });
  const [a, b, c] = ["a", "b", "c"].map((x) => `notes-notebook:${x}:me`), names = async () => (await indexedDB.databases()).map((d) => d.name).sort();
  await make(a, [{ id: "typed:1:p" }]); await make(b, []); await make(c, []);
  for (const n of [b, "notes-notebook:d:me"]) kept.set("notes:linked-last:" + n, "{}");
  await clearNotebooks(() => true); await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(await names(), [a, b]); assert.ok(kept.has("notes:linked-last:" + b));
  await clearNotebooks((n) => n !== a, { unsent: true }); await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(await names(), [a]); assert.ok(![...kept.keys()].some((k) => k.startsWith("notes:linked-last:")));
});
