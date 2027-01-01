// (R) Books: e-reader and ebook files kept in Notes and read in the app's reader (components/notes/BookReader.vue).
// A book is a note of type "book" whose words name the file (core/books.js keeps it on the device and the server):
//   ![](note-image:<cover>)          the cover, a picture like any other (optional)
//   by <author>                       (optional)
//   note-book:<file>:<kind>:<size>    the book file, what kind it is and its size in bytes
// This file knows the kinds by name and by their first bytes, and nothing else (no page, no network), so the server and
// the tests can use it too.

export const BOOK = "note-book:";
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const LINE = new RegExp(`note-book:(${UUID})(?::([a-z0-9]{1,8}))?(?::(\\d{1,12}))?`, "g");
export const MAX_BOOK = 500_000_000;

// What the reader opens, with the name a person knows it by and the short badge on its cover.
//   engine: "foliate" (the foliate-js reader: reflowing books and comics), "pdf" (PDF.js)
export const KINDS = {
  epub: { label: "EPUB", badge: "EPUB", engine: "foliate", mime: "application/epub+zip", ext: ["epub"] },
  mobi: { label: "Kindle or Mobipocket", badge: "MOBI", engine: "foliate", mime: "application/x-mobipocket-ebook", ext: ["mobi", "prc", "pdb"] },
  azw3: { label: "Kindle (AZW3)", badge: "AZW3", engine: "foliate", mime: "application/vnd.amazon.mobi8-ebook", ext: ["azw3", "kf8"] },
  azw: { label: "Kindle (AZW)", badge: "AZW", engine: "foliate", mime: "application/vnd.amazon.ebook", ext: ["azw"] },
  palm: { label: "Palm book", badge: "PDB", engine: "foliate", mime: "application/vnd.palm", ext: [] },
  fb2: { label: "FictionBook", badge: "FB2", engine: "foliate", mime: "application/x-fictionbook+xml", ext: ["fb2"] },
  fbz: { label: "FictionBook (zipped)", badge: "FB2", engine: "foliate", mime: "application/x-zip-compressed-fb2", ext: ["fbz"] },
  cbz: { label: "Comic book (CBZ)", badge: "CBZ", engine: "foliate", mime: "application/vnd.comicbook+zip", ext: ["cbz"] },
  cbr: { label: "Comic book (CBR)", badge: "CBR", engine: "foliate", mime: "application/vnd.comicbook-rar", ext: ["cbr"] },
  cb7: { label: "Comic book (CB7)", badge: "CB7", engine: "foliate", mime: "application/x-cb7", ext: ["cb7"] },
  xtc: { label: "Xteink book (XTC)", badge: "XTC", engine: "foliate", mime: "application/x-xtc", ext: ["xtc"] },
  xtch: { label: "Xteink book (XTCH)", badge: "XTCH", engine: "foliate", mime: "application/x-xtch", ext: ["xtch"] },
  htmlz: { label: "Zipped web book (HTMLZ)", badge: "HTMLZ", engine: "foliate", mime: "application/x-htmlz", ext: ["htmlz"] },
  txtz: { label: "Zipped text book (TXTZ)", badge: "TXTZ", engine: "foliate", mime: "application/x-txtz", ext: ["txtz"] },
  pdf: { label: "PDF", badge: "PDF", engine: "pdf", mime: "application/pdf", ext: ["pdf"] },
};
// Kinds Notes can't open (R: left out), each with the name a person knows it by. Shown, never guessed at.
export const CANT = {
  kfx: "Kindle KFX", lit: "Microsoft Reader (LIT)", lrf: "Sony Reader (LRF)", chm: "Compiled help (CHM)",
  snb: "Shanda Bambook (SNB)", tcr: "Psion (TCR)", djvu: "DjVu", ereader: "eReader (PDB)", plucker: "Plucker (PDB)",
};
const CANT_EXT = { kfx: "kfx", kpf: "kfx", azw8: "kfx", lit: "lit", lrf: "lrf", lrx: "lrf", chm: "chm", snb: "snb", tcr: "tcr", djvu: "djvu", djv: "djvu" };
const EXT = Object.fromEntries(Object.entries(KINDS).flatMap(([k, v]) => v.ext.map((e) => [e, k])));
const extOf = (name) => String(name ?? "").toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
// "Book.fb2.zip" is a zipped FictionBook
const kindByName = (name) => (/\.fb2\.zip$/i.test(String(name ?? "")) ? "fbz" : EXT[extOf(name)] ?? null);

// Names the file pickers and the system offer for books (with the kinds Notes can't open, so it can say so)
export const BOOK_EXTS = [...new Set([...Object.keys(EXT), ...Object.keys(CANT_EXT)])];
export const BOOK_ACCEPT = BOOK_EXTS.map((e) => "." + e).join(",") + ",.fb2.zip";
// (R) What a file picker for notes and books asks for (docs: the documents' list, lib/docFiles.js ACCEPT). Android's
// picker goes by type, and its own table has no type for AZW, AZW3, FB2, zipped FB2, CB7, XTC, XTCH, HTMLZ or TXTZ, so
// those files come as application/octet-stream (or application/zip) and were greyed out: on Android they are asked
// for too, and the app reads each file's first bytes to know what it is (importFiles says when one isn't a book).
const onAndroid = () => !!globalThis.notesApp?.android || /\bAndroid\b/i.test(globalThis.navigator?.userAgent ?? "");
export const pickAccept = (docs = "") => [docs, BOOK_ACCEPT, onAndroid() ? "application/octet-stream,application/zip" : ""].filter(Boolean).join(",");
export const isBookName = (name) => !!kindByName(name) || !!CANT_EXT[extOf(name)];
export const kindOfName = kindByName;

const ascii = (b, at, n) => String.fromCharCode(...b.subarray(at, at + n));
const startsWith = (b, s, at = 0) => b.length >= at + s.length && ascii(b, at, s.length) === s;
const u16be = (b, at) => (b[at] << 8) | b[at + 1];
const u32be = (b, at) => ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3];

// What a file is, from its first bytes (at least 4 KB of them where there are) and its name:
//   { kind } a kind the reader opens, { cant } one it can't (CANT), { drm: true } copy-protected, { zip: true } a zip
//   whose entries decide (zipKind), or null (not a book: perhaps a note's file, docFiles.js)
export function sniff(head, name = "") {
  const b = head instanceof Uint8Array ? head : new Uint8Array(head ?? []);
  const byName = kindByName(name), ext = extOf(name);
  if (startsWith(b, "%PDF-") || (byName === "pdf" && b.length < 5)) return { kind: "pdf" };
  if (startsWith(b, "XTCH")) return { kind: "xtch" };
  if (startsWith(b, "XTC\0")) return { kind: "xtc" };
  if (startsWith(b, "Rar!\x1a\x07")) return { kind: "cbr" };
  if (b[0] === 0x37 && b[1] === 0x7a && b[2] === 0xbc && b[3] === 0xaf && b[4] === 0x27 && b[5] === 0x1c) return { kind: "cb7" };
  if (startsWith(b, "PK\x03\x04")) return { zip: true, byName };
  // a Palm database (PDB, PRC, MOBI, AZW, AZW3): its type and creator at 60
  if (b.length >= 68) {
    const type = ascii(b, 60, 8);
    if (type === "BOOKMOBI") {
      // the first record (Palm Doc header): encryption at 12 (0 none, 1 old Mobipocket, 2 Mobipocket/Kindle DRM)
      const rec0 = b.length >= 82 ? u32be(b, 78) : 0;
      if (rec0 && b.length >= rec0 + 14 && u16be(b, rec0 + 12) !== 0) return { drm: true };
      return { kind: byName === "azw3" || byName === "azw" ? byName : "mobi" };
    }
    if (type === "TEXtREAd") return { kind: "palm" };
    if (type === "PNRdPPrs" || type === "PDctPPrs") return { cant: "ereader" };
    if (type === "DataPlkr") return { cant: "plucker" };
  }
  if (startsWith(b, "CONT\x02\x00") || startsWith(b, "\xeaDRMION\xee")) return startsWith(b, "\xeaDRMION\xee") ? { drm: true } : { cant: "kfx" };
  if (startsWith(b, "ITOLITLS")) return { cant: "lit" };
  if (startsWith(b, "ITSF")) return { cant: "chm" };
  if (startsWith(b, "L\0R\0F\0")) return { cant: "lrf" };
  if (startsWith(b, "AT&TFORM")) return { cant: "djvu" };
  if (startsWith(b, "SNBP000B")) return { cant: "snb" };
  if (startsWith(b, "!!8-Bit!!")) return { cant: "tcr" };
  // FictionBook: XML whose root is FictionBook (perhaps after a byte-order mark and a declaration)
  const text = new TextDecoder("utf-8", { fatal: false }).decode(b.subarray(0, 4096));
  if (/<FictionBook[\s>]/.test(text)) return { kind: "fb2" };
  if (CANT_EXT[ext]) return { cant: CANT_EXT[ext] };
  return null;
}

// A zip book's kind from its entries' names (and, for EPUB, whether it carries DRM).
// encryption, mimetype: the text of META-INF/encryption.xml and of mimetype, if they are there.
export function zipKind(names, { byName = null, encryption = "", mimetype = "" } = {}) {
  const has = (re) => names.some((n) => re.test(n));
  // Adobe (rights.xml), Readium LCP (license.lcpl), Apple FairPlay (sinf.xml), Barnes & Noble: copy-protected. Only font
  // obfuscation (IDPF, Adobe) is not: those are the book's own fonts, which the reader unscrambles.
  if (has(/^META-INF\/(rights\.xml|sinf\.xml)$/i) || has(/(^|\/)license\.lcpl$/i)) return { drm: true };
  if (encryption) {
    const algos = [...encryption.matchAll(/Algorithm\s*=\s*"([^"]+)"/g)].map((m) => m[1]);
    const fonts = new Set(["http://www.idpf.org/2008/embedding", "http://ns.adobe.com/pdf/enc#RC"]);
    if (algos.some((a) => !fonts.has(a))) return { drm: true };
  }
  if (has(/^word\/document\.xml$/)) return { doc: "docx" }; // (a Word file, not a book: its pictures don't make it a comic)
  if (has(/^META-INF\/container\.xml$/i) || /^\W*application\/epub\+zip/i.test(mimetype)) return { kind: "epub" };
  // (R) other programs' files are zips with pictures too, and no comics: Office and its kin ([Content_Types].xml),
  // OpenDocument and what else says its own type, Apple's (.iwa), and apps (Android, Java)
  if (mimetype && !/comicbook/i.test(mimetype)) return /^application\/vnd\.oasis\.opendocument\.text\s*$/.test(mimetype) ? { doc: "odt" } : null;
  if (has(/^(\[Content_Types\]\.xml|ppt\/presentation\.xml|xl\/workbook\.(xml|bin)|AndroidManifest\.xml|META-INF\/manifest\.xml)$/) || has(/\.iwa$/i) || (!byName && has(/^META-INF\/MANIFEST\.MF$/))) return null;
  if (has(/\.fb2$/i)) return { kind: "fbz" };
  if (byName === "htmlz" || (has(/^index\.html?$/i) && has(/^metadata\.opf$/i))) return { kind: "htmlz" };
  if (byName === "txtz" || (has(/^index\.(txt|md|markdown|textile)$/i) && has(/^metadata\.opf$/i))) return { kind: "txtz" };
  if (has(/\.(jpe?g|png|gif|webp|bmp|avif|jxl)$/i)) return { kind: "cbz" };
  return byName && KINDS[byName] ? { kind: byName } : null;
}

// What the person reads when a file can't be opened
export function cantSay(r) {
  if (r?.drm) return "This book is copy-protected (DRM), so Notes can't open it.";
  if (r?.cant) return `Notes can't open ${CANT[r.cant] ?? "this kind of"} files.`;
  return "Notes can't open this kind of file.";
}

// ---- a book note's words ----
const PIC = new RegExp(`note-image:(${UUID})`);
// (one match, with a pattern of its own: LINE's place in a text, kept between uses of a "g" pattern, made bookIds miss
// the next note's book after this one ran; that note then went to the server naming no book, and the file went)
const FIRST = new RegExp(LINE.source);
export function bookOf(body) {
  const m = FIRST.exec(String(body ?? ""));
  if (!m) return null;
  const author = /^by (.+)$/m.exec(String(body))?.[1]?.trim() ?? "";
  return { file: m[1], kind: KINDS[m[2]] ? m[2] : null, size: Number(m[3]) || 0, cover: PIC.exec(String(body))?.[1] ?? null, author };
}
export const bookIds = (body) => [...new Set([...String(body ?? "").matchAll(LINE)].map((m) => m[1]))];
const oneLine = (s, max) => String(s ?? "").replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
export function bookBody({ file, kind, size, cover = null, author = "" }) {
  return [cover ? `![](note-image:${cover})` : "", author ? `by ${oneLine(author, 160)}` : "", `${BOOK}${file}:${kind}:${Math.max(0, Math.round(size) || 0)}`].filter(Boolean).join("\n\n");
}
// (R) What a list shows of a book: its line, or for a linked book not read yet on this device, its kind by the file's name
export const bookShown = (n) => bookOf(n?.body) ?? (n?.link && n.type === "book" && kindOfName(n.link.name) ? { file: null, kind: kindOfName(n.link.name), size: 0, cover: null, author: "" } : null);
// The name a book is shown by, from its title or its file's name
export const titleFromName = (name) => String(name ?? "").replace(/\.fb2\.zip$/i, "").replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").trim().slice(0, 200) || "Untitled book";
export const sizeText = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} MB` : n >= 1e3 ? `${Math.round(n / 1e3)} KB` : `${n} bytes`);
