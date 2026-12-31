// Which files on this computer the app page may read or write (desktop/main.js, src/core/linked.js): only what the
// person picked (files they chose, and what's inside folders they chose), never a hidden file or folder inside one
// (.ssh, .git/config), and only the kinds of file Notes shows, under their name and where a link really points
// (security audit L-5).
const fs = require("fs");
const path = require("path");

const FILE_EXT = /\.(md|markdown|mdown|mkd|txt|text|log|csv|json|xml|ya?ml|ini|html?|xhtml|docx|odt|rtf|pdf|doc)$/i;
// (R) books, read where they are in the app's reader (src/lib/books.js BOOK_EXTS; zipped FictionBook ends in .zip, so
// it's named in full): read in pieces, never written
const BOOK_EXT = /(\.(epub|mobi|prc|pdb|azw3?|kf8|fb2|fbz|cbz|cbr|cb7|xtch?|htmlz|txtz|pdf|kfx|kpf|azw8|lit|lrf|lrx|chm|snb|tcr|djvu?)|\.fb2\.zip)$/i;
const SHOWN = (name) => FILE_EXT.test(name) || BOOK_EXT.test(name);
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const hiddenBelow = (top, p) => path.relative(top, p).split(path.sep).some((x) => x.startsWith("."));

// linked: { linkedFiles, linkedFolders } (settings.json). kind: "file" or "dir". The real path, or null.
function allowedPath(p, linked, kind = "file") {
  const r = typeof p === "string" && path.isAbsolute(p) ? real(p) : null;
  if (!r) return null;
  if (kind === "file" && !(SHOWN(p) && SHOWN(r))) return null;
  if (kind === "file" && (linked.linkedFiles ?? []).includes(r)) return r;
  const top = (linked.linkedFolders ?? []).find((d) => r === d || r.startsWith(d + path.sep));
  if (!top) return null;
  // (both the path asked for and where it really is: a hidden part in either is refused)
  const asked = (linked.linkedFolders ?? []).find((d) => p === d || p.startsWith(d + path.sep));
  if (hiddenBelow(top, r) || (asked && hiddenBelow(asked, p))) return null;
  return r;
}
// (R) A part of a book, [start, end): { bytes, size, mtime }; end = start gives only its size and when it changed. A
// book up to 500 MB, and no more than 8 MB at a time.
const BOOK_MAX = 500 * 1024 * 1024, PART_MAX = 8 * 1024 * 1024;
function readPart(f, start, end) {
  const st = fs.statSync(f), size = st.size, mtime = Math.round(st.mtimeMs);
  if (size > BOOK_MAX) throw new Error("It's larger than 500 MB.");
  const s = Math.max(0, Math.min(size, Math.floor(Number(start) || 0))), n = Math.max(0, Math.min(size, Math.floor(Number(end) || 0)) - s);
  if (n > PART_MAX) throw new Error("Too much at once.");
  const bytes = new Uint8Array(n);
  if (n) { const fd = fs.openSync(f, "r"); try { let got = 0; while (got < n) { const r = fs.readSync(fd, bytes, got, n - got, s + got); if (!r) break; got += r; } } finally { fs.closeSync(fd); } }
  return { bytes, size, mtime };
}
module.exports = { FILE_EXT, BOOK_EXT, SHOWN, allowedPath, readPart };
