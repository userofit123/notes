// Files of every kind as notes, and notes as files.
//   read(file)  → { title, type: "plain" | "rich", body, readonly, format }   (Open a file, Copy into Notes, a linked file)
//   write(note, format) → Blob                                               (Save as)
//   writeBack(note, format, kept) → { blob, lost }                           (a linked file: only what was edited changes)
// Markdown and text: a Markdown note. HTML, Word (.docx), OpenDocument (.odt) and RTF: a rich note. PDF and the old Word
// format (.doc) are read only: their words come in, but they can't be written back.
// The big readers (Word, PDF) load only when such a file is opened.
import JSZip from "jszip";
import { cleanHtml, htmlToMarkdown, markdownToHtml, isHtml, noHandlers } from "./noteFormat.js";
import { plainText, pictureIds, safePicture } from "./notebook.js";
import { toBlocks, toBlocksEach, toRtf, toDocx, toOdt, nestLists, MARK } from "./docWrite.js";
import { decoded, encoded, sameBytes, spliced, mark, unmarked, sameBlocks, cleaned, newPictures, outline, trailOf, placedIn, step, packed, unpacked, harmed, seenDocx, seenOdt, seenHtml, seenRtf, docxUnits, docxNumbering, patchDocx, odtUnits, patchOdt, htmlUnits, patchHtml, patchRtf } from "./docKeep.js";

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
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const paragraphs = (text) => text.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("");

// A document is packed: a small file can hold far more than a page has memory for. Its parts are unpacked only up
// to these sizes (bytes: one part's text, and all parts together), well past any real document of 30 MB.
const MOST = { text: 60_000_000, all: 300_000_000 };
async function unpack(b) {
  const zip = await JSZip.loadAsync(b).catch(() => { throw new Error("The file is damaged, or it isn't the kind its name says."); });
  let all = 0;
  const bytes = (name) => new Promise((ok, no) => {
    const f = zip.file(name);
    if (!f) { ok(null); return; }
    const parts = [], most = /\.(xml|rels)$/i.test(name) ? MOST.text : MOST.all;
    let n = 0;
    const st = /** @type {any} */ (f).internalStream("uint8array");
    st.on("data", (x) => {
      n += x.length; all += x.length;
      if (n > most || all > MOST.all) { st.pause(); parts.length = 0; no(Object.assign(new Error("It's too large for Notes once it's unpacked."), { why: "size" })); return; }
      parts.push(x);
    }).on("error", no).on("end", () => { const out = new Uint8Array(n); let at = 0; for (const x of parts) { out.set(x, at); at += x.length; } ok(out); }).resume();
  });
  const doc = async (name) => { const x = await bytes(name); if (!x) return null; const d = new DOMParser().parseFromString(new TextDecoder().decode(x), "application/xml"); return d.getElementsByTagName("parsererror").length ? null : d; };
  return { names: Object.keys(zip.files).filter((n) => !zip.files[n].dir), bytes, doc };
}

// picture(blob, name) → a note's address for it (stores/notebook.js addPicture), or null: pictures inside documents
// keep: also gives `kept`, what writeBack needs to put a change back into this very file (a linked file)
export async function read(file, { name = file?.name, picture = null, keep = false } = {}) {
  const format = formatOf(name);
  if (!format) throw Object.assign(new Error("This kind of file can't be opened."), { why: "kind" });
  const b = await bytesOf(file);
  if (b.length > MAX) throw Object.assign(new Error("It's larger than 30 MB."), { why: "size" });
  const title = titleOf(name), out = (type, body, readonly = false) => ({ title, type, body, readonly, format });
  // (marked: the note's HTML with each paragraph's mark still in it)
  const rich = (marked, more = {}) => { const body = unmarked(marked); return { ...out("rich", body), ...(keep ? { kept: { bytes: b, body, blocks: toBlocks(marked), ...more } } : {}) }; };
  if (format === "md" || format === "txt") {
    const text = decoded(b), body = text.text.replace(/\r\n?/g, "\n");
    // (a file whose bytes can't be told apart again, such as half a letter at its end, or one that
    // isn't a text at all, is only shown)
    return { ...out("plain", body, keep && (!!text.odd || !sameBytes(encoded(text.text, text) ?? [], b))), ...(keep ? { kept: { bytes: b, body, text } } : {}) };
  }
  if (format === "html") {
    const text = decoded(b, { html: true }), doc = new DOMParser().parseFromString(noHandlers(text.text), "text/html");
    const t = doc.querySelector("title")?.textContent?.trim();
    htmlUnits(doc, safePicture).forEach((u, i) => { const m = doc.createTextNode(mark(i)); if (u.nodes[0]) u.nodes[0].before(m); else u.root.prepend(m); });
    doc.querySelectorAll("script, style, noscript, iframe, object, embed").forEach((e) => e.remove());
    return { ...rich(cleanHtml(doc.body?.innerHTML ?? ""), { text }), title: t || title };
  }
  if (format === "docx") { const got = await readDocx(b, picture); return { ...rich(got.html), ...(got.strict ? { readonly: true, why: "It's saved as a “Strict” Word document, which Notes can show but not change. To edit it here, save it in Word as a Word Document (.docx)." } : {}) }; }
  if (format === "odt") return rich(await readOdt(b, picture));
  if (format === "rtf") {
    // (its letters are bytes, in the alphabet it names; some programs write UTF-8 there all the same)
    let rtf = "", utf8 = false;
    for (let i = 0; i < b.length; i += 0x8000) rtf += String.fromCharCode(...b.subarray(i, i + 0x8000));
    if (b.some((x) => x > 127)) try { rtf = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b); utf8 = true; } catch { /* bytes */ }
    const rec = [];
    return rich(readRtf(rtf, { utf8, rec }), { rtf, utf8, rec });
  }
  if (format === "pdf") return out("rich", await readPdf(b), true);
  if (format === "doc") return out("plain", readDoc(b), true);
}

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
async function readDocx(b, picture) {
  const mammoth = (await import("mammoth/mammoth.browser.js")).default;
  const zip = await unpack(b), slim = new JSZip();
  for (const name of zip.names) if (/\.(xml|rels)$/i.test(name) || (picture && /\/media\//i.test(name))) slim.file(name, await zip.bytes(name), { compression: "STORE" });
  const doc = await zip.doc("word/document.xml");
  if (doc) {
    const info = docxNumbering(await zip.doc("word/numbering.xml"), await zip.doc("word/styles.xml")), units = new Map(docxUnits(doc).map((u, i) => [u.root, i]));
    for (const p of [...doc.getElementsByTagNameNS(W, "p")]) {
      const of = info(p), i = units.get(p);
      if (i === undefined) continue;
      const r = doc.createElementNS(W, "w:r"), t = doc.createElementNS(W, "w:t");
      t.textContent = mark(i, of); r.append(t);
      const pr = [...p.children].find((x) => x.localName === "pPr");
      if (pr) pr.after(r); else p.prepend(r);
    }
    slim.file("word/document.xml", new XMLSerializer().serializeToString(doc));
  }
  const convertImage = mammoth.images.imgElement(async (img) => {
    if (!picture) return { src: "" };
    const blob = new Blob([await img.read()], { type: img.contentType });
    return { src: (await picture(blob, "Picture")) ?? "" };
  });
  const deep = [6, 7, 8, 9].flatMap((n) => [["unordered", "ul"], ["ordered", "ol"]].map(([k, tag]) => `p:${k}-list(${n}) => ${"ul|ol > li > ".repeat(n - 1)}${tag} > li:fresh`));
  const { value } = await mammoth.convertToHtml({ arrayBuffer: await slim.generateAsync({ type: "arraybuffer" }) }, { convertImage,
    styleMap: ["u => u", "strike => s", "p[style-name='Title'] => h1:fresh", "p[style-name='Subtitle'] => h2:fresh", ...deep] });
  // (Word's "Strict" kind has its own names for everything in it: it can be shown, not written)
  return { html: cleanHtml(wordLists(value)), strict: doc?.documentElement.namespaceURI !== W };
}
// Word's lists as they are numbered in it: one that starts at 5, two in a row, and checklists (each item's mark tells)
function wordLists(html) {
  const doc = new DOMParser().parseFromString(noHandlers(html), "text/html");
  for (const el of [...doc.querySelectorAll("ul, ol")].reverse()) {
    const made = [];
    let now = null, n = 0;
    for (const li of [...el.children]) {
      const walk = doc.createTreeWalker(li, NodeFilter.SHOW_TEXT), first = walk.nextNode(), m = first && !(first.parentNode.closest("li") !== li) ? MARK.exec(first.nodeValue) : null;
      const kind = m?.[2] || null, num = m?.[3] ? Number(m[3]) : null, task = kind === "todo" || kind === "done", want = task ? "task" : kind ?? now?.kind ?? el.localName;
      if (!now || now.kind !== want || (num !== null && num !== n + 1)) {
        now = { kind: want, el: doc.createElement(want === "ol" ? "ol" : "ul") };
        if (task) now.el.setAttribute("data-type", "taskList");
        if (want === "ol" && num !== null && num !== 1) now.el.setAttribute("start", num);
        made.push(now.el);
      }
      n = num ?? n + 1;
      if (task) { li.setAttribute("data-type", "taskItem"); li.setAttribute("data-checked", String(kind === "done")); }
      now.el.append(li);
    }
    el.replaceWith(...made);
  }
  return doc.body.innerHTML;
}

const O = "urn:oasis:names:tc:opendocument:xmlns:", T = O + "text:1.0", S = O + "style:1.0", FO = O + "xsl-fo-compatible:1.0", TB = O + "table:1.0", XL = "http://www.w3.org/1999/xlink";
// What kind of list each text:list is (its style, or the one of the list it's in, at its depth): { list, start, style }
const odtListKinds = (styles) => (doc) => {
  const by = new Map();
  for (const d of [styles, doc]) for (const s of d?.getElementsByTagNameNS(T, "list-style") ?? []) by.set(s.getAttributeNS(S, "name"), new Map([...s.children].map((l) => [Number(l.getAttributeNS(T, "level")), l])));
  return (el) => {
    let depth = 0, style = null;
    for (let e = el; e?.nodeType === 1; e = e.parentNode) if (e.localName === "list" && e.namespaceURI === T) { depth++; style ||= e.getAttributeNS(T, "style-name"); }
    const l = by.get(style)?.get(depth), sign = l?.getAttributeNS(T, "bullet-char") ?? "";
    const list = l?.localName === "list-level-style-number" && l.getAttributeNS(S, "num-format") ? "ol" : sign === "☐" ? "todo" : /[☑☒✓✔]/.test(sign) && style?.startsWith("Notes") ? "done" : "ul";
    return { list, style, start: Number(l?.getAttributeNS(T, "start-value")) || 1 };
  };
};
// OpenDocument text: content.xml's headings, paragraphs, lists and tables, with bold, italic, underline and strike from
// its styles. Pictures come along when they're in the file.
async function readOdt(b, picture) {
  const zip = await unpack(b), doc = await zip.doc("content.xml");
  if (!doc) throw new Error("This OpenDocument file has no text in it.");
  const styles = await zip.doc("styles.xml"), kindOf = odtListKinds(styles)(doc);
  odtUnits(doc).forEach((u, i) => u.root.prepend(doc.createTextNode(mark(i))));
  const own = new Map();
  for (const d of [styles, doc]) for (const st of d?.getElementsByTagNameNS(S, "style") ?? []) {
    const p = st.getElementsByTagNameNS(S, "text-properties")[0], on = (ns, name, f) => (p?.hasAttributeNS(ns, name) ? f(p.getAttributeNS(ns, name)) : undefined);
    own.set(st.getAttributeNS(S, "name"), { from: d === doc ? null : "named", up: st.getAttributeNS(S, "parent-style-name"), b: on(FO, "font-weight", (v) => v === "bold" || Number(v) >= 600), i: on(FO, "font-style", (v) => v === "italic"), u: on(S, "text-underline-style", (v) => v !== "none"),
      s: on(S, "text-line-through-style", (v) => v !== "none"), sup: on(S, "text-position", (v) => /^(super|[1-9])/.test(v)), sub: on(S, "text-position", (v) => /^(sub|-)/.test(v)) });
  }
  const look = (name, k, left = 9) => { const s = own.get(name); return !s || !left ? false : s[k] ?? look(s.up, k, left - 1); };
  const TAGS = [["b", "strong"], ["i", "em"], ["u", "u"], ["s", "s"], ["sup", "sup"], ["sub", "sub"]];
  const wrap = (html, has) => TAGS.reduce((h, [k, tag]) => (has(k) ? `<${tag}>${h}</${tag}>` : h), html);
  const inline = async (node) => {
    let h = "";
    for (const c of node.childNodes) {
      const t = c.localName;
      if (c.nodeType === 3) h += esc(c.nodeValue);
      else if (c.nodeType !== 1 || t === "annotation" || t === "tracked-changes") continue;
      else if (t === "span") h += wrap(await inline(c), (k) => look(c.getAttributeNS(T, "style-name"), k));
      else if (t === "s") h += " ".repeat(Math.min(200, Number(c.getAttributeNS(T, "c")) || 1));
      else if (t === "tab") h += " ";
      else if (t === "line-break") h += "<br>";
      else if (t === "a") h += `<a href="${esc(c.getAttributeNS(XL, "href") ?? "")}">${await inline(c)}</a>`;
      else if (t === "frame" && c.getElementsByTagNameNS(O + "drawing:1.0", "image").length) {
        const href = c.getElementsByTagNameNS(O + "drawing:1.0", "image")[0].getAttributeNS(XL, "href"), f = href && picture && await zip.bytes(href.replace(/^\.\//, ""));
        if (f) { const src = await picture(new Blob([f]), "Picture"); if (src) h += `<img src="${esc(src)}" alt="Picture">`; }
      } else h += await inline(c);
    }
    return h;
  };
  const ended = new Map(); // (each numbering's last number: a list may go on with it)
  const list = async (el) => {
    const { list: kind, style, start } = kindOf(el), on = el.getAttributeNS(T, "continue-numbering") === "true" ? ended.get(style) : ended.get(el.getAttributeNS(T, "continue-list"));
    let n = (on ?? start - 1), h = "", open = false;
    for (const item of el.children) {
      if (item.localName !== "list-item" && item.localName !== "list-header") continue;
      const at = Number(item.getAttributeNS(T, "start-value")) || 0;
      if (at && at !== n + 1) { n = at - 1; if (open) { h += "</ol>"; open = false; } }
      n++;
      if (!open) { h += kind === "ol" ? `<ol${n !== 1 ? ` start="${n}"` : ""}>` : kind === "ul" ? "<ul>" : '<ul data-type="taskList">'; open = true; }
      h += `<li${kind === "todo" || kind === "done" ? ` data-type="taskItem" data-checked="${kind === "done"}"` : ""}>${await block(item)}</li>`;
      if (kind !== "ol") n = 0;
    }
    if (kind === "ol") { ended.set(style, n); const id = el.getAttribute("xml:id"); if (id) ended.set(id, n); }
    return open ? h + (kind === "ol" ? "</ol>" : "</ul>") : "";
  };
  const block = async (node) => {
    let h = "";
    for (const c of node.childNodes) {
      if (c.nodeType !== 1) continue;
      if (c.localName === "h") { const lv = Math.min(3, Math.max(1, Number(c.getAttributeNS(T, "outline-level")) || 1)); h += `<h${lv}>${await inline(c)}</h${lv}>`; }
      else if (c.localName === "p") { const st = own.get(c.getAttributeNS(T, "style-name")); h += `<p>${wrap(await inline(c), (k) => !st?.from && !!st?.[k])}</p>`; }
      // (a checklist is written as a list for each state in a row: one list again)
      else if (c.localName === "list") h = (h + await list(c)).replace(/<\/li><\/ul><ul data-type="taskList">(?=<li data-type="taskItem")/, (m, at) => (h.endsWith("</li></ul>") && at === h.length - 10 ? "</li>" : m));
      else if (c.localName === "table") {
        let rows = "";
        for (const r of c.getElementsByTagNameNS(TB, "table-row")) { if (r.closest?.("table") && r.closest("table") !== c) continue; let cells = ""; for (const cell of r.children) if (cell.localName === "table-cell") cells += `<td>${await block(cell)}</td>`; rows += `<tr>${cells}</tr>`; }
        h += `<table><tbody>${rows}</tbody></table>`;
      } else if (["section", "text", "body", "office-text"].includes(c.localName) || c.localName === "soft-page-break") h += await block(c);
    }
    return h;
  };
  const body = doc.getElementsByTagNameNS(O + "office:1.0", "text")[0];
  return cleanHtml(body ? await block(body) : "");
}

// RTF: its words, paragraphs, headings, lists, links, tables, bold, italic, underline, strike, sub- and superscript.
// Everything else (fonts, colours, pictures) is left. (Headings and lists as Word and LibreOffice write them: heading
// styles or outline levels, and \ls list paragraphs with their bullet in a \listtext group, functionality audit S-17;
// WordPad's \pntext lists too.)
// Signs that have a name of their own, and the alphabet of each \fcharset (a font's letters are read in it)
const SIGNS = { lquote: "\u2018", rquote: "\u2019", ldblquote: "\u201c", rdblquote: "\u201d", emdash: "\u2014", endash: "\u2013", bullet: "\u2022", emspace: "\u2003", enspace: "\u2002", qmspace: "\u2005", ltrmark: "\u200e", rtlmark: "\u200f", zwj: "\u200d", zwnj: "\u200c", tab: " " };
const CHARSETS = { 0: 1252, 77: 10000, 128: 932, 129: 949, 134: 936, 136: 950, 161: 1253, 162: 1254, 163: 1258, 177: 1255, 178: 1256, 186: 1257, 204: 1251, 222: 874, 238: 1250 };
const PAGES = { 932: "shift_jis", 936: "gbk", 949: "euc-kr", 950: "big5", 874: "windows-874", 866: "ibm866", 10000: "macintosh", 65001: "utf-8" };
const reader = (page) => { try { return new TextDecoder(PAGES[page] ?? `windows-${page}`); } catch { return new TextDecoder("windows-1252"); } };
// The text of the first group that starts with a word, such as {\*\listtable…}
function groupOf(rtf, start) {
  const at = rtf.search(start);
  if (at < 0) return "";
  for (let i = at, d = 0; i < rtf.length; i++) { const c = rtf[i]; if (c === "\\") i++; else if (c === "{") d++; else if (c === "}" && !--d) return rtf.slice(at, i + 1); }
  return rtf.slice(at);
}
// utf8: the text was read as UTF-8, not byte by byte. rec: filled with where each letter stands (docKeep.js patchRtf)
export function readRtf(rtf, how) { const go = rtfReader(rtf, how); for (;;) { const x = go.next(); if (x.done) return x.value; } }
// The same, a stretch at a time. words: false: only where each letter stands
function* rtfReader(rtf, { utf8 = false, rec = null, words = true } = {}) {
  let out = "", para = "", i = 0, skipChars = 0;
  const stack = [], st = { b: false, i: false, u: false, s: false, v: "", look: "", skip: 0, uc: 1, font: null, href: null, inst: null, field: null };
  // the paragraph's own settings, from \pard to the end of the paragraph
  const plainPara = () => ({ list: null, pn: null, level: 0, heading: 0, cell: false });
  let pp = plainPara();
  const headings = new Map(), fonts = new Map(), page = Number(/\\ansicpg(\d+)/.exec(rtf.slice(0, 2000))?.[1]) || 1252;
  const styles = groupOf(rtf, /\{\\stylesheet\b/);
  for (const g of styles.match(/\{[^{}]{1,600}\}/g) ?? []) { const m = /\\s(\d+)\b/.exec(g), h = m && /\b(?:heading|titre|überschrift|kop|rubrik|otsikko|encabezado|titolo)\s*(\d)\s*;\s*\}$/i.exec(g); if (h) headings.set(Number(m[1]), Number(h[1])); }
  for (const m of groupOf(rtf, /\{\\fonttbl\b/).matchAll(/\\f(\d+)(?!\d)([^;{}]{0,200})/g)) { const cs = /\\fcharset(\d+)/.exec(m[2])?.[1]; if (cs !== undefined && CHARSETS[cs]) fonts.set(Number(m[1]), CHARSETS[cs]); }
  const deff = Number(/\\deff(\d+)/.exec(rtf.slice(0, 2000))?.[1] ?? NaN);
  // lists: \ls → its levels, each { list, start }
  const lists = new Map(), lsOf = new Map(), counts = new Map();
  for (const g of groupOf(rtf, /\{\\\*\\listtable\b/).split(/\{\\list(?=[\\{\s])/).slice(1)) {
    const id = /\\listid(-?\d+)/.exec(g)?.[1];
    lists.set(id, g.split(/\{\\listlevel\b/).slice(1).map((l) => { const nfc = Number(/\\levelnfc(\d+)/.exec(l)?.[1] ?? 0), sign = Number(/\\leveltext[^;}]*?\\u(\d+)/.exec(l)?.[1]);
      return { list: nfc === 255 ? null : nfc !== 23 ? "ol" : sign === 9744 ? "todo" : [9745, 9746, 10003, 10004].includes(sign) ? "done" : "ul", start: Number(/\\levelstartat(\d+)/.exec(l)?.[1] ?? 1) }; }));
  }
  for (const g of groupOf(rtf, /\{\\\*?\\?listoverridetable\b/).split(/\{\\listoverride(?=[\\{\s])/).slice(1)) {
    const over = g.split(/\{\\lfolevel\b/).slice(1).map((l) => (/\\listoverridestartat/.test(l) ? Number(/\\levelstartat(\d+)/.exec(l)?.[1] ?? NaN) : NaN));
    lsOf.set(Number(/\\ls(\d+)/.exec(g)?.[1]), (lists.get(/\\listid(-?\d+)/.exec(g)?.[1]) ?? []).map((l, k) => ({ ...l, start: over[k] >= 0 ? over[k] : l.start })));
  }
  const open = () => [st.href && `a href="${esc(st.href)}"`, st.b && "strong", st.i && "em", st.u && !st.href && "u", st.s && "s", st.v].filter(Boolean);
  let shown = [];
  const shut = () => shown.slice().reverse().map((t) => `</${t.split(" ")[0]}>`).join("");
  const sync = () => { const want = open(); if (want.join() === shown.join()) return; para += shut() + want.map((t) => `<${t}>`).join(""); shown = want; };
  // (how a letter looks: what the note shows, and the rest; out: how many groups end before the one of its link does)
  const now = () => ({ b: st.b, i: st.i, u: st.u, s: st.s, v: st.v, look: st.look, href: st.href ?? undefined, out: st.href ? stack.length - st.field.depth + 1 : 0 });
  const put = (t, from, to) => { if (words) { sync(); para += esc(t); } if (rec) for (const ch of t.split("")) rec.push({ ch, from, to, uc: st.uc, ...now() }); };
  // (a paragraph's end, with how letters look from there on; pard: where its settings begin, and how letters looked there)
  const ended = (par, from) => rec?.push({ ch: "\u2029", end: true, par, from, to: i, pard, depth: stack.length, uc: st.uc, ...now() });
  let pard = null;
  const text = (t, from) => { if (st.inst) { st.inst.words += t; return; } if (st.skip) return; if (skipChars) { skipChars--; if (rec?.length) rec.at(-1).to = i; return; } put(t, from, i); };
  // a letter as a byte: some alphabets take two for one letter
  let half = null;
  const byte = (v, from) => {
    if (st.inst || st.skip || skipChars) { text(String.fromCharCode(v), from); return; }
    const pg = fonts.get(st.font ?? deff) ?? page;
    half ??= { dec: reader(pg), from };
    const t = half.dec.decode(new Uint8Array([v]), { stream: true });
    if (t) { put(t, half.from, i); half = null; }
  };
  const close = () => { para += shut(); shown = []; const p = para; para = ""; return p; };
  // lists, and a table's rows, are gathered until a paragraph of another kind comes
  let list = null, rows = null, row = null, cellParas = [];
  const listHtml = (items) => nestLists(items, { open: (b) => (b.list === "ol" ? `<ol${b.n !== 1 ? ` start="${b.n}"` : ""}>` : b.list === "ul" ? "<ul>" : '<ul data-type="taskList">'), close: (b) => (b.list === "ol" ? "</ol>" : "</ul>"),
    start: (b) => (b.list === "task" ? `<li data-type="taskItem" data-checked="${b.done}">` : "<li>"), end: () => "</li>", body: (b) => b.p });
  const flushList = () => { if (!list) return; const html = listHtml(list), { cell } = list; list = null; if (cell) cellParas.push(html); else out += html; };
  const item = (p, cell) => {
    const depth = Math.min(Math.max(0, pp.level), 8), lv = pp.list !== null ? lsOf.get(pp.list)?.[depth] : pp.pn, kind = lv?.list ?? "ul", key = pp.list ?? "pn";
    const n = (counts.get(`${key} ${depth}`) ?? (lv?.start ?? 1) - 1) + 1;
    counts.set(`${key} ${depth}`, n);
    for (let d = depth + 1; d < 9; d++) counts.delete(`${key} ${d}`);
    const task = kind === "todo" || kind === "done";
    if (list && list.cell !== cell) flushList();
    (list ??= Object.assign([], { cell })).push({ depth, list: task ? "task" : kind, done: kind === "done", n, of: kind === "ol" ? key : kind === "ul" ? "ul" : "task", p: `<p>${p}</p>` });
  };
  const flushTable = () => { if (!rows) return; if (row?.length) rows.push(row); out += `<table>${rows.map((r) => `<tr>${r.map((c) => `<td>${c || "<p></p>"}</td>`).join("")}</tr>`).join("")}</table>`; rows = null; row = null; };
  const isListed = () => !pp.heading && (pp.list !== null ? lsOf.get(pp.list)?.[pp.level]?.list !== null : !!pp.pn);
  const endPara = () => {
    // (LibreOffice gives its headings a list too, one without numbers)
    const p = close(), listed = isListed();
    if (!listed) flushList();
    if (!pp.cell) flushTable();
    if (listed) { item(p, pp.cell); return; }
    if (pp.cell) { cellParas.push(`<p>${p}</p>`); return; }
    // (a heading's own boldness comes with its style: not kept as bold words)
    out += pp.heading ? `<h${pp.heading}>${p.replace(/<\/?strong>/g, "")}</h${pp.heading}>` : `<p>${p}</p>`;
  };
  const endCell = () => { const p = close(); const listed = isListed(); if (p && listed) item(p, true); flushList(); if ((p && !listed) || !cellParas.length) cellParas.push(`<p>${p}</p>`); rows ??= []; row ??= []; row.push(cellParas.join("")); cellParas = []; };
  const endRow = () => { if (row) { rows ??= []; rows.push(row); } row = null; };
  const SKIP = new Set(["fonttbl", "colortbl", "stylesheet", "info", "pict", "header", "footer", "footnote", "listtable", "listoverridetable", "rsidtbl", "generator", "themedata", "datastore", "latentstyles", "xmlnstbl", "listtext", "pntext", "pn", "headerl", "headerr", "headerf", "footerl", "footerr", "footerf", "object", "shp", "nonshppict"]);
  const LOOK = new Set("f fs cf cb highlight chcbpat chshdng expnd expndtw charscalex kerning caps scaps up dn outl shad embo impr cs uld uldb ulwave v".split(" "));
  const word = /\\([a-z]+)(-?\d+)? ?|\\'([0-9a-f]{2})|\\([^])/iy;
  for (let rest = 100_000; i < rtf.length;) {
    if (i > rest) { rest = i + 100_000; yield; }
    const c = rtf[i], from = i;
    if (c === "{") { skipChars = 0; stack.push({ ...st }); i++; if (rtf.startsWith("\\*", i)) { st.skip++; } continue; }
    if (c === "}") { skipChars = 0; half = null; Object.assign(st, stack.pop() ?? st); i++; continue; }
    if (c === "\\") {
      word.lastIndex = i;
      const m = word.exec(rtf);
      if (!m) { i++; continue; }
      i += m[0].length;
      if (m[3]) { byte(parseInt(m[3], 16), from); continue; }
      if (m[4]) { if (m[4] === "\n" || m[4] === "\r") { if (!st.skip) { endPara(); ended(true, from); } } else if ("\\{}".includes(m[4])) text(m[4], from); else if (m[4] === "~") text("\u00a0", from); else if (m[4] === "_") text("\u2011", from); continue; }
      const w = m[1], n = m[2] === undefined ? null : Number(m[2]);
      if (w === "bin") { i += Math.max(0, n ?? 0); continue; }
      // a link: its address in one group ({\*\fldinst HYPERLINK "…"}), its words in the next (\fldrslt)
      if (w === "field" && !st.skip) { st.field = { words: "", depth: stack.length }; continue; }
      if (w === "fldinst") { if (st.field && st.skip <= 1) st.inst = st.field; else st.skip++; continue; }
      if (w === "fldrslt") { const href = /^\s*HYPERLINK\s+"([^"]*)"/i.exec(st.field?.words ?? "")?.[1]; if (href) st.href = href; continue; }
      if (st.inst) continue;
      if (w === "pnlvlblt") { pp.pn = { list: "ul", start: 1 }; continue; }
      if (w === "pnlvlbody") { pp.pn = { list: "ol", start: 1 }; continue; }
      if (w === "pnstart" && pp.pn) { pp.pn.start = n ?? 1; continue; }
      if (SKIP.has(w)) { st.skip++; continue; }
      if (st.skip) continue;
      if (Object.hasOwn(SIGNS, w)) { text(SIGNS[w], from); continue; }
      if (w === "par" || w === "sect") { endPara(); ended(w === "par", from); }
      else if (w === "line") { para += "<br>"; rec?.push({ ch: "\n", from, to: i, ...now() }); }
      else if (w === "cell") { endCell(); ended(false, from); }
      else if (w === "row") endRow();
      else if (w === "pard") { pp = plainPara(); if (rec) pard = { from, depth: stack.length, uc: st.uc, ...now() }; }
      else if (w === "intbl") pp.cell = true;
      else if (w === "ls") pp.list = n || null;
      else if (w === "ilvl") pp.level = n ?? 0;
      else if (w === "outlinelevel" && n !== null && n < 6) pp.heading = n + 1;
      else if (w === "s" && n !== null && headings.has(n)) pp.heading = Math.min(6, headings.get(n));
      else if (w === "f") st.font = n;
      else if (w === "b") st.b = n !== 0; else if (w === "i") st.i = n !== 0; else if (w === "ul") st.u = n !== 0; else if (w === "ulnone") st.u = false; else if (w === "strike") st.s = n !== 0;
      else if (w === "super") st.v = n === 0 ? "" : "sup"; else if (w === "sub") st.v = n === 0 ? "" : "sub"; else if (w === "nosupersub") st.v = "";
      else if (w === "plain") Object.assign(st, { b: false, i: false, u: false, s: false, v: "", font: null, look: "" });
      else if (w === "uc" && n !== null) st.uc = n;
      // (\uN, then the plain stand-in for older readers, which is skipped: "?" or an escaped one, \'3f)
      else if (w === "u" && n !== null) { text(String.fromCharCode(n < 0 ? n + 65536 : n), from); if (!st.skip) skipChars = st.uc; }
      if (rec && LOOK.has(w)) st.look = [...st.look.split(" ").filter((x) => x.replace(/-?\d+$/, "") !== w), n === 0 && w !== "f" ? "" : w + (n ?? "")].filter(Boolean).sort().join(" ");
      continue;
    }
    i++;
    if (c === "\r" || c === "\n") continue;
    const v = c.charCodeAt(0);
    if (half || (!utf8 && v > 127 && v < 256)) byte(v, from); else text(c, from);
  }
  if (para) endPara();
  flushList(); flushTable();
  return !words ? "" : cleanHtml(out.replace(/<p><\/p>(?=<p><\/p>)/g, ""));
}

async function readPdf(b) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = (await import("./pdfWorker.js?worker&url")).default;
  const pdf = await pdfjs.getDocument({ data: b }).promise;
  let html = "";
  for (let p = 1; p <= Math.min(pdf.numPages, 500); p++) {
    const page = await pdf.getPage(p), tc = await page.getTextContent();
    let lines = [], y = null, line = "";
    for (const it of /** @type {any[]} */ (tc.items)) {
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
// picture(id) → the picture's Blob, or null. Save as puts a note's pictures in the file (functionality audit S-13).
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
  if (format === "docx") return toDocx(blocks, pics, f.mime);
  if (format === "odt") return toOdt(blocks, pics, f.mime);
}
// A linked file's note, back into the file as it was read (kept: what read() gave with it). Only what was edited changes
// in it: the rest of the file stays as it is, and an unchanged note gives the very same bytes. lost: something of the
// file's own couldn't be kept, so the person is asked first; goes: what that is in this file, in their words, or
// { alphabet } when a letter isn't in the alphabet the file is written in.
export async function writeBack(n, format, kept, { picture = storePicture } = {}) {
  const f = FORMATS[format], out = (bytes, lost = false, goes = /** @type {any} */ ([])) => ({ blob: bytes instanceof Blob ? bytes : new Blob([bytes], { type: f.mime }), lost: !!lost, goes });
  if (n.body === kept.body) return out(kept.bytes);
  if (format === "md" || format === "txt") {
    const text = spliced(kept.text.text, format === "md" ? mdOf(n) : n.type === "plain" ? n.body : plainText(mdOf(n))), bytes = encoded(text, kept.text);
    return bytes ? out(bytes) : out(encoded(text, { enc: "utf-8", bom: new Uint8Array() }), true, { alphabet: kept.text.enc });
  }
  const { olds, news: plain, trail } = await trailAt(n, kept), news = placedIn(plain, trail);
  if (sameBlocks(olds, news)) return out(kept.bytes);
  await breath();
  const some = (ids) => picturesOf([...ids].map((id) => `note-image:${id}`).join(" "), picture, format === "html" ? null : format === "rtf" ? KINDS.slice(0, 2) : KINDS);
  kept.seen ??= await seenOf(format, kept.bytes, kept);
  // (whatever wrote it: the file is read again before it's saved, to see that nothing anyone left alone is another way)
  // (words from before with no trail, changed in more than one place: nobody can say what became of which, so it's asked)
  const safe = async (bytes, rtf) => { await breath(); const now = await seenOf(format, bytes, rtf); await breath(); const why = trail.unsure ? "more than one change at once" : harmed(kept.seen, now, olds, news); if (why) console.debug("linked file, not placed:", why); return !why; };
  if (format === "rtf") {
    const got = patchRtf(kept.rtf, kept.rec, olds, news), rec = [], body = got && await inSlices(rtfReader(got.rtf, { utf8: kept.utf8, rec, words: got.check }));
    const fits = got && (!got.check || outline(toBlocks(body)) === outline(news)) && await safe(null, { rtf: got.rtf, rec });
    return fits ? out(kept.utf8 ? new TextEncoder().encode(got.rtf) : Uint8Array.from(got.rtf, (c) => c.charCodeAt(0))) : out(await write(n, "rtf", { picture }), true, await goesFrom(format, kept));
  }
  const patch = async (pics, all = false) => {
    if (format === "docx") return patchDocx(kept.bytes, olds, news, pics, f.mime, all);
    if (format === "odt") return patchOdt(kept.bytes, olds, news, pics, f.mime, odtListKinds(await (await unpack(kept.bytes)).doc("styles.xml")), all);
    const data = (id) => (pics.has(id) ? `data:${pics.get(id).type};base64,${base64(pics.get(id).bytes)}` : /^[0-9a-f-]{36}$/.test(id) ? `note-image:${id}` : id);
    const got = patchHtml(noHandlers(kept.text.text), olds, news, { pic: safePicture, data, all, whole: () => withData(cleanHtml(htmlOf(n)), pics) });
    return { blob: encoded(got.text.replaceAll("data-was-on", "on"), kept.text, { html: true }), lost: got.lost, check: got.check };
  };
  let got = await patch(await some(newPictures(olds, news)));
  // (more than words changed: that it says what the note says, too. A picture in it only counts as one: which it is, isn't compared)
  const bytes = new Uint8Array(await new Blob([got.blob]).arrayBuffer()), says = async () => { const ok = outline(toBlocks((await read(bytes, { name: `x.${f.ext}`, picture: async () => "note-image:00000000-0000-4000-8000-000000000000" })).body)) === outline(news); if (!ok) console.debug("linked file, not placed: reads back otherwise"); return ok; };
  if ((got.lost && got.lost !== "code") || !(await safe(bytes)) || (got.check && !(await says()))) got = await patch(await some(pictureIds(n.body)), true);
  return out(got.blob, got.lost, got.lost ? await goesFrom(format, kept, got.lost) : []);
}
// What is seen of a file's text, for the last look before it's saved (docKeep.js harmed). rtf: { rtf, rec } for RTF
async function seenOf(format, bytes, rtf) {
  if (format === "rtf") return seenRtf(rtf.rtf, rtf.rec);
  if (format === "html") return seenHtml(new DOMParser().parseFromString(decoded(bytes, { html: true }).text, "text/html"), safePicture);
  const zip = await unpack(bytes);
  return format === "docx" ? seenDocx(await zip.doc("word/document.xml"), await zip.doc("word/styles.xml"), await zip.doc("word/_rels/document.xml.rels")) : seenOdt(await zip.doc("content.xml"), await zip.doc("styles.xml"));
}
// A linked document's text as the editor has it now, each time it changes: one step at a time it's plain which letter is
// which (docKeep.js). The texts only wait here until they're looked at; one that types on where the last stopped takes its place.
// before: the words before the caret, where that is known (docKeep.js step)
export function follow(n, kept, rough = false, before = null) {
  if (!kept?.blocks) return;
  const wait = (kept.wait ??= []), on = kept.on ?? kept, last = wait.at(-1) ?? on, was = wait.at(-2) ?? on;
  if (last.body === n.body) return;
  if (wait.length && !rough && !last.rough && !last.held) {
    const ends = (a, b) => { const most = Math.min(a.length, b.length); let p = 0, s = 0; while (p < most && a[p] === b[p]) p++; while (s < most - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++; return [p, s]; };
    const [p1, s1] = ends(was.body, last.body), [p2, s2] = ends(last.body, n.body), end = last.body.length - s1;
    // (only letters put in, in a place that is sure, and then more right after them)
    if (p1 + s1 === was.body.length && end > p1 && last.body[end - 1] !== was.body[p1 - 1] && p2 === end && p2 + s2 === last.body.length) wait.pop();
  }
  wait.push({ type: n.type, body: n.body, rough, before });
  // (never many at once: each change takes one that waits along)
  if (wait.length > 3) goOn(kept);
}
const first = (kept) => (kept.first ??= (() => { const trail = trailOf(kept.blocks); return { olds: placedIn(kept.blocks, trail), trail }; })());
// A text's blocks: a paragraph that was there a moment ago is the one it was then, and isn't read again
function blocksOf(x, kept) {
  const html = htmlOf(x), had = kept.parts ?? new Map(), parts = new Map(), pieces = inPieces(html), times = new Map();
  const names = pieces.map((p) => { const n = (times.get(p) ?? 0) + 1; times.set(p, n); return n > 1 ? `${n} ${p}` : p; }), fresh = pieces.flatMap((p, i) => (had.has(names[i]) ? [] : [i])), read = toBlocksEach(fresh.map((i) => pieces[i])), made = new Map(fresh.map((i, k) => [i, read[k]]));
  names.forEach((name, i) => parts.set(name, had.get(name) ?? cleaned(made.get(i) ?? [])));
  kept.parts = parts;
  return [...parts.values()].flat();
}
// A text's HTML in its outermost elements (all of it in one piece where it isn't plain which those are)
function inPieces(html) {
  const out = [], tag = /<(\/?)([a-z][\w-]*)(?:"[^"]*"|'[^']*'|[^"'>])*>/gi;
  let depth = 0, from = 0;
  for (let m; (m = tag.exec(html));) {
    if (!depth && !m[1] && m.index > from) return [html];
    if (/^(?:br|img|hr|input|col|wbr)$/i.test(m[2])) { if (!depth) { out.push(html.slice(from, tag.lastIndex)); from = tag.lastIndex; } continue; }
    depth += m[1] ? -1 : 1;
    if (depth < 0) return [html];
    if (!depth) { out.push(html.slice(from, tag.lastIndex)); from = tag.lastIndex; }
  }
  return depth || html.slice(from).trim() ? [html] : out;
}
// The trail goes on by one text that waits
function goOn(kept) {
  const x = kept.wait.shift(), { trail } = first(kept), on = (kept.on ??= { body: kept.body, trail }), news = blocksOf(x, kept);
  kept.on = { body: x.body, news, trail: step(on.trail, news, trail, x.rough, x.before) };
  if (x.held) x.held(kept.on);
}
function trailOn(kept) { const { olds } = first(kept); while (kept.wait?.length) goOn(kept); return { olds, news: kept.blocks, trail: kept.first.trail, ...kept.on }; }
// The same for a text that's being saved, with a breath between two changes (what is typed meanwhile comes after it)
async function trailAt(n, kept) {
  follow(n, kept, true); // (handed over already, unless it's from before)
  const last = kept.wait?.at(-1); let at = null;
  if (!last) return trailOn(kept);
  last.held = (on) => { at = on; };
  while (!at && kept.wait.length) { goOn(kept); await breath(); }
  if (!at) return trailOn(kept);
  return { olds: first(kept).olds, ...at };
}
// Between two pieces of work: what was typed or touched meanwhile goes first
const breath = () => new Promise((go) => { if (typeof MessageChannel === "undefined") { setTimeout(go); return; } const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); go(); }; c.port2.postMessage(0); });
async function inSlices(work) { for (;;) { const x = work.next(); if (x.done) return x.value; await breath(); } }
// The trail, to keep with words that wait for their file (null: a long Markdown text, which would hold up the keys each
// time: once they're taken up again, it's asked before they're saved), and taken up again
export function trailFor(n, kept) { if (!kept?.blocks || (n.type !== "rich" && n.body.length > 20_000)) return null; follow(n, kept); return packed(trailOn(kept).trail); }
export function takeUp(n, kept, trail) {
  if (!kept?.blocks) return;
  const news = trail && blocksOf(n, kept), t = trail && unpacked(trail, news, first(kept).trail);
  if (t) { kept.wait = []; kept.on = { body: n.body, news, trail: t }; } else follow(n, kept, true);
}
// What a file has that goes when its text is written again: [words for the person]
/** @param {string} format @param {any} kept @param {boolean | string} [lost] */
async function goesFrom(format, kept, lost = true) {
  if (lost === "code") return ["the way the page's own code is written"];
  const text = format === "rtf" ? kept.rtf : format === "html" ? kept.text.text.replace(/^[^]*?<body\b/i, "<body") : new TextDecoder().decode((await (await unpack(kept.bytes)).bytes(format === "docx" ? "word/document.xml" : "content.xml")) ?? new Uint8Array());
  const tags = new Set(Array.from(text.matchAll(format === "rtf" ? /\\([a-z]+)/g : /<([a-z][\w:-]*)/gi), (m) => m[1].toLowerCase())), any = (...l) => l.some((x) => tags.has(x));
  const all = { docx: [["tracked changes", any("w:ins", "w:del", "w:movefrom", "w:moveto")], ["comments", any("w:commentreference")], ["footnotes", any("w:footnotereference", "w:endnotereference")], ["text boxes", any("w:txbxcontent")],
    ["form fields", any("w:ffdata", "w:text", "w:dropdownlist", "w:combobox", "w:date", "w14:checkbox")], ["the contents list", /<w:instrText[^>]*>\s*TOC\b/.test(text)], ["equations", any("m:omath")], ["charts", any("c:chart")],
    ["separate sections", (text.match(/<w:sectPr\b/g) ?? []).length > 1], ["fonts and colors", any("w:rfonts", "w:color", "w:sz", "w:highlight")]],
  odt: [["tracked changes", any("text:tracked-changes")], ["comments", any("office:annotation")], ["footnotes", any("text:note")], ["text boxes", any("draw:text-box")], ["form fields", any("form:form", "text:text-input", "text:drop-down")],
    ["the contents list", any("text:table-of-content")], ["equations and charts", any("draw:object")], ["fonts and colors", /\s(?:style:font-name|fo:color|fo:font-size)=/.test(text)]],
  rtf: [["tracked changes", any("revised", "deleted")], ["comments", any("annotation")], ["footnotes", any("footnote")], ["text boxes", any("shp", "do")], ["form fields", any("formfield")], ["pictures", any("pict")], ["headers and footers", any("header", "footer", "headerl", "headerr", "footerl", "footerr")], ["fonts and colors", /\\(?:cf[1-9]|fs\d)/.test(text)]],
  html: [["scripts", any("script")], ["forms", any("form", "input", "select", "textarea", "button")], ["videos and other embedded parts", any("video", "audio", "iframe", "object", "embed", "canvas", "svg")], ["pictures Notes doesn't show", /<img\b(?![^>]*\ssrc\s*=\s*["']?(?:data:|note-image:))/i.test(text)], ["styles", /\s(?:class|style|id)\s*=/i.test(text)]] }[format];
  return [...all.filter((x) => x[1]).map((x) => x[0]), format === "html" ? "the page's layout" : "its own spacing and layout"];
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
// a picture's place in a Markdown or HTML file: the picture itself, as a data: address
const withData = (text, pics) => (pics.size ? text.replace(/note-image:([0-9a-f-]{36})/g, (m, id) => (pics.has(id) ? `data:${pics.get(id).type};base64,${base64(pics.get(id).bytes)}` : m)) : text);

