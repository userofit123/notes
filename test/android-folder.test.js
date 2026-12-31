// (R) "the ereader formats are still not released": on Android, Link a folder and Import a folder list a folder's files
// through NotesFilesPlugin.list, which keeps only the names its SHOW pattern matches. Through 0.1.26 and ui3 b25a860
// it matched documents only, so every book in a folder was left out (seen on Android 14 and 16, e2e/android-books.cjs).
// The pattern must list every book R asked for, the same kinds as the desktop app, and still every document it did.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { isBookName } from "../src/lib/books.js";
const require = createRequire(import.meta.url);
const { SHOWN } = require("../desktop/files-allowed.js");

const java = fs.readFileSync(new URL("../android/android/app/src/main/java/app/notes/android/NotesFilesPlugin.java", import.meta.url), "utf8");
// the Java string (possibly in parts joined with +), as a JavaScript pattern; (?i) becomes the i flag
const decl = /private static final String SHOW\s*=\s*([^;]+);/.exec(java)?.[1];
const src = [...decl.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1].replace(/\\\\/g, "\\")).join("");
const SHOW = new RegExp("^" + src.replace(/^\(\?i\)/, "") + "$", /^\(\?i\)/.test(src) ? "i" : "");
// Java's String.matches: the whole name
const listed = (name) => SHOW.test(name);

const BOOKS = ["Book.epub", "Book.mobi", "Book.prc", "Book.pdb", "Book.azw", "Book.azw3", "Book.kf8", "Book.fb2", "Book.fbz", "Book.fb2.zip",
  "Comic.cbz", "Comic.cbr", "Comic.cb7", "Pages.xtc", "Pages.xtch", "Web.htmlz", "Text.txtz", "Paper.pdf", "BOOK.EPUB"];
const DOCS = ["Note.md", "Note.markdown", "Note.txt", "Page.html", "Page.htm", "Letter.docx", "Letter.odt", "Letter.rtf", "Old.doc", "Data.csv", "Data.json", "Conf.yaml", "Conf.yml"];
// what must stay out, as before: pictures (a folder's pictures come with a note that names them), archives, programs
const OUT = ["Photo.png", "Photo.jpg", "Archive.zip", "Setup.exe", "Song.mp3", "Notes.md.bak", "book.epub.part"];

test("Android lists every book in a linked or imported folder", () => {
  assert.deepEqual(BOOKS.filter((n) => !listed(n)), []);
});
test("Android lists the same kinds as the desktop app (every name either lists, the other does too)", () => {
  for (const n of [...BOOKS, ...DOCS, ...OUT, "Store.kfx", "Old.djvu", "Help.chm"]) assert.equal(listed(n), SHOWN(n), n);
  for (const n of BOOKS) assert.ok(isBookName(n), n);
});
test("documents still list, and pictures, archives and other files still don't", () => {
  assert.deepEqual(DOCS.filter((n) => !listed(n)), []);
  assert.deepEqual(OUT.filter((n) => listed(n)), []);
});

// (R) a linked book, or one in a folder being imported, is read on Android in pieces (NotesFilesPlugin.read with
// offset and length). Capacitor's PluginCall.getLong gives its default for a number that fits an int (it checks for
// Long only), so through b25a860 every piece came from the start of the file: a book over one piece (512 KB) read as
// garbage ("Notes can't open this kind of file", seen on Android 14 and 16 with a 33 MB EPUB). The offset and length
// must be read as JSON numbers.
test("Android reads each piece of a book at its own place in the file", () => {
  const part = /private void readPart\(PluginCall call\) \{([\s\S]*?)\n {4}\}\n/.exec(java)?.[1] ?? "";
  assert.ok(part, "readPart is there");
  assert.doesNotMatch(part, /call\.getLong\(\s*"offset"/);
  assert.doesNotMatch(part, /call\.getInt\(\s*"length"/);
  assert.match(part, /optLong\(\s*"offset"/);
  assert.match(part, /optLong\(\s*"length"/);
});
