// (R) Books opened for reading. Every kind but PDF becomes a foliate-js book (its reader, paginator and search):
//   EPUB, MOBI, AZW, AZW3, PRC, FB2, FB2 in a zip and CBZ: foliate-js's own readers
//   CBR and CB7: libarchive.js opens the archive, its pictures are the pages (foliate-js's comic reader)
//   XTC and XTCH: lib/xtc.js draws each page picture (the comic reader again)
//   HTMLZ and TXTZ: the zipped page (or text) and its pictures, as a book of one part
//   Palm books (PDB, TEXtREAd): their text, as a book of one part
// PDF is read with PDF.js (components/notes/BookReader.vue). All of it loads only when a book is opened.
import { KINDS } from "./books.js";
import { openXtc } from "./xtc.js";

const IMG = /\.(jpe?g|png|gif|webp|bmp|avif|jxl)$/i;
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const langText = (x) => (!x ? "" : typeof x === "string" ? x : x[Object.keys(x)[0]] ?? "");
const person = (c) => (typeof c === "string" ? c : langText(c?.name));
export const authorOf = (a) => (Array.isArray(a) ? a.map(person).filter(Boolean).join(", ") : person(a)) || "";
const named = (file, kind) => (file.name?.toLowerCase().endsWith("." + KINDS[kind].ext[0]) ? file : Object.assign(file.slice(0, file.size, KINDS[kind].mime), { name: `book.${KINDS[kind].ext[0] || kind}` }));

// The book, ready for <foliate-view>.open(), or { pdf } for PDF
export async function openBook(file, kind) {
  if (KINDS[kind]?.engine === "pdf") return { pdf: file };
  if (kind === "cbr" || kind === "cb7") return comicFromArchive(file);
  if (kind === "xtc" || kind === "xtch") return xteinkBook(file);
  if (kind === "htmlz" || kind === "txtz") return zippedPage(file, kind);
  if (kind === "palm") return palmBook(file);
  const { makeBook } = await import("foliate-js/view.js");
  const f = named(file, kind === "fbz" ? "fbz" : kind === "azw" || kind === "azw3" ? "mobi" : kind);
  return makeBook(f);
}

// Title, author and cover (a Blob or null), for the book's note
export async function bookInfo(file, kind, name = "") {
  if (KINDS[kind]?.engine === "pdf") return pdfInfo(file);
  const book = await openBook(file, kind);
  let cover = null;
  try { cover = (await book.getCover?.()) ?? null; } catch { /* none */ }
  const info = { title: langText(book.metadata?.title).trim(), author: authorOf(book.metadata?.author).trim(), cover };
  // a comic named by its file: the name isn't a title worth keeping
  if (info.title === name || info.title === "book." + (KINDS[kind]?.ext[0] ?? "")) info.title = "";
  book.destroy?.();
  return info;
}

// ---- PDF ----
let pdfjs = null;
export async function pdfLib() {
  if (pdfjs) return pdfjs;
  // (an Android phone's own web view can be a few versions old: PDF.js's legacy build reads PDFs there too)
  const lib = await import("pdfjs-dist/legacy/build/pdf.mjs");
  lib.GlobalWorkerOptions.workerSrc = (await import("./pdfWorker.js?worker&url")).default; // (its worker too: lib/pdfWorker.js)
  return (pdfjs = lib);
}
// A PDF to read in pieces: PDF.js asks for the ranges it needs (the file may be on the server, core/rangeFile.js)
export async function pdfDocument(file, { password = null } = {}) {
  const lib = await pdfLib();
  const first = new Uint8Array(await file.slice(0, Math.min(file.size, 65536)).arrayBuffer());
  const t = new lib.PDFDataRangeTransport(file.size, first);
  t.requestDataRange = (begin, end) => { file.slice(begin, end).arrayBuffer().then((b) => t.onDataRange(begin, new Uint8Array(b))).catch(() => {}); };
  return lib.getDocument({ range: t, length: file.size, rangeChunkSize: 262144, disableAutoFetch: true, disableStream: true, isEvalSupported: false, password: password ?? undefined }).promise;
}
async function pdfInfo(file) {
  const doc = await pdfDocument(file);
  try {
    const meta = await doc.getMetadata().catch(() => null);
    const page = await doc.getPage(1);
    const v = page.getViewport({ scale: 1 });
    const scale = Math.min(2, 600 / v.width);
    const vp = page.getViewport({ scale });
    const c = Object.assign(document.createElement("canvas"), { width: Math.round(vp.width), height: Math.round(vp.height) });
    await page.render({ canvas: c, canvasContext: c.getContext("2d"), viewport: vp, background: "#ffffff" }).promise;
    const cover = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.85));
    return { title: String(meta?.info?.Title ?? "").trim(), author: String(meta?.info?.Author ?? "").trim(), cover };
  } finally { doc.destroy(); }
}

// ---- comics in RAR or 7z (libarchive.js; its worker and WebAssembly are served beside the app, vite.config.js) ----
let Archive = null;
async function archiveLib() {
  if (Archive) return Archive;
  ({ Archive } = await import("libarchive.js/dist/libarchive.js"));
  Archive.init({ workerUrl: new URL("libarchive/worker-bundle.js", document.baseURI).href });
  return Archive;
}
async function comicFromArchive(file) {
  const A = await archiveLib();
  // (it reads the whole archive into its worker: a RAR or 7z can't be read in pieces)
  const whole = file instanceof Blob ? file : new Blob([await file.arrayBuffer()]);
  const archive = await A.open(new File([whole], file.name || "comic", { type: whole.type }));
  if (await archive.hasEncryptedData()) throw Object.assign(new Error("This comic is locked with a password, so Notes can't open it."), { cant: true });
  const list = (await archive.getFilesArray()).map(({ file: f, path }) => ({ filename: path + f.name, f })).filter((e) => IMG.test(e.filename));
  const map = new Map(list.map((e) => [e.filename, e.f]));
  const loader = {
    entries: list.map((e) => ({ filename: e.filename })),
    loadBlob: async (name) => { const got = await map.get(name)?.extract(); return got ?? null; },
    getSize: (name) => map.get(name)?.size ?? 0,
    getComment: async () => "",
  };
  const { makeComicBook } = await import("foliate-js/comic-book.js");
  const book = await makeComicBook(loader, file);
  const was = book.destroy;
  book.destroy = () => { was?.(); archive.close?.(); };
  return book;
}

// ---- Xteink books ----
async function xteinkBook(file) {
  const read = async (s, e) => new Uint8Array(await file.slice(s, e).arrayBuffer());
  const x = await openXtc(read, file.size);
  const names = x.pages.map((_, i) => `page-${String(i + 1).padStart(5, "0")}.png`);
  const loader = {
    entries: names.map((filename) => ({ filename })),
    loadBlob: async (name) => {
      const i = names.indexOf(name);
      if (i < 0) return null;
      const { width, height, grey } = await x.grey(i);
      const c = Object.assign(document.createElement("canvas"), { width, height });
      const ctx = c.getContext("2d"), img = ctx.createImageData(width, height);
      for (let k = 0; k < grey.length; k++) { const g = grey[k]; img.data[k * 4] = img.data[k * 4 + 1] = img.data[k * 4 + 2] = g; img.data[k * 4 + 3] = 255; }
      ctx.putImageData(img, 0, 0);
      return new Promise((ok) => c.toBlob(ok, "image/png"));
    },
    getSize: (name) => x.pages[names.indexOf(name)]?.size ?? 0,
    getComment: async () => "",
  };
  const { makeComicBook } = await import("foliate-js/comic-book.js");
  const book = await makeComicBook(loader, file);
  book.metadata = { title: x.meta.title || "", author: x.meta.author || "", publisher: x.meta.publisher || "", language: x.meta.language || "" };
  book.dir = x.dir;
  book.getCover = () => loader.loadBlob(names[x.meta.cover] ?? names[0]);
  book.toc = x.chapters.length ? x.chapters.map((c) => ({ label: c.label, href: names[c.page] })) : names.map((n, i) => ({ label: `Page ${i + 1}`, href: n }));
  return book;
}

// ---- a book of one part (HTMLZ, TXTZ, Palm) ----
function onePart({ html, title = "", author = "", cover = null, urls = [] }) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  // contents: its headings, each given an id to go to
  const toc = [];
  doc.querySelectorAll("h1, h2, h3").forEach((h, i) => { if (!h.id) h.id = `part-${i}`; const label = h.textContent.trim(); if (label) toc.push({ label: label.slice(0, 120), href: `#${h.id}` }); });
  // nothing from the book may run (the page's rules already stop it): its scripts go
  doc.querySelectorAll("script, iframe, object, embed").forEach((el) => el.remove());
  const url = URL.createObjectURL(new Blob(["<!DOCTYPE html>" + doc.documentElement.outerHTML], { type: "text/html" }));
  urls.push(url);
  return {
    metadata: { title, author },
    sections: [{ id: "main", load: () => url, unload: () => {}, size: html.length, linear: "yes" }],
    toc,
    dir: doc.documentElement.dir || "auto",
    getCover: async () => cover,
    resolveHref: (href) => { const id = String(href).split("#")[1]; return { index: 0, anchor: id ? (d) => d.getElementById(id) : undefined }; },
    splitTOCHref: (href) => ["main", String(href).split("#")[1] ?? null],
    getTOCFragment: (d, id) => (id ? d.getElementById(id) : d.documentElement),
    isExternal: (href) => /^(?!blob)\w+:/i.test(href),
    destroy: () => urls.forEach((u) => URL.revokeObjectURL(u)),
  };
}
async function zippedPage(file, kind) {
  const { ZipReader, BlobReader, BlobWriter, TextWriter, configure } = await import("foliate-js/vendor/zip.js");
  configure({ useWebWorkers: false });
  const z = new ZipReader(new BlobReader(file));
  const entries = await z.getEntries();
  const by = new Map(entries.map((e) => [e.filename.replace(/^\.\//, ""), e]));
  const text = async (name) => (by.has(name) ? by.get(name).getData(new TextWriter()) : "");
  const opf = await text("metadata.opf");
  const pick = (tag) => (new RegExp(`<dc:${tag}[^>]*>([^<]*)</dc:${tag}>`, "i").exec(opf)?.[1] ?? "").trim();
  const urls = [];
  const asUrl = async (name) => { const e = by.get(decodeURIComponent(name).replace(/^\.\//, "")); if (!e) return null; const u = URL.createObjectURL(await e.getData(new BlobWriter())); urls.push(u); return u; };
  let html;
  if (kind === "htmlz") {
    const main = entries.find((e) => /^index\.x?html?$/i.test(e.filename)) ?? entries.find((e) => /\.x?html?$/i.test(e.filename));
    html = main ? await main.getData(new TextWriter()) : "";
  } else {
    const main = entries.find((e) => /^index\.(txt|md|markdown|textile)$/i.test(e.filename)) ?? entries.find((e) => /\.(txt|md)$/i.test(e.filename));
    const raw = main ? await main.getData(new TextWriter()) : "";
    const { markdownToHtml } = await import("./noteFormat.js");
    html = `<html><body>${markdownToHtml(raw)}</body></html>`;
  }
  // the book's own pictures and style sheets, from the zip
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const img of doc.querySelectorAll("img[src]")) { const u = /^(\w+:|\/\/)/.test(img.getAttribute("src")) ? null : await asUrl(img.getAttribute("src")); if (u) img.setAttribute("src", u); }
  for (const l of doc.querySelectorAll('link[rel~="stylesheet"][href]')) { const u = /^(\w+:|\/\/)/.test(l.getAttribute("href")) ? null : await asUrl(l.getAttribute("href")); if (u) l.setAttribute("href", u); else l.remove(); }
  const coverEntry = entries.find((e) => /^cover\.(jpe?g|png|webp|gif)$/i.test(e.filename));
  const cover = coverEntry ? await coverEntry.getData(new BlobWriter()) : null;
  await z.close().catch(() => {});
  return onePart({ html: doc.documentElement.outerHTML, title: pick("title"), author: pick("creator"), cover, urls });
}
// A Palm book (PalmDOC, "TEXtREAd"): records of text, each perhaps squeezed (PalmDOC's own LZ77)
async function palmBook(file) {
  const b = new Uint8Array(await file.arrayBuffer());
  const u16 = (at) => (b[at] << 8) | b[at + 1], u32 = (at) => ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3];
  const name = new TextDecoder("latin1").decode(b.subarray(0, 32)).replace(/\0.*$/s, "").trim();
  const count = u16(76), offs = Array.from({ length: count }, (_, i) => u32(78 + i * 8));
  const rec = (i) => b.subarray(offs[i], i + 1 < count ? offs[i + 1] : b.length);
  const head = rec(0), squeezed = ((head[0] << 8) | head[1]) === 2, records = (head[8] << 8) | head[9];
  const parts = [];
  for (let i = 1; i <= Math.min(records, count - 1); i++) parts.push(squeezed ? unsqueeze(rec(i)) : rec(i));
  const all = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
  let text = new TextDecoder("utf-8", { fatal: false }).decode(all);
  if (text.includes("\ufffd")) text = new TextDecoder("windows-1252").decode(all);
  const html = `<html><body>${text.replace(/\r\n?/g, "\n").split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("")}</body></html>`;
  return onePart({ html, title: name });
}
function unsqueeze(src) {
  const out = [];
  for (let i = 0; i < src.length;) {
    const c = src[i++];
    if (c >= 1 && c <= 8) { for (let k = 0; k < c && i < src.length; k++) out.push(src[i++]); }
    else if (c < 0x80) out.push(c);
    else if (c >= 0xc0) { out.push(0x20, c ^ 0x80); }
    else if (i < src.length) {
      const pair = (c << 8) | src[i++], dist = (pair >> 3) & 0x7ff, len = (pair & 7) + 3;
      for (let k = 0; k < len; k++) out.push(out[out.length - dist] ?? 0x20);
    }
  }
  return new Uint8Array(out);
}
