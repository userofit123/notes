// Files of every kind as notes, and notes as files.
//   read(file)  → { title, type: "plain" | "rich", body, readonly, format }   (Open a file, Copy into Notes, a linked file)
//   write(note, format) → Blob                                               (Save as, and saving a linked file back)
// Markdown and text: a Markdown note. HTML, Word (.docx), OpenDocument (.odt) and RTF: a rich note. PDF and the old Word
// format (.doc) are read only: their words come in, but they can't be written back.
// The big readers (Word, PDF) load only when such a file is opened.
import JSZip from "jszip";
import { cleanHtml, htmlToMarkdown, markdownToHtml, isHtml } from "./noteFormat.js";
import { plainText, pictureIds } from "./notebook.js";

export const FORMATS = {
  md: { label: "Markdown", ext: "md", mime: "text/markdown", type: "plain", write: true },
  txt: { label: "Text", ext: "txt", mime: "text/plain", type: "plain", write: true },
  html: { label: "Web page (HTML)", ext: "html", mime: "text/html", type: "rich", write: true },
  docx: { label: "Word (.docx)", ext: "docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", type: "rich", write: true },
  odt: { label: "OpenDocument (.odt)", ext: "odt", mime: "application/vnd.oasis.opendocument.text", type: "rich", write: true },
  rtf: { label: "Rich Text (.rtf)", ext: "rtf", mime: "application/rtf", type: "rich", write: true },
  pdf: { label: "PDF", ext: "pdf", mime: "application/pdf", type: "rich", write: false },
  doc: { label: "Word 97–2003 (.doc)", ext: "doc", mime: "application/msword", type: "plain", write: false },
};
const EXT = { md: "md", markdown: "md", mdown: "md", mkd: "md", txt: "txt", text: "txt", log: "txt", csv: "txt", json: "txt", xml: "txt", yaml: "txt", yml: "txt", ini: "txt",
  html: "html", htm: "html", xhtml: "html", docx: "docx", odt: "odt", rtf: "rtf", pdf: "pdf", doc: "doc" };
// What the file pickers offer
export const ACCEPT = ".md,.markdown,.txt,.text,.log,.csv,.json,.xml,.yaml,.yml,.html,.htm,.docx,.odt,.rtf,.pdf,.doc,text/*";
export const formatOf = (name) => EXT[String(name ?? "").toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? ""] ?? null;
export const canOpen = (name) => !!formatOf(name);
const titleOf = (name) => String(name ?? "").replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").trim().slice(0, 200) || "Untitled";
export const MAX = 30_000_000;

// ---- reading ----
const bytesOf = async (f) => (f instanceof Uint8Array ? f : new Uint8Array(f.arrayBuffer ? await f.arrayBuffer() : f));
const decode = (b) => {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b.subarray(2));
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b.subarray(2));
  try { return new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { return new TextDecoder("windows-1252").decode(b); }
};
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const paragraphs = (text) => text.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("");

// An HTML file's event-handler attributes (onerror=, onclick=…) are renamed before it's parsed at all: none of its
// code is ever looked at as code, not even in a page that's never shown (functionality audit S-18; nothing ran before
// either, but the browser checked each one against the app's security policy).
const noHandlers = (html) => {
  for (let i = 0, was = null; i < 100 && was !== html; i++) { was = html; html = html.replace(/(<[a-z][^>]*?[\s/"'])on([a-z]+\s*=)/gi, "$1data-was-on$2"); }
  return html;
};
// picture(blob, name) → a note's address for it (stores/notebook.js addPicture), or null: pictures inside documents
export async function read(file, { name = file?.name, picture = null } = {}) {
  const format = formatOf(name);
  if (!format) throw Object.assign(new Error("This kind of file can't be opened."), { why: "kind" });
  const b = await bytesOf(file);
  if (b.length > MAX) throw Object.assign(new Error("It's larger than 30 MB."), { why: "size" });
  const title = titleOf(name), out = (type, body, readonly = false) => ({ title, type, body, readonly, format });
  if (format === "md") return out("plain", decode(b).replace(/\r\n?/g, "\n"));
  if (format === "txt") return out("plain", decode(b).replace(/\r\n?/g, "\n"));
  if (format === "html") {
    const doc = new DOMParser().parseFromString(noHandlers(decode(b)), "text/html");
    doc.querySelectorAll("script, style, noscript, iframe, object, embed").forEach((e) => e.remove());
    const t = doc.querySelector("title")?.textContent?.trim();
    return { ...out("rich", cleanHtml(doc.body?.innerHTML ?? "")), title: t || title };
  }
  if (format === "docx") return out("rich", await readDocx(b, picture));
  if (format === "odt") return out("rich", await readOdt(b, picture));
  if (format === "rtf") return out("rich", readRtf(decode(b)));
  if (format === "pdf") return out("rich", await readPdf(b), true);
  if (format === "doc") return out("plain", readDoc(b), true);
}

async function readDocx(b, picture) {
  const mammoth = (await import("mammoth/mammoth.browser.js")).default;
  const convertImage = mammoth.images.imgElement(async (img) => {
    if (!picture) return { src: "" };
    const blob = new Blob([await img.read()], { type: img.contentType });
    return { src: (await picture(blob, "Picture")) ?? "" };
  });
  const { value } = await mammoth.convertToHtml({ arrayBuffer: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }, { convertImage,
    styleMap: ["u => u", "strike => s", "p[style-name='Title'] => h1:fresh", "p[style-name='Subtitle'] => h2:fresh"] });
  return cleanHtml(value);
}

// OpenDocument text: content.xml's headings, paragraphs, lists and tables, with bold, italic, underline and strike from
// its styles. Pictures come along when they're in the file.
async function readOdt(b, picture) {
  const zip = await JSZip.loadAsync(b);
  const xml = await zip.file("content.xml")?.async("string");
  if (!xml) throw new Error("This OpenDocument file has no text in it.");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const T = "urn:oasis:names:tc:opendocument:xmlns:text:1.0", S = "urn:oasis:names:tc:opendocument:xmlns:style:1.0", FO = "urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0",
    TB = "urn:oasis:names:tc:opendocument:xmlns:table:1.0", D = "urn:oasis:names:tc:opendocument:xmlns:drawing:1.0", XL = "http://www.w3.org/1999/xlink";
  const looks = {};
  for (const st of doc.getElementsByTagNameNS(S, "style")) {
    const p = st.getElementsByTagNameNS(S, "text-properties")[0];
    if (!p) continue;
    looks[st.getAttributeNS(S, "name")] = { b: p.getAttributeNS(FO, "font-weight") === "bold", i: p.getAttributeNS(FO, "font-style") === "italic",
      u: !!p.getAttributeNS(S, "text-underline-style") && p.getAttributeNS(S, "text-underline-style") !== "none", s: !!p.getAttributeNS(S, "text-line-through-style") && p.getAttributeNS(S, "text-line-through-style") !== "none" };
  }
  const wrap = (html, l) => (l ? [["b", "strong"], ["i", "em"], ["u", "u"], ["s", "s"]].reduce((h, [k, tag]) => (l[k] ? `<${tag}>${h}</${tag}>` : h), html) : html);
  const pics = [];
  const inline = async (node) => {
    let h = "";
    for (const c of node.childNodes) {
      if (c.nodeType === 3) h += esc(c.nodeValue);
      else if (c.localName === "span") h += wrap(await inline(c), looks[c.getAttributeNS(T, "style-name")]);
      else if (c.localName === "s") h += " ".repeat(Number(c.getAttributeNS(T, "c")) || 1);
      else if (c.localName === "tab") h += " ";
      else if (c.localName === "line-break") h += "<br>";
      else if (c.localName === "a") h += `<a href="${esc(c.getAttributeNS(XL, "href") ?? "")}">${await inline(c)}</a>`;
      else if (c.localName === "frame") {
        const img = c.getElementsByTagNameNS(D, "image")[0], href = img?.getAttributeNS(XL, "href");
        const f = href && zip.file(href);
        if (f && picture) { const src = await picture(new Blob([await f.async("uint8array")]), "Picture"); if (src) h += `<img src="${esc(src)}" alt="Picture">`; }
      } else h += await inline(c);
    }
    return h;
  };
  const block = async (node) => {
    let h = "";
    for (const c of node.childNodes) {
      if (c.nodeType !== 1) continue;
      if (c.localName === "h") { const lv = Math.min(3, Math.max(1, Number(c.getAttributeNS(T, "outline-level")) || 1)); h += `<h${lv}>${await inline(c)}</h${lv}>`; }
      else if (c.localName === "p") h += `<p>${wrap(await inline(c), looks[c.getAttributeNS(T, "style-name")])}</p>`;
      else if (c.localName === "list") { let li = ""; for (const item of c.getElementsByTagNameNS(T, "list-item")) if (item.parentNode === c) li += `<li>${await block(item)}</li>`; h += `<ul>${li}</ul>`; }
      else if (c.localName === "table") {
        let rows = "";
        for (const r of c.getElementsByTagNameNS(TB, "table-row")) { let cells = ""; for (const cell of r.getElementsByTagNameNS(TB, "table-cell")) cells += `<td>${await block(cell)}</td>`; rows += `<tr>${cells}</tr>`; }
        h += `<table><tbody>${rows}</tbody></table>`;
      } else if (["section", "text", "body", "office-text"].includes(c.localName) || c.localName === "soft-page-break") h += await block(c);
    }
    return h;
  };
  const body = doc.getElementsByTagNameNS("urn:oasis:names:tc:opendocument:xmlns:office:1.0", "text")[0];
  void pics;
  return cleanHtml(body ? await block(body) : "");
}

// RTF: its words, paragraphs, headings, lists, tables, bold, italic, underline and strike. Everything else (fonts,
// colours, pictures) is left. (Headings and lists as Word and LibreOffice write them: heading styles or outline
// levels, and \ls list paragraphs with their bullet in a \listtext group, functionality audit S-17.)
export function readRtf(rtf) {
  let out = "", para = "", i = 0, skipChars = 0;
  const stack = [], st = { b: false, i: false, u: false, s: false, skip: 0, uc: 1 };
  // the paragraph's own settings, from \pard to the end of the paragraph
  let pp = { list: null, level: 0, heading: 0, cell: false };
  const headings = new Map();
  for (const m of rtf.matchAll(/\{[^{}]*?\\s(\d+)\b[^{}]*?\b(?:heading|titre|überschrift|kop|rubrik|otsikko|encabezado|titolo)\s*(\d)\s*;\s*\}/gi)) headings.set(Number(m[1]), Number(m[2]));
  const open = () => [st.b && "strong", st.i && "em", st.u && "u", st.s && "s"].filter(Boolean);
  let shown = [];
  const sync = () => { const want = open(); if (want.join() === shown.join()) return; para += shown.slice().reverse().map((t) => `</${t}>`).join("") + want.map((t) => `<${t}>`).join(""); shown = want; };
  const text = (t) => { if (st.skip) return; if (skipChars) { skipChars--; return; } sync(); para += esc(t); };
  const close = () => { para += shown.slice().reverse().map((t) => `</${t}>`).join(""); shown = []; const p = para; para = ""; return p; };
  // lists, and a table's rows, are gathered until a paragraph of another kind comes
  let list = null, rows = null, row = null, cellParas = [];
  const flushList = () => {
    if (!list) return;
    let html = "", depth = -1;
    for (const it of list) {
      const lvl = Math.min(it.level, depth + 1);
      html += lvl > depth ? "<ul><li>" : "</li>" + "</ul></li>".repeat(depth - lvl) + "<li>";
      depth = lvl; html += it.p;
    }
    out += html + "</li>" + "</ul></li>".repeat(depth) + "</ul>"; list = null;
  };
  const flushTable = () => { if (!rows) return; if (row?.length) rows.push(row); out += `<table>${rows.map((r) => `<tr>${r.map((c) => `<td>${c || "<p></p>"}</td>`).join("")}</tr>`).join("")}</table>`; rows = null; row = null; };
  const endPara = () => {
    const p = close();
    if (pp.cell) { flushList(); cellParas.push(`<p>${p}</p>`); return; }
    flushTable();
    if (pp.list !== null) { (list ??= []).push({ level: Math.min(pp.level, 8), p: `<p>${p}</p>` }); return; }
    flushList();
    // (a heading's own boldness comes with its style: not kept as bold words)
    out += pp.heading ? `<h${pp.heading}>${p.replace(/<\/?strong>/g, "")}</h${pp.heading}>` : `<p>${p}</p>`;
  };
  const endCell = () => { flushList(); const p = close(); if (p || !cellParas.length) cellParas.push(`<p>${p}</p>`); rows ??= []; row ??= []; row.push(cellParas.join("")); cellParas = []; };
  const endRow = () => { if (row) { rows ??= []; rows.push(row); } row = null; };
  const SKIP = new Set(["fonttbl", "colortbl", "stylesheet", "info", "pict", "header", "footer", "footnote", "listtable", "listoverridetable", "rsidtbl", "generator", "themedata", "datastore", "latentstyles", "xmlnstbl", "listtext", "pntext", "pn", "headerl", "headerr", "headerf", "footerl", "footerr", "footerf", "fldinst", "object", "shp", "nonshppict"]);
  while (i < rtf.length) {
    const c = rtf[i];
    if (c === "{") { stack.push({ ...st }); i++; if (rtf.startsWith("\\*", i)) { st.skip++; } continue; }
    if (c === "}") { Object.assign(st, stack.pop() ?? st); i++; continue; }
    if (c === "\\") {
      const m = /^\\([a-z]+)(-?\d+)? ?|^\\'([0-9a-f]{2})|^\\(.)/is.exec(rtf.slice(i, i + 40));
      if (!m) { i++; continue; }
      i += m[0].length;
      if (m[3]) { text(new TextDecoder("windows-1252").decode(new Uint8Array([parseInt(m[3], 16)]))); continue; }
      if (m[4]) { if (m[4] === "\n" || m[4] === "\r") { if (!st.skip) endPara(); } else if ("\\{}".includes(m[4])) text(m[4]); else if (m[4] === "~") text("\u00a0"); continue; }
      const w = m[1], n = m[2] === undefined ? null : Number(m[2]);
      if (SKIP.has(w)) { st.skip++; continue; }
      if (st.skip) continue;
      if (w === "par") endPara();
      else if (w === "line") para += "<br>";
      else if (w === "cell") endCell();
      else if (w === "row") endRow();
      else if (w === "pard") pp = { list: null, level: 0, heading: 0, cell: false };
      else if (w === "intbl") pp.cell = true;
      else if (w === "ls") pp.list = n;
      else if (w === "ilvl") pp.level = n ?? 0;
      else if (w === "outlinelevel" && n !== null && n < 6) pp.heading = n + 1;
      else if (w === "s" && n !== null && headings.has(n)) pp.heading = Math.min(6, headings.get(n));
      else if (w === "tab") text(" ");
      else if (w === "b") st.b = n !== 0; else if (w === "i") st.i = n !== 0; else if (w === "ul") st.u = n !== 0; else if (w === "ulnone") st.u = false; else if (w === "strike") st.s = n !== 0;
      else if (w === "plain") Object.assign(st, { b: false, i: false, u: false, s: false });
      else if (w === "uc" && n !== null) st.uc = n;
      // (\uN, then the plain stand-in for older readers, which is skipped: "?" or an escaped one, \'3f)
      else if (w === "u" && n !== null) { text(String.fromCharCode(n < 0 ? n + 65536 : n)); skipChars = st.uc; }
      continue;
    }
    if (c === "\r" || c === "\n") { i++; continue; }
    text(c); i++;
  }
  if (para) endPara();
  flushList(); flushTable();
  return cleanHtml(out.replace(/<p><\/p>(?=<p><\/p>)/g, ""));
}

async function readPdf(b) {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  const pdf = await pdfjs.getDocument({ data: b, isEvalSupported: false }).promise;
  let html = "";
  for (let p = 1; p <= Math.min(pdf.numPages, 500); p++) {
    const page = await pdf.getPage(p), tc = await page.getTextContent();
    let lines = [], y = null, line = "";
    for (const it of tc.items) {
      const iy = Math.round(it.transform?.[5] ?? 0);
      if (y !== null && Math.abs(iy - y) > 2) { lines.push(line); line = ""; }
      line += it.str; y = iy;
      if (it.hasEOL) { lines.push(line); line = ""; y = null; }
    }
    if (line) lines.push(line);
    const text = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    if (pdf.numPages > 1) html += `<h3>Page ${p}</h3>`;
    html += paragraphs(text);
  }
  return cleanHtml(html || "<p></p>");
}

// The old Word format: its words only (the runs of readable text it keeps).
export function readDoc(b) {
  const u16 = new TextDecoder("utf-16le").decode(b.subarray(0, b.length - (b.length % 2)));
  const runs = (s) => (s.match(/[\p{L}\p{N}\p{P}\p{Zs}\r\n\t]{6,}/gu) ?? []).map((r) => r.trim()).filter((r) => /\p{L}{3}/u.test(r));
  let words = runs(u16);
  if (words.join("").length < 40) words = runs(new TextDecoder("windows-1252").decode(b));
  return words.join("\n\n").replace(/\r/g, "\n").replace(/\n{3,}/g, "\n\n").slice(0, 2_000_000);
}

// ---- writing ----
// A note's text as HTML (a rich note's own, or a Markdown note's, made into HTML)
const htmlOf = (n) => (n.type === "rich" ? (isHtml(n.body) ? n.body : markdownToHtml(n.body)) : markdownToHtml(n.body));
const mdOf = (n) => (n.type === "rich" ? htmlToMarkdown(n.body) : n.body);
// picture(id) → the picture's Blob, or null. Save as puts a note's pictures in the file (functionality audit S-13); a
// linked file is written back without them: its picture addresses are left as they are.
export async function write(n, format, { picture = n.link ? null : storePicture } = {}) {
  const f = FORMATS[format];
  if (!f?.write) throw new Error("Notes can't save this kind of file.");
  const mime = { type: f.mime };
  const pics = picture && format !== "txt" ? await picturesOf(n.body, picture, { rtf: ["image/png", "image/jpeg"], docx: KINDS, odt: KINDS }[format]) : new Map();
  if (format === "md") return new Blob([(n.title && !n.link ? `# ${n.title}\n\n` : "") + withData(mdOf(n), pics)], mime);
  // (a linked text file, .txt .csv .yaml .json…: its words are the file's own, written back exactly as they are, never
  // made into "plain words" from Markdown: that took comment marks, dashes and indents out of people's files, S-3)
  if (format === "txt") return new Blob([n.link && n.type === "plain" ? n.body : (n.title && !n.link ? `${n.title}\n\n` : "") + plainText(mdOf(n))], mime);
  // (through the same cleaning as anything shown in a note: a body that came another way than the editor can't carry
  // a script into the saved page, security audit L-6)
  if (format === "html") return new Blob([`<!doctype html>\n<html><head><meta charset="utf-8"><title>${esc(n.title || "Note")}</title></head><body>\n${n.title && !n.link ? `<h1>${esc(n.title)}</h1>\n` : ""}${withData(cleanHtml(htmlOf(n)), pics)}\n</body></html>\n`], mime);
  const blocks = toBlocks(htmlOf(n), n.link ? "" : n.title);
  if (format === "rtf") return new Blob([toRtf(blocks, pics)], mime);
  if (format === "docx") return toDocx(blocks, pics);
  if (format === "odt") return toOdt(blocks, pics);
}
const storePicture = async (id) => (await import("../stores/notebook.js")).pictureBlob(id);

// ---- pictures in saved files ----
// id → { bytes, type, ext, w, h }. Word, OpenDocument and RTF take PNG, JPEG (and GIF): a picture kept another way
// (WebP) is made into a PNG first, where the page can. One that can't be read is left out.
const KINDS = ["image/png", "image/jpeg", "image/gif"];
async function picturesOf(text, picture, kinds) {
  const out = new Map();
  for (const id of pictureIds(text)) {
    try {
      let blob = await picture(id);
      if (!blob) continue;
      let bytes = new Uint8Array(await blob.arrayBuffer()), type = sniff(bytes);
      if (kinds && !kinds.includes(type)) {
        blob = await asPng(blob);
        if (!blob) continue;
        bytes = new Uint8Array(await blob.arrayBuffer()); type = "image/png";
      }
      if (!type) continue;
      const [w, h] = sizeOf(bytes, type) ?? [400, 300];
      out.set(id, { bytes, type, ext: { "image/png": "png", "image/jpeg": "jpeg", "image/gif": "gif", "image/webp": "webp" }[type], w, h });
    } catch { /* left out */ }
  }
  return out;
}
const sniff = (b) => (b[0] === 0x89 && b[1] === 0x50 ? "image/png" : b[0] === 0xff && b[1] === 0xd8 ? "image/jpeg" : b[0] === 0x47 && b[1] === 0x49 ? "image/gif"
  : b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 ? "image/webp" : null);
function sizeOf(b, type) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (type === "image/png" && b.length > 24) return [dv.getUint32(16), dv.getUint32(20)];
  if (type === "image/gif" && b.length > 10) return [dv.getUint16(6, true), dv.getUint16(8, true)];
  if (type === "image/jpeg") {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1], len = dv.getUint16(i + 2);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [dv.getUint16(i + 7), dv.getUint16(i + 5)];
      i += 2 + len;
    }
  }
  return null;
}
async function asPng(blob) {
  if (typeof createImageBitmap !== "function" || typeof OffscreenCanvas !== "function") return null;
  const bm = await createImageBitmap(blob), c = new OffscreenCanvas(bm.width, bm.height);
  c.getContext("2d").drawImage(bm, 0, 0);
  return c.convertToBlob({ type: "image/png" });
}
const base64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const hex = (bytes) => Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");
// a picture's place in a Markdown or HTML file: the picture itself, as a data: address
const withData = (text, pics) => (pics.size ? text.replace(/note-image:([0-9a-f-]{36})/g, (m, id) => (pics.has(id) ? `data:${pics.get(id).type};base64,${base64(pics.get(id).bytes)}` : m)) : text);
// the size it's shown at in a document: as it is, at most the page's width (6.5 inches at 96 per inch)
const fit = (p) => { const k = Math.min(1, 624 / p.w); return [Math.round(p.w * k), Math.round(p.h * k)]; };

// A rich note's HTML as simple blocks: { kind: "p" | "h1".."h3" | "li" | "quote" | "pre" | "table", runs: [{ text, b, i, u, s }], rows }
function toBlocks(html, title) {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const out = title ? [{ kind: "h1", runs: [{ text: title }] }] : [];
  const runsOf = (el, st = {}) => {
    const r = [];
    for (const c of el.childNodes) {
      if (c.nodeType === 3) { if (c.nodeValue) r.push({ text: c.nodeValue, ...st }); continue; }
      if (c.nodeType !== 1) continue;
      const t = c.localName;
      if (t === "br") { r.push({ text: "\n", ...st }); continue; }
      if (t === "img") { const id = /note-image:([0-9a-f-]{36})/.exec(c.getAttribute("src") ?? "")?.[1]; if (id) r.push({ text: "", pic: id }); continue; }
      r.push(...runsOf(c, { ...st, b: st.b || t === "strong" || t === "b", i: st.i || t === "em" || t === "i", u: st.u || t === "u", s: st.s || t === "s" || t === "del", code: st.code || t === "code" }));
    }
    return r;
  };
  const walk = (el, depth = 0) => {
    for (const c of el.children) {
      const t = c.localName;
      if (/^h[1-6]$/.test(t)) out.push({ kind: `h${Math.min(3, Number(t[1]))}`, runs: runsOf(c) });
      else if (t === "p") out.push({ kind: "p", runs: runsOf(c), align: c.style?.textAlign || null });
      else if (t === "ul" || t === "ol") [...c.children].forEach((li, k) => {
        const nested = [...li.children].filter((x) => x.localName === "ul" || x.localName === "ol");
        const own = li.cloneNode(true); own.querySelectorAll("ul, ol").forEach((x) => x.remove());
        const check = li.getAttribute("data-checked");
        out.push({ kind: "li", runs: [{ text: check === "true" ? "☑ " : check === "false" ? "☐ " : t === "ol" ? `${k + 1}. ` : "• " }, ...runsOf(own)], depth });
        nested.forEach((x) => walk({ children: [x] }, depth + 1));
      });
      else if (t === "blockquote") { const before = out.length; walk(c, depth); for (let k = before; k < out.length; k++) out[k].kind = out[k].kind === "p" ? "quote" : out[k].kind; }
      else if (t === "pre") out.push({ kind: "pre", runs: [{ text: c.textContent, code: true }] });
      else if (t === "table") out.push({ kind: "table", rows: [...c.querySelectorAll("tr")].map((tr) => [...tr.children].map((td) => ({ runs: runsOf(td), head: td.localName === "th" }))) });
      else if (t === "hr") out.push({ kind: "p", runs: [{ text: "———" }] });
      else if (t === "div") walk(c, depth);
    }
  };
  walk(doc.body.firstElementChild);
  return out;
}

const rtfText = (s) => String(s).replace(/[\\{}]/g, (m) => "\\" + m).replace(/\n/g, "\\line ").replace(/[^\x00-\x7f]/g, (ch) => `\\u${ch.charCodeAt(0) > 32767 ? ch.charCodeAt(0) - 65536 : ch.charCodeAt(0)}?`);
function toRtf(blocks, pics = new Map()) {
  const run = (r) => r.pic ? picRtf(pics.get(r.pic)) : `{${r.b ? "\\b" : ""}${r.i ? "\\i" : ""}${r.u ? "\\ul" : ""}${r.s ? "\\strike" : ""}${r.code ? "\\f1" : ""} ${rtfText(r.text)}}`;
  const size = { h1: 40, h2: 32, h3: 28 };
  const body = blocks.map((bl) => {
    if (bl.kind === "table") return bl.rows.map((row) => `\\trowd${row.map((_, k) => `\\cellx${(k + 1) * 2400}`).join("")} ${row.map((c) => `\\intbl ${c.runs.map(run).join("")}\\cell`).join(" ")}\\row`).join("\n") + "\\pard";
    const pre = size[bl.kind] ? `\\fs${size[bl.kind]}\\b ` : bl.kind === "li" ? `\\li${360 * (1 + (bl.depth ?? 0))} ` : bl.kind === "quote" ? "\\li720\\i " : bl.align === "center" ? "\\qc " : bl.align === "right" ? "\\qr " : "";
    return `{\\pard${pre}${bl.runs.map(run).join("")}\\par}`;
  }).join("\n");
  return `{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Calibri;}{\\f1 Courier New;}}\\fs22\n${body}\n}`;
}
// (RTF holds PNG and JPEG; sizes in twentieths of a point: 15 to a pixel)
const picRtf = (p) => { if (!p) return ""; const [w, h] = fit(p);
  return `{\\pict\\${p.type === "image/png" ? "pngblip" : "jpegblip"}\\picw${p.w}\\pich${p.h}\\picwgoal${w * 15}\\pichgoal${h * 15} ${hex(p.bytes)}}`; };

const xml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
async function toDocx(blocks, pics = new Map()) {
  const used = [...pics.keys()], rid = (id) => `rIdP${used.indexOf(id) + 1}`;
  // (a picture in its line, at its size: EMU, 9525 to a pixel)
  const drawing = (id) => { const p = pics.get(id); if (!p) return ""; const [w, h] = fit(p), k = used.indexOf(id) + 1;
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${w * 9525}" cy="${h * 9525}"/><wp:docPr id="${k}" name="Picture ${k}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${k}" name="Picture ${k}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid(id)}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w * 9525}" cy="${h * 9525}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`; };
  const run = (r) => r.pic ? drawing(r.pic) : r.text.split("\n").map((t, k) => `${k ? "<w:r><w:br/></w:r>" : ""}<w:r><w:rPr>${r.b ? "<w:b/>" : ""}${r.i ? "<w:i/>" : ""}${r.u ? '<w:u w:val="single"/>' : ""}${r.s ? "<w:strike/>" : ""}${r.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>' : ""}</w:rPr><w:t xml:space="preserve">${xml(t)}</w:t></w:r>`).join("");
  const STY = { h1: "Heading1", h2: "Heading2", h3: "Heading3", quote: "Quote" };
  const para = (bl) => `<w:p><w:pPr>${STY[bl.kind] ? `<w:pStyle w:val="${STY[bl.kind]}"/>` : ""}${bl.kind === "li" ? `<w:ind w:left="${360 * (1 + (bl.depth ?? 0))}"/>` : ""}${bl.align ? `<w:jc w:val="${bl.align === "justify" ? "both" : bl.align}"/>` : ""}</w:pPr>${bl.runs.map(run).join("")}</w:p>`;
  const body = blocks.map((bl) => (bl.kind === "table"
    ? `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="999999"/>`).join("")}</w:tblBorders></w:tblPr>${bl.rows.map((row) => `<w:tr>${row.map((c) => `<w:tc><w:p>${c.runs.map((r) => run({ ...r, b: r.b || c.head })).join("")}</w:p></w:tc>`).join("")}</w:tr>`).join("")}</w:tbl><w:p/>`
    : para(bl))).join("");
  const zip = new JSZip();
  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[...new Set([...pics.values()].map((p) => p.ext))].map((e) => `<Default Extension="${e}" ContentType="image/${e}"/>`).join("")}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`);
  zip.file("_rels/.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file("word/_rels/document.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${used.map((id) => `<Relationship Id="${rid(id)}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${id}.${pics.get(id).ext}"/>`).join("")}</Relationships>`);
  for (const id of used) zip.file(`word/media/${id}.${pics.get(id).ext}`, pics.get(id).bytes);
  const h = (id, name, sz) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="${id.slice(-1) - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${sz}"/></w:rPr></w:style>`;
  zip.file("word/styles.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${h("Heading1", "heading 1", 36)}${h("Heading2", "heading 2", 30)}${h("Heading3", "heading 3", 26)}<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720"/></w:pPr><w:rPr><w:i/></w:rPr></w:style><w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/></w:style></w:styles>`);
  zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`);
  return zip.generateAsync({ type: "blob", mimeType: FORMATS.docx.mime });
}

async function toOdt(blocks, pics = new Map()) {
  // (a picture in its line, at its size: 96 to an inch)
  const frame = (id) => { const p = pics.get(id); if (!p) return ""; const [w, h] = fit(p);
    return `<draw:frame text:anchor-type="as-char" svg:width="${(w / 96).toFixed(3)}in" svg:height="${(h / 96).toFixed(3)}in"><draw:image xlink:href="Pictures/${id}.${p.ext}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame>`; };
  const span = (r) => { if (r.pic) return frame(r.pic); const st = [r.b && "B", r.i && "I", r.u && "U", r.s && "S", r.code && "C"].filter(Boolean).join(""); const t = xml(r.text).replace(/\n/g, "<text:line-break/>"); return st ? `<text:span text:style-name="T${st}">${t}</text:span>` : t; };
  const styles = new Set();
  const note = (r) => { if (r.pic) return frame(r.pic); const st = [r.b && "B", r.i && "I", r.u && "U", r.s && "S", r.code && "C"].filter(Boolean).join(""); if (st) styles.add(st); return span(r); };
  const body = blocks.map((bl) => {
    if (bl.kind === "table") return `<table:table><table:table-column table:number-columns-repeated="${Math.max(1, ...bl.rows.map((r) => r.length))}"/>${bl.rows.map((row) => `<table:table-row>${row.map((c) => `<table:table-cell office:value-type="string"><text:p>${c.runs.map((r) => note({ ...r, b: r.b || c.head })).join("")}</text:p></table:table-cell>`).join("")}</table:table-row>`).join("")}</table:table>`;
    if (/^h\d$/.test(bl.kind)) return `<text:h text:outline-level="${bl.kind[1]}">${bl.runs.map(note).join("")}</text:h>`;
    return `<text:p text:style-name="${bl.kind === "quote" ? "Quote" : bl.kind === "li" ? "List" : bl.align === "center" ? "Center" : bl.align === "right" ? "Right" : "Standard"}">${bl.runs.map(note).join("")}</text:p>`;
  }).join("");
  const auto = [...styles].map((st) => `<style:style style:name="T${st}" style:family="text"><style:text-properties${st.includes("B") ? ' fo:font-weight="bold"' : ""}${st.includes("I") ? ' fo:font-style="italic"' : ""}${st.includes("U") ? ' style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"' : ""}${st.includes("S") ? ' style:text-line-through-style="solid"' : ""}${st.includes("C") ? ' style:font-name="Liberation Mono"' : ""}/></style:style>`).join("")
    + '<style:style style:name="Quote" style:family="paragraph"><style:paragraph-properties fo:margin-left="1cm"/><style:text-properties fo:font-style="italic"/></style:style><style:style style:name="List" style:family="paragraph"><style:paragraph-properties fo:margin-left="0.6cm"/></style:style><style:style style:name="Center" style:family="paragraph"><style:paragraph-properties fo:text-align="center"/></style:style><style:style style:name="Right" style:family="paragraph"><style:paragraph-properties fo:text-align="end"/></style:style>';
  const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" office:version="1.3"';
  const zip = new JSZip();
  zip.file("mimetype", FORMATS.odt.mime, { compression: "STORE" });
  zip.file("META-INF/manifest.xml", `<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>${[...pics].map(([id, p]) => `<manifest:file-entry manifest:full-path="Pictures/${id}.${p.ext}" manifest:media-type="${p.type}"/>`).join("")}</manifest:manifest>`);
  for (const [id, p] of pics) zip.file(`Pictures/${id}.${p.ext}`, p.bytes);
  zip.file("content.xml", `<?xml version="1.0" encoding="UTF-8"?><office:document-content ${NS}><office:automatic-styles>${auto}</office:automatic-styles><office:body><office:text>${body}</office:text></office:body></office:document-content>`);
  return zip.generateAsync({ type: "blob", mimeType: FORMATS.odt.mime });
}
