// Linking on Android a file another app hands over with no name, or a name with no ending: it is linked by what its
// first bytes say it is (a comic once failed with "Cannot read properties of undefined (reading 'replace')").
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadStore } from "./lib-store.js";

const S = await loadStore();
const { pickOnDevice, linkFile } = await import("../src/core/linked.js");
const { importFiles } = await import("../src/core/importFiles.js");
const { notes: ui } = await import("../src/stores/notes.js");
await S.ensureNotebook();

// a zip, stored: a name alone is an empty file, [name, words] one with words
function zip(...names) {
  const parts = [], dir = [];
  let at = 0;
  for (const one of names) {
    const [name, words = ""] = [one].flat(), n = Buffer.from(name), w = Buffer.from(words), local = Buffer.alloc(30), entry = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(w.length, 18); local.writeUInt32LE(w.length, 22); local.writeUInt16LE(n.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt32LE(w.length, 20); entry.writeUInt32LE(w.length, 24); entry.writeUInt16LE(n.length, 28); entry.writeUInt32LE(at, 42);
    parts.push(local, n, w); dir.push(entry, n); at += 30 + n.length + w.length;
  }
  const end = Buffer.alloc(22), size = dir.reduce((s, b) => s + b.length, 0);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(names.length, 8); end.writeUInt16LE(names.length, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...dir, end]);
}
const files = new Map();
let picked = [];
globalThis.notesApp = { android: true };
globalThis.Capacitor = { Plugins: { NotesFiles: {
  pick: async () => ({ items: picked }),
  read: async ({ uri, offset = 0, length }) => { const b = files.get(uri); return { size: b.length, mtime: 1, base64: b.subarray(offset, offset + length).toString("base64") }; },
} } };
// what Link files does: pick, then each file as a linked note
const link = async (...given) => {
  picked = given.map(([uri, bytes, name]) => { files.set(uri, Buffer.from(bytes)); return { uri, kept: "rw", ...(name === undefined ? {} : { name }) }; });
  const notes = [];
  for (const it of await pickOnDevice(false)) notes.push(S.noteById(await linkFile("device", it, { root: "" })));
  return notes.map((n) => [n.link.name, n.type]);
};

test("a comic with no name is linked as a book", async () => {
  assert.deepEqual(await link(["content://app/document/17", zip("01.jpg", "02.jpg")]), [["File.cbz", "book"]]);
});
test("a name with no ending, or none but in the address", async () => {
  assert.deepEqual(await link(["content://app/document/18", zip("p.png"), "Issue 4"]), [["Issue 4.cbz", "book"]]);
  assert.deepEqual(await link(["content://app/document/primary%3AComics%2FNo.%201.CBZ", zip("p.png")]), [["No. 1.CBZ", "book"]]);
  assert.deepEqual(await link(["content://app/a", "%PDF-1.7\n", ""], ["content://app/b", zip("[Content_Types].xml", "word/document.xml", "word/media/a.png"), "Letter"], ["content://app/c", "plain words\n", "Read me"]),
    [["File.pdf", "book"], ["Letter.docx", "rich"], ["Read me.txt", "plain"]]);
});
test("a file Notes can't open isn't linked, and that's said in plain words", async () => {
  ui.toasts = [];
  assert.deepEqual(await link(["content://app/d", [0xff, 0xd8, 0xff, 0, 0]]), []);
  assert.match(`${ui.toasts[0].title}. ${ui.toasts[0].message}`, /“File” wasn't linked\. Notes opens notes/);
});
test("importing a comic with no ending brings it in too", async () => {
  const [id] = await importFiles([new File([zip("01.jpg")], "Issue 5")]);
  assert.equal(S.noteById(id)?.type, "book");
});

const office = [["deck", ["[Content_Types].xml", "ppt/presentation.xml", "ppt/media/a.png"]], ["sums", ["xl/workbook.xml", "xl/media/a.png"]],
  ["sheet", [["mimetype", "application/vnd.oasis.opendocument.spreadsheet"], "content.xml", "Thumbnails/thumbnail.png"]],
  ["slides", [["mimetype", "application/vnd.oasis.opendocument.presentation"], "Pictures/a.png"]], ["app", ["AndroidManifest.xml", "res/a.png"]], ["pages", ["Index/Document.iwa", "preview.jpg"]]];
test("another program's file with pictures in it is no comic and no EPUB, with an ending or without", async () => {
  const end = { deck: "pptx", sums: "xlsx", sheet: "ods", slides: "odp", app: "apk", pages: "pages" };
  for (const [name, inside] of office) for (const full of [name, `${name}.${end[name]}`, `${name}.bin`]) {
    ui.toasts = [];
    assert.deepEqual(await link([`content://app/${full}`, zip(...inside), full]), [], full);
    assert.match(ui.toasts[0].message, /^Notes opens notes/);
    assert.deepEqual(await importFiles([new File([zip(...inside)], full)]), [], full);
  }
});
test("what looks like an ending and isn't one Notes or others know: the file says what it is", async () => {
  const page = ["content://app/files/get.php", zip("01.jpg")];
  assert.deepEqual(await link(page), [["File.cbz", "book"]]);
  assert.deepEqual(await link(["content://app/r", zip("01.jpg"), "Mr.Robot"], ["content://app/p", zip("01.jpg"), "get.php"], ["content://app/w", "dear sir\n", "Letter to Mr.Smith"]),
    [["Mr.Robot.cbz", "book"], ["get.php.cbz", "book"], ["Letter to Mr.Smith.txt", "plain"]]);
  assert.deepEqual(await link(["content://app/q", "<?php echo 1;\n", "page.php"]), []);
});
test("an ending that says what a file is, is believed; one that says nothing isn't", async () => {
  assert.deepEqual(await link(["content://app/z", zip("01.jpg"), "photos.zip"]), []);
  assert.deepEqual(await link(["content://app/n", zip("01.jpg"), "Chapter 12.5"], ["content://app/o", zip("01.jpg"), "download.bin"]), [["Chapter 12.5.cbz", "book"], ["download.bin.cbz", "book"]]);
});
test("an EPUB is known by what it says it is, or by its container", async () => {
  assert.deepEqual(await link(["content://app/e", zip(["mimetype", "application/epub+zip"], "cover.jpg"), "One"], ["content://app/f", zip("META-INF/container.xml", "cover.jpg"), "Two"]), [["One.epub", "book"], ["Two.epub", "book"]]);
  assert.deepEqual(await link(["content://app/g", zip("content.xml", "styles.xml", ["mimetype", "application/vnd.oasis.opendocument.text"], "Pictures/a.png"), "Letter two"]), [["Letter two.odt", "rich"]]);
});
test("a file read from a copy on the phone that changed meanwhile says so, and isn't mixed up", async () => {
  const { bookFrom } = await import("../src/core/linked.js"), { NotesFiles } = globalThis.Capacitor.Plugins, was = NotesFiles.read;
  let size = 700_000;
  NotesFiles.read = async ({ length }) => ({ copied: true, size, mtime: 1, base64: Buffer.alloc(length).toString("base64") });
  const { file } = await bookFrom({ where: "device", path: "content://app/s", name: "s.cbz" });
  assert.equal((await file.slice(0, 10).arrayBuffer()).byteLength, 10);
  size = 800_000;
  await assert.rejects(file.slice(600_000, 600_010).arrayBuffer(), /The file has changed\. Open it again\./);
  NotesFiles.read = was;
});
