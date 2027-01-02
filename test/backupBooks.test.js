// Settings > Backup with books: their files go in and come back one at a time; without them, a backup says so and a book
// stays a book. And what an earlier Notes does with a new backup, and this one with an old backup.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadStore, settle, kept } from "./lib-store.js";

const S = await loadStore(), B = await import("../src/core/backup.js"), { bookOf } = await import("../src/lib/books.js");
await S.ensureNotebook(); await S.syncNotebook();
const pdf = (words) => new File([`%PDF-1.4\n${words}\n`], `${words}.pdf`, { type: "application/pdf" });
const books = () => S.liveNotes().filter((n) => n.type === "book");
// the device's files of books go (a lost device, with no server to read them from)
async function dropFiles() {
  for (const { name } of await indexedDB.databases()) {
    if (!name.startsWith("notes-notebook:")) continue;
    const db = await new Promise((ok) => { const r = indexedDB.open(name); r.onsuccess = () => ok(r.result); });
    await new Promise((ok) => { const t = db.transaction("books", "readwrite"); t.objectStore("books").clear(); t.oncomplete = ok; });
    db.close();
  }
}
// (a phone's own account: no server)
globalThis.notesApp = { android: true }; kept.delete("notes:server");
await S.addBook(pdf("Tea")); await S.addBook(pdf("Tea")); await S.addBook(pdf("Coffee"));
S.addNote({ title: "A note", body: "words" });
await settle(300);
const WORDS = ["%PDF-1.4\nCoffee\n", "%PDF-1.4\nTea\n", "%PDF-1.4\nTea\n"];
const read = async () => (await Promise.all(books().map(async (n) => (await S.bookFile(n)).text()))).sort();
const none = async () => 0, wipe = async () => { for (const n of S.liveNotes()) S.deleteNote(n.id); await dropFiles(); };
let zip, json;

test("how many books there are and what they add is known before the backup", () => assert.deepEqual(B.booksHere(), { count: 3, size: 42 }));
test("with books: a .zip any program opens, with each book's file", async () => {
  const r = await B.makeBackup({ unlock: none, books: true }); zip = r.data;
  assert.equal(r.notes, 1); assert.equal(r.books, 3); assert.equal(r.noFile, 0);
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "notes-zip-")), "b.zip");
  fs.writeFileSync(f, Buffer.from(await zip.arrayBuffer()));
  const JSZip = (await import("jszip")).default, z = await JSZip.loadAsync(fs.readFileSync(f), { checkCRC32: true });
  assert.deepEqual(Object.values(z.files).filter((x) => !x.dir).map((x) => x.name).sort(), ["books/Coffee.pdf", "books/Tea (2).pdf", "books/Tea.pdf", "notes.json"]);
  try { execFileSync("unzip", ["-tq", f]); } catch (e) { if (e.code !== "ENOENT") throw e; }
  fs.rmSync(path.dirname(f), { recursive: true });
});
test("without books: says how many are left out", async () => {
  const r = await B.makeBackup({ unlock: none }); json = r.data;
  assert.equal(typeof json, "string"); assert.equal(r.books, 0); assert.equal(r.noFile, 3);
});
test("an earlier Notes: a .zip isn't a backup to it, and a .json gives words, never a line of code", async () => {
  await assert.rejects(async () => JSON.parse(await zip.text()));
  for (const n of JSON.parse(json).notes.filter((x) => x.book)) { assert.equal(n.type, "rich"); assert.match(n.body, /This is a book \(PDF/); assert.doesNotMatch(n.body, /note-book:/); }
});
test("without books, put back: books whose file isn't there, and that take one again", async () => {
  await wipe();
  const { b, fileOf } = await B.openBackup(new Blob([json])), r = await B.putBack(b, { fileOf });
  assert.equal(r.added, 4); assert.equal(r.noFile, 3); assert.equal(books().length, 3);
  const n = books().find((x) => x.title === "Coffee");
  await assert.rejects(S.bookFile(n), (e) => e.missing && /add it here/.test(e.message));
  assert.match((await S.giveBookFile(n.id, new File(["x"], "x.txt"))).error, /can't open/);
  assert.deepEqual(await S.giveBookFile(n.id, pdf("Coffee")), {});
  assert.equal(await (await S.bookFile(S.noteById(n.id))).text(), WORDS[0]); assert.equal(S.noteById(n.id).title, "Coffee");
});
test("with books, put back next to books without their files: they get them, and nothing comes twice", async () => {
  await wipe();
  let o = await B.openBackup(new Blob([json])); await B.putBack(o.b, o);
  o = await B.openBackup(zip); const r = await B.putBack(o.b, o);
  assert.equal(r.added, 0); assert.equal(r.same, 4); assert.equal(r.books, 3); assert.equal(r.noFile, 0);
  assert.deepEqual(await read(), WORDS);
});
test("with books, put back on an empty device", async () => {
  await wipe();
  const o = await B.openBackup(zip), r = await B.putBack(o.b, o);
  assert.equal(r.added, 4); assert.equal(r.books, 3); assert.deepEqual(await read(), WORDS);
});
test("a backup from before: its books are books, also ones an earlier Notes put back as a note", async () => {
  await wipe();
  const line = `note-book:${crypto.randomUUID()}:pdf:23`, old = { app: "notes", backup: 2, folders: [], pictures: {}, notes: [{ id: "x", title: "Old", body: line, type: "book" }] };
  const id = S.addNote({ title: "Old", body: line, type: "rich" }), o = await B.openBackup(new Blob([JSON.stringify(old)]));
  const r = await B.putBack(o.b, o);
  assert.equal(r.same, 1); assert.equal(S.noteById(id).type, "book"); assert.equal(r.noFile, 1);
  S.deleteNote(id); assert.equal((await B.putBack(o.b, o)).added, 1); assert.equal(books()[0].body, line); assert.ok(bookOf(books()[0].body));
});
test("a file that is cut off, or no backup at all, puts nothing back", async () => {
  for (const f of [zip.slice(0, zip.size - 40), new Blob(["hello"])]) await assert.rejects(B.openBackup(f), (e) => e.notBackup);
});
test("a .zip with one byte changed, or more in it than it says, is never put back", async () => {
  const bytes = new Uint8Array(await zip.arrayBuffer()), at = Buffer.from(bytes).indexOf('"words"');
  bytes[at + 1] = 87;
  await assert.rejects(B.openBackup(new Blob([bytes])), (e) => e.notBackup);
  const z = new (await import("jszip")).default(); z.file("notes.json", " ".repeat(3_000_000) + "{}");
  const more = await z.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  more.writeUInt32LE(1000, more.indexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 24); more.writeUInt32LE(1000, 22);
  await assert.rejects(B.openBackup(new Blob([more]), { most: 1_000_000 }), (e) => e.big);
});
test("a long name with an emoji where it's cut: the book is found again", async () => {
  for (const title of ["a".repeat(99) + "\u{1F600} tea", "half \ud83d of one"]) {
    await wipe();
    const { id } = await S.addBook(pdf("Long")); await settle(100); S.editNote(id, { title });
    const o = await B.openBackup((await B.makeBackup({ unlock: none, books: true })).data);
    await wipe(); const r = await B.putBack(o.b, o);
    assert.equal(r.books, 1); assert.equal(r.noFile, 0);
  }
});
test("a file that isn't the book's own is asked about first", async () => {
  await wipe(); const { id } = await S.addBook(pdf("Tea")); await settle(100);
  const was = S.noteById(id).body;
  assert.deepEqual(await S.giveBookFile(id, pdf("Another one")), { other: true }); assert.equal(S.noteById(id).body, was);
  assert.deepEqual(await S.giveBookFile(id, pdf("Another one"), { sure: true }), {}); assert.notEqual(S.noteById(id).body, was);
});
const { deviceId } = await import("../src/core/server.js");
const linkTo = (name, device = deviceId) => ({ where: "device", root: "", path: "/" + name, device, name, mtime: 1 });
test("a linked book, never opened here: put back, it's the same link, and never a book without its file", async () => {
  await wipe();
  const id = S.addNote({ title: "Far", body: "", type: "book", link: linkTo("far.epub") }), r0 = await B.makeBackup({ unlock: none, books: true });
  assert.equal(r0.linkedBooks, 1);
  let o = await B.openBackup(new Blob([r0.data])), r = await B.putBack(o.b, o);
  assert.equal(r.same, 1); assert.equal(r.added, 0); assert.equal(r.noFile, 0); assert.equal(books().length, 1);
  const before = structuredClone(o.b); for (const n of before.notes) delete n.link;
  assert.equal((await B.putBack(before, o)).same, 1);
  S.deleteNote(id); r = await B.putBack(o.b, o);
  assert.equal(r.added, 1); assert.equal(r.noFile, 0); assert.equal(books()[0].link.path, "/far.epub");
});
test("a linked document not opened here is read for the backup, or left out by name", async () => {
  await wipe();
  globalThis.notesApp = { files: { read: async (p) => { if (p !== "/near.md") throw new Error("away"); return { bytes: new TextEncoder().encode("near words"), mtime: 1 }; } } };
  for (const f of ["near.md", "away.md"]) S.addNote({ title: f.slice(0, 4), body: "", type: "plain", link: linkTo(f) });
  for (const n of S.liveNotes()) n.thin = true;
  const r = await B.makeBackup({ unlock: none });
  globalThis.notesApp = { android: true };
  assert.deepEqual(JSON.parse(r.data).notes.map((n) => n.body.trim()), ["near words"]); assert.deepEqual(r.noRead, ["away"]); assert.equal(r.notes, 1);
});
test("a linked document not opened here is read for the Markdown files too, or left out by name, never saved empty", async () => {
  await wipe();
  globalThis.notesApp = { files: { read: async (p) => { if (p !== "/near.md") throw new Error("away"); return { bytes: new TextEncoder().encode("near words"), mtime: 1 }; } } };
  for (const f of ["near.md", "away.md"]) S.addNote({ title: f.slice(0, 4), body: "", type: "plain", link: linkTo(f) });
  for (const n of S.liveNotes()) n.thin = true;
  const r = await B.exportMarkdown({ unlock: none }); globalThis.notesApp = { android: true };
  const z = await (await import("jszip")).default.loadAsync(Buffer.from(await r.blob.arrayBuffer()));
  assert.deepEqual(Object.keys(z.files), ["near.md"]); assert.match(await z.file("near.md").async("string"), /near words/);
  assert.deepEqual(r.noRead, ["away"]); assert.equal(r.notes, 1);
});
test("a book whose copy in the backup is damaged is told from one that isn't in it", async () => {
  await wipe(); await S.addBook(pdf("Torn")); await S.addBook(pdf("Whole")); await settle(300);
  const made = await B.makeBackup({ unlock: none, books: true }), bytes = Buffer.from(await made.data.arrayBuffer()), at = bytes.indexOf("%PDF-1.4\nTorn");
  assert.ok(at > 0); bytes[at + 9] ^= 1;
  await wipe();
  const o = await B.openBackup(new Blob([bytes])), r = await B.putBack(o.b, o);
  assert.deepEqual([r.added, r.books, r.damaged, r.noFile], [2, 1, 1, 0]);
});
test("the day in a backup's name is this device's own", () => {
  const day = (tz) => execFileSync(process.execPath, ["--input-type=module", "-e", `const f = (await import("node:fs")).readFileSync("src/stores/notebook/templates.js", "utf8"); const pad = (n) => String(n).padStart(2, "0"); const todayName = eval(f.match(/export const todayName = (.*);/)[1]); console.log(todayName(new Date("2027-01-02T02:00:00Z")))`], { cwd: path.join(import.meta.dirname, ".."), env: { ...process.env, TZ: tz }, encoding: "utf8" }).trim();
  assert.equal(day("America/New_York"), "2027-01-01"); assert.equal(day("Asia/Tokyo"), "2027-01-02");
  const page = fs.readFileSync(path.join(import.meta.dirname, "../src/components/app/BackupSection.vue"), "utf8");
  assert.equal(page.match(/-\$\{todayName\(\)\}/g)?.length, 2); assert.doesNotMatch(page, /toISOString/);
});
test("the properties at the top of a Markdown file go; a note that starts with a dividing line keeps its words", async () => {
  const { withoutProperties: w } = await import("../src/core/importFolder.js");
  for (const md of ["---\nA note that starts with a line\nand more\n---\nthe rest", "---\n\n---\nrest", "---\n- milk\n- eggs\n---\nrest", "---\nhttps://example.com\n---\nrest", "---\nNote to myself: call back\n---\nrest"]) assert.equal(w(md), md);
  for (const top of ["title: Tea\ntags:\n  - a\n- b\nlong: |\n  more words\n\n# a remark", "Date created: 2027-01-01\naliases: []"]) for (const end of ["---", "..."]) assert.equal(w(`---\n${top}\n${end}\nthe rest`), "the rest");
  assert.equal(w("---\r\ntitle: Tea\r\n---\r\nthe rest"), "the rest");
});
