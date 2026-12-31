// (R) "the ereader formats are still not released": on Android, Import files and Add notes from files must offer every
// book R asked for. The app's <input accept> goes through Capacitor's file chooser (BridgeWebChromeClient.getValidTypes,
// @capacitor/android 9): each ".ext" becomes Android's type for it, and one Android has no type for is dropped. The
// phone's Files app types each file the same way, and a file with no type is application/octet-stream, so a book whose
// type was dropped is greyed out. TYPES is Android 14's own table for these names (res/android.mime.types and
// res/debian.mime.types in the Android 14 framework); a name it doesn't list has no type.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BOOK_ACCEPT, pickAccept } from "../src/lib/books.js";
import { ACCEPT } from "../src/lib/docFiles.js";

const TYPES = {
  epub: "application/epub+zip", mobi: "application/x-mobipocket-ebook", prc: "application/x-mobipocket-ebook", pdb: "chemical/x-pdb",
  cbz: "application/x-cbz", cbr: "application/x-cbr", pdf: "application/pdf", djvu: "image/vnd.djvu", djv: "image/vnd.djvu",
  chm: "chemical/x-chemdraw", zip: "application/zip", md: "text/markdown", txt: "text/plain", html: "text/html", htm: "text/html",
  rtf: "text/rtf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", odt: "application/vnd.oasis.opendocument.text",
  doc: "application/msword", csv: "text/comma-separated-values", xml: "text/xml", json: "application/json",
};
const typeOf = (name) => TYPES[name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1]] ?? "application/octet-stream";
// Capacitor's getValidTypes: ".ext" → Android's type (dropped when it has none); a type stays as it is
const validTypes = (accept) => [...new Set(accept.split(",").map((t) => t.trim()).filter(Boolean).flatMap((t) => (t.startsWith(".") ? (TYPES[t.slice(1).toLowerCase()] ? [TYPES[t.slice(1).toLowerCase()]] : []) : [t])))];
// Android's picker: a file can be picked when its type matches one asked for ("text/*" matches every text type)
const pickable = (accept, name) => validTypes(accept).some((t) => t === typeOf(name) || (t.endsWith("/*") && typeOf(name).startsWith(t.slice(0, -1))));

// every book R asked for (2026-12-28: all ereader and ebook files, XTC too), by the names its files carry
const BOOKS = ["Book.epub", "Book.mobi", "Book.prc", "Book.pdb", "Book.azw", "Book.azw3", "Book.kf8", "Book.fb2", "Book.fbz", "Book.fb2.zip",
  "Comic.cbz", "Comic.cbr", "Comic.cb7", "Pages.xtc", "Pages.xtch", "Web.htmlz", "Text.txtz", "Paper.pdf"];
const withAndroid = (fn) => { const was = globalThis.notesApp; globalThis.notesApp = { android: true }; try { return fn(); } finally { globalThis.notesApp = was; } };

test("0.1.26's list leaves books greyed out on Android (the bug)", () => {
  const old = ACCEPT + "," + BOOK_ACCEPT;
  const missing = BOOKS.filter((n) => !pickable(old, n));
  assert.deepEqual(missing, ["Book.azw", "Book.azw3", "Book.kf8", "Book.fb2", "Book.fbz", "Book.fb2.zip", "Comic.cb7", "Pages.xtc", "Pages.xtch", "Web.htmlz", "Text.txtz"]);
});

test("Android: every book R asked for can be picked, and the documents too", () => {
  const accept = withAndroid(() => pickAccept(ACCEPT));
  assert.deepEqual(BOOKS.filter((n) => !pickable(accept, n)), []);
  assert.deepEqual(["Note.md", "Note.txt", "Page.html", "Letter.docx", "Letter.odt", "Letter.rtf", "Old.doc"].filter((n) => !pickable(accept, n)), []);
});

test("a computer keeps the list by name (nothing added for every file)", () => {
  const was = globalThis.navigator;
  try {
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/140" } });
    const accept = pickAccept(ACCEPT);
    assert.equal(accept, ACCEPT + "," + BOOK_ACCEPT);
    assert.ok(!accept.includes("octet-stream"));
  } finally { Object.defineProperty(globalThis, "navigator", { configurable: true, value: was }); }
});
