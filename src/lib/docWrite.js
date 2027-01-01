// A note's text as a document: its blocks, and the Word, OpenDocument and RTF made of them. lib/docFiles.js writes new
// files with it (Save as); lib/docKeep.js makes only the changed pieces of a linked file.
import JSZip from "jszip";

// ---- blocks ----
// A rich note's HTML as simple blocks, in reading order:
//   { kind: "p" | "h1".."h3" | "li" | "quote" | "pre" | "hr", runs, align }
//   { kind: "table", rows: [[{ head, blocks }]] }
// A list's item also has list ("ul" | "ol" | "todo" | "done"), depth, n (its number), of (which list), and cont for a
// further paragraph of the same item. A run: { text, b, i, u, s, code, sup, sub, href, color, back, size, font } or { text: "", pic }.
// src: which piece of a linked file a block came from (its mark, lib/docKeep.js), where there is one.
export const MARK = /\uE000nb(\d+)(?:,([a-z]*),(-?\d*))?\uE001/;
const BLOCKS = new Set("address article aside blockquote body center dd details div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section summary table tbody td tfoot th thead tr caption ul".split(" "));
export const isBlock = (el) => el.nodeType === 1 && BLOCKS.has(el.localName);
export function toBlocks(html, title = "") {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const out = title ? [{ kind: "h1", runs: [{ text: title }] }] : [];
  let lists = 0;
  const runsOf = (nodes, st = {}) => {
    const r = [];
    for (const c of nodes) {
      if (c.nodeType === 3) { if (c.nodeValue) r.push({ text: c.nodeValue, ...st }); continue; }
      if (c.nodeType !== 1) continue;
      const t = c.localName, css = c.style;
      if (t === "br") { r.push({ text: "\n", ...st }); continue; }
      if (t === "img") { const src = c.getAttribute("src") ?? "", pic = /note-image:([0-9a-f-]{36})/.exec(src)?.[1] ?? src; if (pic) r.push({ text: "", pic }); continue; }
      const on = { ...st };
      if (t === "strong" || t === "b") on.b = true;
      if (t === "em" || t === "i") on.i = true;
      if (t === "u") on.u = true;
      if (t === "s" || t === "del") on.s = true;
      if (t === "code") on.code = true;
      if (t === "sup") on.sup = true;
      if (t === "sub") on.sub = true;
      if (t === "a" && c.getAttribute("href")) on.href = c.getAttribute("href");
      if (t === "mark") on.back = css.backgroundColor || "#ffff00";
      if (t === "span") { if (css.color) on.color = css.color; if (css.fontSize) on.size = css.fontSize; if (css.fontFamily) on.font = css.fontFamily; }
      r.push(...runsOf(c.childNodes, on));
    }
    return r;
  };
  const add = (to, b) => {
    const ids = [];
    for (const r of b.runs) for (let m; (m = MARK.exec(r.text));) { ids.push(Number(m[1])); r.text = r.text.slice(0, m.index) + (b.kind === "pre" ? r.text.slice(m.index + m[0].length) : r.text.slice(m.index + m[0].length).trimStart()); }
    b.runs = b.runs.filter((r) => r.text || r.pic);
    if (ids.length === 1) b.src = ids[0];
    to.push(b);
  };
  // (words beside blocks, a div's or a cell's own, are a paragraph)
  const walk = (nodes, to, depth, para) => {
    let line = [];
    const flush = () => { if (line.some((x) => x.nodeType === 1 || x.nodeValue?.trim())) para(runsOf(line), null); line = []; };
    for (const c of nodes) {
      const t = c.localName;
      if (c.nodeType === 1 && t === "label") continue;
      if (!isBlock(c)) { line.push(c); continue; }
      flush();
      const align = c.style.textAlign || null;
      if (t === "p") para(runsOf(c.childNodes), align);
      else if (/^h[1-6]$/.test(t)) add(to, { kind: `h${Math.min(3, Number(t[1]))}`, runs: runsOf(c.childNodes), align });
      else if (t === "ul" || t === "ol") list(c, to, depth);
      else if (t === "blockquote") { const before = to.length; walk(c.childNodes, to, depth, (runs, al) => add(to, { kind: "p", runs, align: al })); for (const b of to.slice(before)) if (b.kind === "p") b.kind = "quote"; }
      else if (t === "pre") add(to, { kind: "pre", runs: [{ text: c.textContent, code: true }], align: null });
      else if (t === "hr") to.push({ kind: "hr", runs: [{ text: "———" }], align: null });
      else if (t === "table") to.push({ kind: "table", rows: [...c.querySelectorAll("tr")].filter((tr) => tr.closest("table") === c).map((tr) => [...tr.children].map((td) => {
        const blocks = [];
        walk(td.childNodes, blocks, 0, (runs, al) => add(blocks, { kind: "p", runs, align: al }));
        return { head: td.localName === "th", blocks };
      })) });
      else walk(c.childNodes, to, depth, para);
    }
    flush();
  };
  const list = (el, to, depth) => {
    const of = ++lists;
    let n = Number(el.getAttribute("start") ?? 1);
    for (const li of el.children) {
      const check = li.getAttribute("data-checked"), it = { list: check === "true" ? "done" : check === "false" ? "todo" : el.localName, depth, n: n++, of };
      let first = true;
      const para = (runs, align) => { add(to, { kind: "li", ...it, ...(first ? {} : { cont: true }), runs, align }); first = false; };
      const kids = [...li.childNodes], own = kids.find((x) => x.nodeType === 1 ? x.localName !== "label" : x.nodeValue?.trim());
      if (!own || own.localName === "ul" || own.localName === "ol") para([], null);
      walk(kids, to, depth + 1, para);
    }
  };
  walk(doc.body.firstElementChild.childNodes, out, 0, (runs, align) => add(out, { kind: "p", runs, align }));
  return out;
}
// Word and RTF have no second paragraph in a list's item: it follows on a new line
export const joined = (blocks) => {
  const out = [];
  for (const b of blocks) { const last = out.at(-1); if (b.cont && last?.kind === "li" && last.of === b.of) last.runs = [...last.runs, { text: "\n" }, ...b.runs]; else out.push({ ...b }); }
  return out;
};
const cellOf = (c) => c.blocks.map((b) => (c.head && b.runs ? { ...b, runs: b.runs.map((r) => ({ ...r, b: true })) } : b));

// ---- looks ----
const hexOf = (c) => {
  const m = /^#([0-9a-f]{6})$/i.exec(c ?? "") ?? /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c ?? "");
  return !m ? null : m.length === 2 ? m[1].toLowerCase() : m.slice(1, 4).map((x) => Math.min(255, Number(x)).toString(16).padStart(2, "0")).join("");
};
const points = (s) => { const m = /^([\d.]+)(px|pt)$/.exec(s ?? ""); return m ? Math.round(Number(m[1]) * (m[2] === "px" ? 0.75 : 1) * 2) / 2 : null; };
const faceOf = (r) => (r.code || /mono|menlo/i.test(r.font ?? "") ? "Consolas" : /georgia|times/i.test(r.font ?? "") ? "Georgia" : /segoe print/i.test(r.font ?? "") ? "Segoe Print" : null);
// the size a picture is shown at: as it is, at most the page's width (6.5 inches at 96 per inch)
const fit = (p) => { const k = Math.min(1, 624 / p.w); return [Math.round(p.w * k), Math.round(p.h * k)]; };
const hex = (bytes) => Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");
// (characters XML can't hold, and half an emoji, are left out: one of them makes the whole document unreadable)
// eslint-disable-next-line no-control-regex -- (those very characters)
export const clean = (s) => String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|\p{Surrogate}/gu, "");
export const xml = (s) => clean(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const LEVELS = [0, 1, 2, 3, 4, 5, 6, 7, 8], level = (b) => Math.min(8, b.depth ?? 0);
const SIGN = { ul: "•", todo: "☐", done: "☑" };

// ---- RTF ----
// eslint-disable-next-line no-control-regex -- (every character outside plain ASCII, from the first one)
export const rtfText = (s) => clean(s).replace(/[\\{}]/g, (m) => "\\" + m).replace(/\n/g, "\\line ").replace(/[^\x00-\x7f]/g, (ch) => `\\u${ch.charCodeAt(0) > 32767 ? ch.charCodeAt(0) - 65536 : ch.charCodeAt(0)}?`);
// (RTF holds PNG and JPEG; sizes in twentieths of a point: 15 to a pixel)
const picRtf = (p) => { if (!p) return ""; const [w, h] = fit(p);
  return `{\\pict\\${p.type === "image/png" ? "pngblip" : "jpegblip"}\\picw${p.w}\\pich${p.h}\\picwgoal${w * 15}\\pichgoal${h * 15} ${hex(p.bytes)}}`; };
export function toRtf(blocks, pics = new Map()) {
  const colors = ["0563c1"], lists = [], ids = new Map();
  const colorAt = (c) => { const h = hexOf(c); if (!h) return 0; if (!colors.includes(h)) colors.push(h); return colors.indexOf(h) + 1; };
  const words = (r) => { const c = colorAt(r.color), bk = colorAt(r.back), pt = points(r.size);
    const on = `${r.b ? "\\b" : ""}${r.i ? "\\i" : ""}${r.u ? "\\ul" : ""}${r.s ? "\\strike" : ""}${r.sup ? "\\super" : ""}${r.sub ? "\\sub" : ""}${r.code ? "\\f1" : ""}${pt ? `\\fs${pt * 2}` : ""}${c ? `\\cf${c}` : ""}${bk ? `\\chshdng0\\chcbpat${bk}\\cb${bk}` : ""}`;
    return `{${on && on + " "}${rtfText(r.text)}}`; };
  const run = (r) => (r.pic ? picRtf(pics.get(r.pic)) : r.href ? `{\\field{\\*\\fldinst{HYPERLINK "${rtfText(r.href.replace(/"/g, "%22"))}"}}{\\fldrslt{\\ul\\cf1 ${words(r)}}}}` : words(r));
  // (a list of its own for each numbered list, from its own first number; one for each sign)
  const listOf = (b) => { const k = b.list === "ol" ? b.of : b.list; if (!ids.has(k)) { lists.push(b); ids.set(k, lists.length); } return ids.get(k); };
  const size = { h1: 40, h2: 32, h3: 28 };
  const para = (bl, cell = "") => {
    const al = { center: "\\qc", right: "\\qr", justify: "\\qj" }[bl.align] ?? "";
    const pre = size[bl.kind] ? `\\s${bl.kind[1]}\\outlinelevel${bl.kind[1] - 1}${al}\\fs${size[bl.kind]}\\b ` : bl.kind === "quote" ? `\\li720${al}\\i `
      : bl.kind === "li" ? `\\ls${listOf(bl)}\\ilvl${level(bl)}\\fi-360\\li${720 + 360 * level(bl)}${al}{\\listtext ${rtfText(SIGN[bl.list] ?? `${bl.n}.`)}\\tab}` : `${al} `;
    return `\\pard\\plain${cell}\\fs22${pre}${bl.runs.map(run).join("")}`;
  };
  const put = (list, cell = "") => joined(list).map((bl) => {
    if (bl.kind !== "table") return para(bl, cell);
    if (cell) return bl.rows.map((row) => para({ kind: "p", runs: row.flatMap((c, k) => [...(k ? [{ text: " " }] : []), ...cellOf(c).flatMap((b) => b.runs ?? [])]) }, cell)).join("\\par\n"); // (a table in a cell: its words)
    return bl.rows.map((row) => `\\trowd${row.map((_, k) => `\\cellx${(k + 1) * 2400}`).join("")}\n${row.map((c) => `${put(cellOf(c), "\\intbl").join("\\par\n") || "\\pard\\plain\\intbl "}\\cell`).join("\n")}\\row`).join("\n");
  });
  const body = put(blocks).map((p) => (p.endsWith("\\row") ? p + "\\pard" : p + "\\par")).join("\n");
  const table = lists.map((b, i) => `{\\list\\listtemplateid${i + 1}${LEVELS.map((l) => `{\\listlevel\\levelnfc${b.list === "ol" ? 0 : 23}\\leveljc0\\levelstartat${b.list === "ol" && l === level(b) ? b.n : 1}\\levelfollow0{\\leveltext${b.list === "ol" ? `\\'02\\'0${l}.;}{\\levelnumbers\\'01;}` : `\\'01${rtfText(SIGN[b.list])};}{\\levelnumbers;}`}\\fi-360\\li${720 + 360 * l}}`).join("")}\\listid${i + 1}}`).join("\n");
  return `{\\rtf1\\ansi\\ansicpg1252\\uc1\\deff0{\\fonttbl{\\f0 Calibri;}{\\f1 Courier New;}}{\\colortbl;${colors.map((c) => `\\red${parseInt(c.slice(0, 2), 16)}\\green${parseInt(c.slice(2, 4), 16)}\\blue${parseInt(c.slice(4), 16)};`).join("")}}`
    + `{\\stylesheet{\\s0 Normal;}${[1, 2, 3].map((l) => `{\\s${l}\\sbasedon0\\snext0\\outlinelevel${l - 1}\\b\\fs${size["h" + l]} heading ${l};}`).join("")}}`
    + (lists.length ? `\n{\\*\\listtable${table}}{\\*\\listoverridetable${lists.map((_, i) => `{\\listoverride\\listid${i + 1}\\listoverridecount0\\ls${i + 1}}`).join("")}}` : "") + `\\fs22\n${body}\n}`;
}

// ---- Word ----
// env says where a piece goes: pic(id) → { rid, k, p } | null, link(href) → its id, num(block) → its numbering, style(kind) → its name
export const docxProps = (r) => { const f = faceOf(r), c = hexOf(r.color), pt = points(r.size), bk = hexOf(r.back);
  return `${r.href ? '<w:rStyle w:val="Hyperlink"/>' : ""}${f ? `<w:rFonts w:ascii="${f}" w:hAnsi="${f}"/>` : ""}${r.b ? "<w:b/>" : ""}${r.i ? "<w:i/>" : ""}${r.s ? "<w:strike/>" : ""}${c ? `<w:color w:val="${c}"/>` : ""}${pt ? `<w:sz w:val="${pt * 2}"/>` : ""}${r.u ? '<w:u w:val="single"/>' : ""}${bk ? `<w:shd w:val="clear" w:color="auto" w:fill="${bk}"/>` : ""}${r.sup || r.sub ? `<w:vertAlign w:val="${r.sup ? "superscript" : "subscript"}"/>` : ""}`; };
// (a picture in its line, at its size: EMU, 9525 to a pixel)
const drawing = ({ rid, k, p }) => { const [w, h] = fit(p);
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${w * 9525}" cy="${h * 9525}"/><wp:docPr id="${k}" name="Picture ${k}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${k}" name="Picture ${k}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w * 9525}" cy="${h * 9525}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`; };
export function docxRun(r, env, props = docxProps(r)) {
  if (r.pic) { const d = env.pic(r.pic); return d ? drawing(d) : ""; }
  const t = `<w:r><w:rPr>${props}</w:rPr>${r.text.split("\n").map((x, k) => `${k ? "<w:br/>" : ""}${x ? `<w:t xml:space="preserve">${xml(x)}</w:t>` : ""}`).join("")}</w:r>`;
  return r.href ? `<w:hyperlink r:id="${env.link(r.href)}">${t}</w:hyperlink>` : t;
}
export const docxParaProps = (bl, env) => { const st = env.style(bl.kind);
  return `<w:pPr>${st ? `<w:pStyle w:val="${xml(st)}"/>` : ""}${bl.kind === "li" ? `<w:numPr><w:ilvl w:val="${level(bl)}"/><w:numId w:val="${env.num(bl)}"/></w:numPr>` : ""}${bl.align ? `<w:jc w:val="${bl.align === "justify" ? "both" : bl.align}"/>` : ""}</w:pPr>`; };
export const docxBlocks = (blocks, env) => joined(blocks).map((bl) => (bl.kind === "table"
  ? `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="999999"/>`).join("")}</w:tblBorders></w:tblPr><w:tblGrid>${"<w:gridCol/>".repeat(Math.max(1, ...bl.rows.map((r) => r.length)))}</w:tblGrid>${bl.rows.map((row) => `<w:tr>${row.map((c) => { const x = docxBlocks(cellOf(c), env); return `<w:tc>${x.endsWith("</w:p>") ? x : x + "<w:p/>"}</w:tc>`; }).join("")}</w:tr>`).join("")}</w:tbl>`
  : `<w:p>${docxParaProps(bl, env)}${bl.runs.map((r) => docxRun(r, env)).join("")}</w:p>`)).join("").replace(/<\/w:tbl>(?=<w:tbl>|$)/g, "</w:tbl><w:p/>"); // (Word wants a paragraph after a table)
// Numbering: what the four kinds of list look like (ids from `from`), and one numbering per list
export const docxLists = (from) => ["ul", "ol", "todo", "done"].map((kind, i) => `<w:abstractNum w:abstractNumId="${from + i}"><w:multiLevelType w:val="hybridMultilevel"/>${LEVELS.map((l) => `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="${kind === "ol" ? "decimal" : "bullet"}"/><w:lvlText w:val="${SIGN[kind] ?? `%${l + 1}.`}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 + 360 * l}" w:hanging="360"/></w:pPr>${kind === "todo" || kind === "done" ? '<w:rPr><w:rFonts w:ascii="Segoe UI Symbol" w:hAnsi="Segoe UI Symbol" w:eastAsia="Segoe UI Symbol"/></w:rPr>' : ""}</w:lvl>`).join("")}</w:abstractNum>`);
export function docxNums(absFrom, numFrom) {
  const nums = [], ids = new Map();
  return { nums, num: (b) => {
    const k = b.list === "ol" ? b.of : b.list;
    if (!ids.has(k)) {
      const id = numFrom + nums.length;
      nums.push(`<w:num w:numId="${id}"><w:abstractNumId w:val="${absFrom + ["ul", "ol", "todo", "done"].indexOf(b.list)}"/>${b.list === "ol" ? `<w:lvlOverride w:ilvl="${level(b)}"><w:startOverride w:val="${b.n}"/></w:lvlOverride>` : ""}</w:num>`);
      ids.set(k, id);
    }
    return ids.get(k);
  } };
}
const heading = (n) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${[36, 30, 26][n - 1]}"/></w:rPr></w:style>`;
// the styles a block or a link asks for, by the name Word knows them by: [id, name, the style]
export const DOCX_STYLES = { h1: ["Heading1", "heading 1", heading(1)], h2: ["Heading2", "heading 2", heading(2)], h3: ["Heading3", "heading 3", heading(3)],
  quote: ["Quote", "quote", '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720"/></w:pPr><w:rPr><w:i/></w:rPr></w:style>'],
  link: ["Hyperlink", "hyperlink", '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>'] };
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export const W_NS = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${OFFICE}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"`;
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
export async function toDocx(blocks, pics = new Map(), mime) {
  const used = [...pics.keys()], links = [], { nums, num } = docxNums(0, 1);
  const body = docxBlocks(blocks, { num, style: (k) => DOCX_STYLES[k]?.[0], pic: (id) => (pics.has(id) ? { rid: `rIdP${used.indexOf(id) + 1}`, k: used.indexOf(id) + 1, p: pics.get(id) } : null),
    link: (href) => { if (!links.includes(href)) links.push(href); return `rIdL${links.indexOf(href) + 1}`; } });
  const zip = new JSZip(), ct = "application/vnd.openxmlformats-officedocument.wordprocessingml.";
  zip.file("[Content_Types].xml", `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[...new Set([...pics.values()].map((p) => p.ext))].map((e) => `<Default Extension="${e}" ContentType="image/${e}"/>`).join("")}<Override PartName="/word/document.xml" ContentType="${ct}document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${ct}styles+xml"/><Override PartName="/word/numbering.xml" ContentType="${ct}numbering+xml"/></Types>`);
  zip.file("_rels/.rels", `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file("word/_rels/document.xml.rels", `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${OFFICE}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${OFFICE}/numbering" Target="numbering.xml"/>${used.map((id, i) => `<Relationship Id="rIdP${i + 1}" Type="${OFFICE}/image" Target="media/${id}.${pics.get(id).ext}"/>`).join("")}${links.map((l, i) => `<Relationship Id="rIdL${i + 1}" Type="${OFFICE}/hyperlink" Target="${xml(l)}" TargetMode="External"/>`).join("")}</Relationships>`);
  for (const id of used) zip.file(`word/media/${id}.${pics.get(id).ext}`, pics.get(id).bytes);
  zip.file("word/numbering.xml", `${HEAD}<w:numbering ${W_NS}>${docxLists(0).join("")}${nums.join("")}</w:numbering>`);
  zip.file("word/styles.xml", `${HEAD}<w:styles ${W_NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${Object.values(DOCX_STYLES).map((s) => s[2]).join("")}</w:styles>`);
  zip.file("word/document.xml", `${HEAD}<w:document ${W_NS}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`);
  return zip.generateAsync({ type: "blob", mimeType: mime, compression: "DEFLATE" });
}

// ---- OpenDocument ----
const O = "urn:oasis:names:tc:opendocument:xmlns:";
export const ODT_NS = `xmlns:office="${O}office:1.0" xmlns:text="${O}text:1.0" xmlns:table="${O}table:1.0" xmlns:style="${O}style:1.0" xmlns:fo="${O}xsl-fo-compatible:1.0" xmlns:draw="${O}drawing:1.0" xmlns:svg="${O}svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"`;
// env: pic(id) → { href, p } | null, style(xml of its properties, family) → the name of a style with them
export const spanProps = (r) => { const c = hexOf(r.color), bk = hexOf(r.back), pt = points(r.size), f = faceOf(r);
  const a = `${r.b ? ' fo:font-weight="bold"' : ""}${r.i ? ' fo:font-style="italic"' : ""}${r.u ? ' style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"' : ""}${r.s ? ' style:text-line-through-style="solid"' : ""}${r.sup ? ' style:text-position="super 58%"' : r.sub ? ' style:text-position="sub 58%"' : ""}${c ? ` fo:color="#${c}"` : ""}${bk ? ` fo:background-color="#${bk}"` : ""}${pt ? ` fo:font-size="${pt}pt"` : ""}${f ? ` fo:font-family="${r.code ? "Liberation Mono" : f}"` : ""}`;
  return a && `<style:text-properties${a}/>`; };
// (several spaces in a row, or one at the start, are kept only as text:s)
export const odtWords = (s) => xml(s).replace(/\t/g, "<text:tab/>").replace(/\n/g, "<text:line-break/>").replace(/ {2,}|^ /g, (m) => `<text:s text:c="${m.length}"/>`);
export function odtRun(r, env) {
  if (r.pic) { const d = env.pic(r.pic); if (!d) return ""; const [w, h] = fit(d.p); // (at its size: 96 to an inch)
    return `<draw:frame text:anchor-type="as-char" svg:width="${(w / 96).toFixed(3)}in" svg:height="${(h / 96).toFixed(3)}in"><draw:image xlink:href="${d.href}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame>`; }
  const p = spanProps(r), t = p ? `<text:span text:style-name="${env.style(p, "text")}">${odtWords(r.text)}</text:span>` : odtWords(r.text);
  return r.href ? `<text:a xlink:type="simple" xlink:href="${xml(r.href)}">${t}</text:a>` : t;
}
export const odtPara = (bl, env, name = null) => {
  const al = bl.align ? ` fo:text-align="${{ right: "end", left: "start" }[bl.align] ?? bl.align}"` : "", left = bl.kind === "quote" ? ' fo:margin-left="1cm"' : "";
  const st = name ?? (al || left ? env.style(`<style:paragraph-properties${left}${al}/>${bl.kind === "quote" ? '<style:text-properties fo:font-style="italic"/>' : ""}`, "paragraph") : /^h/.test(bl.kind) && bl.kind !== "hr" ? `Heading_20_${bl.kind[1]}` : "Standard");
  const words = bl.runs.map((r) => odtRun(r, env)).join("");
  return /^h\d$/.test(bl.kind) ? `<text:h text:style-name="${xml(st)}" text:outline-level="${bl.kind[1]}">${words}</text:h>` : `<text:p text:style-name="${xml(st)}">${words}</text:p>`;
};
export const ODT_LIST = { ul: "NotesBullets", ol: "NotesNumbers", todo: "NotesToDo", done: "NotesDone" };
export const odtLists = () => Object.entries(ODT_LIST).map(([kind, name]) => `<text:list-style style:name="${name}">${LEVELS.map((l) => { const pos = `<style:list-level-properties text:space-before="${(0.6 * (l + 1)).toFixed(1)}cm" text:min-label-width="0.6cm"/>`;
  return kind === "ol" ? `<text:list-level-style-number text:level="${l + 1}" style:num-suffix="." style:num-format="1">${pos}</text:list-level-style-number>` : `<text:list-level-style-bullet text:level="${l + 1}" text:bullet-char="${SIGN[kind]}">${pos}</text:list-level-style-bullet>`; }).join("")}</text:list-style>`).join("");
// Items in a row as lists in lists. open(item) and close() a list, start(item) and end() an item, body(item) its words
export function nestLists(items, { open, close, start, end, body }) {
  let out = "";
  const at = []; // (the open lists, each with an item open in it)
  const same = (a, b) => a.of === b.of && a.list === b.list;
  const shut = (to) => { while (at.length > to) { out += end() + close(at.pop()); } };
  for (const it of items) {
    if (it.cont && at.length === it.depth + 1) { out += body(it); continue; }
    shut(it.depth + 1);
    if (at.length === it.depth + 1) { if (same(at[it.depth], it)) out += end() + start(it, false); else shut(it.depth); }
    while (at.length < it.depth + 1) { const here = at.length === it.depth; out += open(it) + start(it, here); at.push(here ? it : { ...it, of: null }); }
    out += body(it);
  }
  shut(0);
  return out;
}
export function odtBlocks(blocks, env) {
  let out = "";
  for (let i = 0; i < blocks.length; i++) {
    const bl = blocks[i];
    if (bl.kind === "li") {
      let z = i; while (blocks[z + 1]?.kind === "li") z++;
      out += nestLists(blocks.slice(i, z + 1), { open: (b) => `<text:list text:style-name="${ODT_LIST[b.list]}">`, close: () => "</text:list>",
        start: (b, first) => `<text:list-item${first && b.list === "ol" ? ` text:start-value="${b.n}"` : ""}>`, end: () => "</text:list-item>", body: (b) => odtPara(b, env) });
      i = z;
    } else if (bl.kind === "table") out += `<table:table><table:table-column table:number-columns-repeated="${Math.max(1, ...bl.rows.map((r) => r.length))}"/>${bl.rows.map((row) => `<table:table-row>${row.map((c) => `<table:table-cell office:value-type="string">${odtBlocks(cellOf(c), env) || "<text:p/>"}</table:table-cell>`).join("")}</table:table-row>`).join("")}</table:table>`;
    else out += odtPara(bl, env);
  }
  return out;
}
// The styles asked for while the text is made, each once: { style, xml() }
export function odtStyles(prefix = "Notes") {
  const made = new Map();
  return { style: (props, family, parent = family === "paragraph" ? "Standard" : null) => { const k = `${family} ${parent} ${props}`; if (!made.has(k)) made.set(k, [`${prefix}${family === "text" ? "T" : "P"}${made.size + 1}`, family, props, parent]); return made.get(k)[0]; },
    xml: () => [...made.values()].map(([name, family, props, parent]) => `<style:style style:name="${name}" style:family="${family}"${parent ? ` style:parent-style-name="${xml(parent)}"` : ""}>${props}</style:style>`).join("") };
}
export async function toOdt(blocks, pics = new Map(), mime) {
  const st = odtStyles(), body = odtBlocks(blocks, { style: st.style, pic: (id) => (pics.has(id) ? { href: `Pictures/${id}.${pics.get(id).ext}`, p: pics.get(id) } : null) });
  const zip = new JSZip(), head = '<?xml version="1.0" encoding="UTF-8"?>';
  zip.file("mimetype", mime, { compression: "STORE" });
  zip.file("META-INF/manifest.xml", `${head}<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="${mime}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/>${[...pics].map(([id, p]) => `<manifest:file-entry manifest:full-path="Pictures/${id}.${p.ext}" manifest:media-type="${p.type}"/>`).join("")}</manifest:manifest>`);
  for (const [id, p] of pics) zip.file(`Pictures/${id}.${p.ext}`, p.bytes);
  zip.file("styles.xml", `${head}<office:document-styles ${ODT_NS} office:version="1.3"><office:styles><style:style style:name="Standard" style:family="paragraph"/>${[1, 2, 3].map((n) => `<style:style style:name="Heading_20_${n}" style:display-name="Heading ${n}" style:family="paragraph" style:parent-style-name="Standard" style:default-outline-level="${n}"><style:paragraph-properties fo:margin-top="0.4cm" fo:margin-bottom="0.2cm" fo:keep-with-next="always"/><style:text-properties fo:font-size="${[18, 15, 13][n - 1]}pt" fo:font-weight="bold"/></style:style>`).join("")}</office:styles></office:document-styles>`);
  zip.file("content.xml", `${head}<office:document-content ${ODT_NS} office:version="1.3"><office:automatic-styles>${odtLists()}${st.xml()}</office:automatic-styles><office:body><office:text>${body}</office:text></office:body></office:document-content>`);
  return zip.generateAsync({ type: "blob", mimeType: mime, compression: "DEFLATE" });
}
