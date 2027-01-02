// Opening books (src/lib/books.js, bookOpen.js, xtc.js), on small books made here: what a file is, by its bytes and not
// its name; what a comic and an Xteink book give the reader; and what a person is told when one can't be opened. The
// kinds made of web pages (EPUB, FictionBook…) need a browser's parser: e2e/books.cjs opens those.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveObjectURL } from "node:buffer";
import { execFileSync } from "node:child_process";
import { loadStore } from "./lib-store.js";
import { sniff, zipKind, cantSay, kindOfName, isBookName, titleFromName, bookBody, bookOf, KINDS } from "../src/lib/books.js";
import { openXtc, decodePage } from "../src/lib/xtc.js";
import { openBook, bookInfo, authorOf } from "../src/lib/bookOpen.js";

const { bookKind } = await loadStore();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notes-books-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
execFileSync(process.execPath, [path.join(import.meta.dirname, "..", "e2e", "book-samples.cjs"), dir]);
const sample = (name, as = name) => new File([fs.readFileSync(path.join(dir, name))], as);

test("each kind of book is known by what is in it, whatever it is called", async () => {
  const kinds = { "The Mill on the River.epub": "epub", "The Sample Document.pdf": "pdf", "Picture Story.cbz": "cbz", "The Mill on the River.fb2": "fb2", "Zipped Mill.fb2.zip": "fbz",
    "Plain Text Book.txtz": "txtz", "Web Book.htmlz": "htmlz", "Page Pictures.xtc": "xtc" };
  for (const [name, kind] of Object.entries(kinds)) {
    assert.equal(kindOfName(name), kind, name);
    assert.equal((await bookKind(sample(name)))?.kind, kind, name);
    // (a phone's share can hand a file over with no ending; a zip with only a web page in it could be anything then)
    if (kind !== "htmlz") assert.equal((await bookKind(sample(name, "shared")))?.kind, kind, `${name}, without its ending`);
  }
});

test("a wrong ending doesn't change what a book is", async () => {
  assert.equal((await bookKind(sample("The Sample Document.pdf", "book.epub"))).kind, "pdf");
  assert.equal((await bookKind(sample("Page Pictures.xtc", "book.mobi"))).kind, "xtc");
  assert.equal((await bookKind(sample("The Mill on the River.epub", "book.cbz"))).kind, "epub");
});

test("a copy-protected book and a kind Notes can't open say so", async () => {
  const locked = await bookKind(sample("Locked book.epub"));
  assert.ok(locked.drm);
  assert.match(cantSay(locked), /copy-protected/);
  assert.match(cantSay(await bookKind(sample("Old Scan.djvu"))), /DjVu/);
  assert.match(cantSay(await bookKind(sample("Store Book.kfx"))), /Kindle KFX/);
  // an old Kindle book with its lock on: the first record says so
  const mobi = new Uint8Array(200);
  mobi.set(Buffer.from("BOOKMOBI"), 60); mobi[81] = 100;
  assert.deepEqual(sniff(mobi, "a.azw3"), { kind: "azw3" });
  mobi[113] = 2;
  assert.deepEqual(sniff(mobi, "a.azw3"), { drm: true });
  assert.equal(isBookName("notes.md"), false);
  assert.equal(zipKind(["word/document.xml"])?.kind, undefined);
});

test("a comic opens with its pages in order, its first as the cover", async () => {
  const file = sample("Picture Story.cbz"), book = await openBook(file, "cbz");
  assert.deepEqual(book.sections.map((s) => s.id), ["page1.png", "page2.png", "page3.png", "page4.png"]);
  const page = await resolveObjectURL(await book.sections[1].load()).text();
  const picture = Buffer.from(await resolveObjectURL(/src="([^"]+)"/.exec(page)[1]).arrayBuffer());
  assert.equal(picture.readUInt32BE(16), 300, "the page is the picture itself");
  book.destroy();
  const info = await bookInfo(file, "cbz", file.name);
  assert.equal(info.title, "", "the file's own name is no title");
  assert.ok(info.cover.size > 0);
});

test("an Xteink book: its words about itself, its pages and its pixels", async () => {
  const file = sample("Page Pictures.xtc"), book = await openBook(file, "xtc");
  assert.deepEqual([book.metadata.title, book.metadata.author, book.dir, book.sections.length], ["The Mill on the River", "A. Sample", "ltr", 3]);
  assert.deepEqual(book.toc.map((t) => t.label), ["Page 1", "Page 2", "Page 3"]);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const x = await openXtc(async (a, z) => bytes.subarray(a, z), bytes.length);
  const { width, height, grey } = await x.grey(1);
  assert.deepEqual([width, height, grey.length], [120, 160, 120 * 160]);
  // (page 2's dark band is 20 rows, from row 50)
  const dark = Array.from({ length: height }, (_, y) => y).filter((y) => grey.subarray(y * width, (y + 1) * width).includes(0));
  assert.deepEqual([dark[0], dark.at(-1)], [50, 69]);
  await assert.rejects(openXtc(async () => new Uint8Array(56), 56), /Not an Xteink book/);
});

test("an Xteink page in four greys: columns from the right, eight pixels down a byte", () => {
  const page = new Uint8Array(22 + 4); // 2 wide, 8 high: two planes of two bytes
  page.set(Buffer.from("XTH\0")); page[4] = 2; page[6] = 8;
  page[22] = 0b10000001; page[24] = 0b01000001; // the right column: dark grey, light grey, white…, black
  const { grey } = decodePage(page), column = (x) => Array.from({ length: 8 }, (_, y) => grey[y * 2 + x]);
  assert.deepEqual(column(1), [170, 85, 255, 255, 255, 255, 255, 0]);
  assert.deepEqual(column(0), Array(8).fill(255));
  assert.throws(() => decodePage(new Uint8Array(40)), /can't be read/);
});

test("who wrote it, a title from a file's name, and the book note's words read back", () => {
  assert.equal(authorOf([{ name: "A. Sample" }, "B. Sample", { name: { en: "C. Sample" } }, null]), "A. Sample, B. Sample, C. Sample");
  assert.equal(authorOf(undefined), "");
  assert.equal(titleFromName("The_Mill.fb2.zip"), "The Mill");
  const file = "11111111-1111-4111-8111-111111111111";
  for (const kind of Object.keys(KINDS)) assert.deepEqual(bookOf(bookBody({ file, kind, size: 12, author: "A.\nSample" })), { file, kind, size: 12, cover: null, author: "A. Sample" });
});
