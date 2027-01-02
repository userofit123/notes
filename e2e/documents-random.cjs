// Random edits in linked documents (Word, OpenDocument, RTF, web pages), several in one sitting. Every letter's origin is
// followed here, by the edits themselves, and the file that is written is read by this script's own small readers: a letter
// that stayed has the look and the link it had, a bookmark between two that stayed is still there, and a paragraph that
// was neither joined nor turned stands on the side it did. It shares no code
// with what it checks. Prints how often Notes asked, and every silent change. Fails (exit 1) on any.
//   node e2e/documents-random.cjs [runs per kind, 300] [first seed, 1]     (starts its own Vite server for this folder)
//   NOTES_ROOT=<folder> another copy · ONLY=docx,odt,rtf,html · HOW=steps,jump,markdown · FILES=<folder of .docx and .odt> · SHOW=1 every step · EACH=<n> also n of each single edit · WHY=1 why Notes asked · BROWSER=firefox
/* global T -- the helpers put in the page below */
const pw = require("playwright");
const fs = require("fs"), path = require("path");
const ROOT = process.env.NOTES_ROOT ?? path.resolve(__dirname, ".."), RUNS = Number(process.argv[2] ?? 300), FIRST = Number(process.argv[3] ?? 1);
const only = (process.env.ONLY ?? "docx,odt,rtf,html").split(","), hows = (process.env.HOW ?? "steps,jump,markdown").split(","), dir = process.env.FILES;

// (runs in the page)
function helpers() {
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main", O = "urn:oasis:names:tc:opendocument:xmlns:", H = '<?xml version="1.0" encoding="UTF-8"?>\n';
  const random = (seed) => { let a = seed * 2654435761 >>> 0; return (n) => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n); }; };
  // ---- files: few words, often the same, in looks the note doesn't show ----
  const WORDS = "the our offer total price holds one note for red other then".split(" "), LOOKS = [{}, {}, { c: "CC0000" }, { c: "00AA00", f: "Georgia" }, { z: 28 }, { c: "0000FF", z: 40 }], LINKS = ["https://example.org/a", "https://example.org/a?"];
  const model = (rnd) => {
    let marks = 0;
    const runs = () => { const out = [], n = 1 + rnd(5); for (let k = 0; k < n; k++) { const words = Array.from({ length: 1 + rnd(4) }, () => WORDS[rnd(WORDS.length)]).join(" "); out.push({ t: words + (k < n - 1 && rnd(6) ? " " : ""), ...LOOKS[rnd(LOOKS.length)], b: !rnd(5), i: !rnd(7), a: rnd(6) ? null : LINKS[rnd(2)], m: rnd(7) ? 0 : ++marks }); } return out; };
    const out = Array.from({ length: 3 + rnd(5) }, () => ({ k: rnd(5) ? "p" : "li", s: rnd(4) ? 0 : 1 + rnd(2), runs: runs() }));
    for (const b of out) { if (b.k === "li") b.s = 0; b.c = !rnd(5); }
    if (!rnd(3)) out.splice(1 + rnd(out.length), 0, { k: "table", rows: [[runs(), runs()], [runs(), runs()]] });
    out.push({ k: "p", s: 0, runs: [{ t: "Last line." }] });
    return out;
  };
  const make = {
    docx: (m) => {
      const run = (r) => { const pr = `${r.f ? `<w:rFonts w:ascii="${r.f}" w:hAnsi="${r.f}"/>` : ""}${r.b ? "<w:b/>" : ""}${r.i ? "<w:i/>" : ""}${r.c ? `<w:color w:val="${r.c}"/>` : ""}${r.z ? `<w:sz w:val="${r.z}"/>` : ""}`, x = `<w:r>${pr && `<w:rPr>${pr}</w:rPr>`}<w:t xml:space="preserve">${r.t}</w:t></w:r>`; return (r.m ? `<w:bookmarkStart w:id="${r.m}" w:name="m${r.m}"/>` : "") + (r.a ? `<w:hyperlink r:id="rId${r.a.endsWith("?") ? 6 : 5}">${x}</w:hyperlink>` : x) + (r.m ? `<w:bookmarkEnd w:id="${r.m}"/>` : ""); };
      const para = (b) => `<w:p>${b.s || b.c || b.k === "li" ? `<w:pPr>${b.s ? `<w:pStyle w:val="S${b.s}"/>` : ""}${b.k === "li" ? '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>' : ""}${b.c ? '<w:jc w:val="center"/>' : ""}</w:pPr>` : ""}${b.runs.map(run).join("")}</w:p>`;
      const body = m.map((b) => (b.k === "table" ? `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid>${b.rows.map((r) => `<w:tr>${r.map((c) => `<w:tc><w:tcPr/>${para({ runs: c })}</w:tc>`).join("")}</w:tr>`).join("")}</w:tbl>` : para(b))).join(""), R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", PK = "http://schemas.openxmlformats.org/package/2006/", CT = "application/vnd.openxmlformats-officedocument.wordprocessingml.";
      return T.zip({ "[Content_Types].xml": `${H}<Types xmlns="${PK}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${CT}document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${CT}styles+xml"/><Override PartName="/word/numbering.xml" ContentType="${CT}numbering+xml"/></Types>`,
        "_rels/.rels": `${H}<Relationships xmlns="${PK}relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`,
        "word/_rels/document.xml.rels": `${H}<Relationships xmlns="${PK}relationships"><Relationship Id="rId1" Type="${R}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${R}/numbering" Target="numbering.xml"/>${LINKS.map((l, i) => `<Relationship Id="rId${5 + i}" Type="${R}/hyperlink" Target="${l}" TargetMode="External"/>`).join("")}</Relationships>`,
        "word/styles.xml": `${H}<w:styles xmlns:w="${W}"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="S1"><w:name w:val="Lead"/><w:basedOn w:val="Normal"/><w:rPr><w:color w:val="800080"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="S2"><w:name w:val="Small"/><w:basedOn w:val="S1"/><w:rPr><w:sz w:val="14"/></w:rPr></w:style></w:styles>`,
        "word/numbering.xml": `${H}<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
        "word/document.xml": `${H}<w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>${body}<w:sectPr/></w:body></w:document>` });
    },
    odt: (m) => {
      const styles = new Map(), style = (r) => { const k = `${r.c ? ` fo:color="#${r.c.toLowerCase()}"` : ""}${r.f ? ` style:font-name="${r.f}"` : ""}${r.z ? ` fo:font-size="${r.z / 2}pt"` : ""}${r.b ? ' fo:font-weight="bold"' : ""}${r.i ? ' fo:font-style="italic"' : ""}`; if (!k) return null; if (!styles.has(k)) styles.set(k, `C${styles.size}`); return styles.get(k); };
      const run = (r) => { const s = style(r), x = s ? `<text:span text:style-name="${s}">${r.t}</text:span>` : r.t; return (r.m ? `<text:bookmark-start text:name="m${r.m}"/>` : "") + (r.a ? `<text:a xlink:type="simple" xlink:href="${r.a}">${x}</text:a>` : x) + (r.m ? `<text:bookmark-end text:name="m${r.m}"/>` : ""); };
      const para = (b) => `<text:p${b.s || b.c ? ` text:style-name="${b.c ? "C" : ""}S${b.s ?? 0}"` : ""}>${b.runs.map(run).join("")}</text:p>`;
      const body = m.map((b) => (b.k === "table" ? `<table:table><table:table-column table:number-columns-repeated="2"/>${b.rows.map((r) => `<table:table-row>${r.map((c) => `<table:table-cell>${para({ runs: c })}</table:table-cell>`).join("")}</table:table-row>`).join("")}</table:table>` : b.k === "li" ? `<text:list><text:list-item>${para(b)}</text:list-item></text:list>` : para(b))).join("");
      const ns = `xmlns:office="${O}office:1.0" xmlns:text="${O}text:1.0" xmlns:table="${O}table:1.0" xmlns:style="${O}style:1.0" xmlns:fo="${O}xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"`;
      return T.zip({ mimetype: "application/vnd.oasis.opendocument.text", "META-INF/manifest.xml": `<manifest:manifest xmlns:manifest="${O}manifest:1.0"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/></manifest:manifest>`,
        "styles.xml": `${H}<office:document-styles ${ns}><office:styles><style:style style:name="S1" style:family="paragraph"><style:text-properties fo:color="#800080"/></style:style><style:style style:name="S2" style:family="paragraph" style:parent-style-name="S1"><style:text-properties fo:font-size="7pt"/></style:style><style:style style:name="S0" style:family="paragraph"/></office:styles></office:document-styles>`,
        "content.xml": `${H}<office:document-content ${ns}><office:automatic-styles>${[0, 1, 2].map((n) => `<style:style style:name="CS${n}" style:family="paragraph" style:parent-style-name="S${n}"><style:paragraph-properties fo:text-align="center"/></style:style>`).join("")}${[...styles].map(([k, n]) => `<style:style style:name="${n}" style:family="text"><style:text-properties${k}/></style:style>`).join("")}</office:automatic-styles><office:body><office:text>${body}</office:text></office:body></office:document-content>` });
    },
    html: (m) => {
      const run = (r) => { const css = `${r.c ? `color:#${r.c};` : ""}${r.f ? `font-family:${r.f};` : ""}`; let x = r.t; if (r.z) x = `<span class="z${r.z}">${x}</span>`; if (r.b) x = `<b${css && ` style="${css}"`}>${x}</b>`; else if (css) x = `<span class="k${r.c ?? ""}${r.f ?? ""}">${x}</span>`; if (r.i) x = `<i>${x}</i>`; if (r.a) x = `<a href="${r.a}">${x}</a>`; return (r.m ? `<a id="m${r.m}"></a>` : "") + x; };
      const para = (b) => b.runs.map(run).join("");
      return new TextEncoder().encode(`<!doctype html>\n<html><head><title>x</title></head>\n<body>\n${m.map((b) => (b.k === "table" ? `<table>${b.rows.map((r) => `<tr>${r.map((c) => `<td>${para({ runs: c })}</td>`).join("")}</tr>`).join("\n")}</table>` : b.k === "li" ? `<ul><li>${para(b)}</li></ul>` : `<p${b.s ? ` class="s${b.s}"` : ""}${b.c ? ' style="text-align: center"' : ""}>${para(b)}</p>`)).join("\n")}\n</body></html>\n`);
    },
    rtf: (m) => {
      const run = (r) => { const on = `${r.f ? "\\f1" : ""}${r.z ? `\\fs${r.z}` : ""}${r.c ? `\\cf${["CC0000", "00AA00", "0000FF"].indexOf(r.c) + 1}` : ""}${r.b ? "\\b" : ""}${r.i ? "\\i" : ""}`, x = on ? `{${on} ${r.t}}` : r.t; return r.a ? `{\\field{\\*\\fldinst{HYPERLINK "${r.a}"}}{\\fldrslt{${x}}}}` : x; };
      const s = `{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}{\\f1 Georgia;}}{\\colortbl;\\red204\\green0\\blue0;\\red0\\green170\\blue0;\\red0\\green0\\blue255;}\\pard\\f0\\fs22 ${m.map((b) => (b.k === "table" ? b.rows.map((r) => `\\trowd\\cellx3000\\cellx6000\\pard\\intbl ${r.map((c) => c.map(run).join("") + "\\cell ").join("")}\\row\n`).join("") + "\\pard " : `\\pard${b.c ? "\\qc" : b.s ? "\\qj" : ""}${b.k === "li" ? "{\\pntext\\f1\\'B7\\tab}{\\*\\pn\\pnlvlblt\\pnf1\\pnindent0{\\pntxtb\\'B7}}\\fi-360\\li720" : ""} ${b.runs.map(run).join("")}\\par\n`)).join("")}}`;
      return Uint8Array.from(s, (c) => c.charCodeAt(0));
    },
  };
  // ---- a file's letters: [{ ch, look, a }], and its bookmarks: [{ name, at: how many letters before it }] ----
  const xmlOf = (s) => new DOMParser().parseFromString(s, "application/xml"), by = (el, n) => [...(el?.children ?? [])].find((c) => c.localName === n), attr = (el, n) => [...(el?.attributes ?? [])].find((a) => a.localName === n)?.value;
  const show = (o) => Object.entries(o).filter(([, v]) => v && !/^(none|transparent|auto|normal)$/.test(v)).sort().map((x) => x.join("=")).join(" ");
  const look = {
    docx: async (u) => {
      const z = await T.parts(u), d = xmlOf(z["word/document.xml"]), st = new Map([...(xmlOf(z["word/styles.xml"] ?? "<x/>").getElementsByTagName("*"))].filter((e) => e.localName === "style").map((s) => [attr(s, "styleId"), s])), rel = new Map([...xmlOf(z["word/_rels/document.xml.rels"] ?? "<x/>").documentElement.children].map((r) => [r.getAttribute("Id"), r.getAttribute("Target")]));
      const base = [...st.values()].find((s) => attr(s, "default") === "1" && attr(s, "type") === "paragraph"), out = [], marks = [];
      const add = (to, pr) => { for (const e of pr?.children ?? []) { const k = { color: "c", sz: "z", rFonts: "f", highlight: "h", shd: "g", caps: "k" }[e.localName]; if (k && !(k in to)) to[k] = k === "f" ? attr(e, "ascii") : k === "g" ? attr(e, "fill") : attr(e, "val") ?? "on"; } return to; }, chain = (to, id) => { for (let s = st.get(id), n = 0; s && n < 9; n++, s = st.get(attr(by(s, "basedOn"), "val"))) add(to, by(s, "rPr")); return to; };
      const walk = (e, p, a) => { for (const c of e.children) { const t = c.localName; if (/^(del|txbxContent|Fallback|pPr|rPr|instrText|sectPr)$/.test(t)) continue; if (t === "bookmarkStart") marks.push({ name: attr(c, "name"), at: out.length }); if (t === "t") { const r = c.parentNode, pr = by(r, "rPr"), o = add({}, pr); chain(o, attr(by(pr, "rStyle"), "val")); chain(o, attr(by(by(p, "pPr"), "pStyle"), "val") ?? attr(base, "styleId")); if (o.z === "20") delete o.z; for (const ch of c.textContent) out.push({ ch, look: show(o), a, p, side: attr(by(by(p, "pPr"), "jc"), "val") ?? "" }); } else walk(c, t === "p" ? c : p, t === "hyperlink" ? (rel.get(attr(c, "id")) ?? "") + (attr(c, "anchor") ?? "") : a); } };
      walk(d.documentElement, null, ""); return { out, marks };
    },
    odt: async (u) => {
      const z = await T.parts(u), d = xmlOf(z["content.xml"]), st = new Map([z["styles.xml"] ?? "<x/>", z["content.xml"]].flatMap((x) => [...xmlOf(x).getElementsByTagName("*")].filter((e) => e.localName === "style").map((s) => [`${attr(s, "family")} ${attr(s, "name")}`, s]))), out = [], marks = [];
      const chain = (to, kind, id) => { for (let s = st.get(`${kind} ${id}`), n = 0; s && n < 9; n++, s = st.get(`${kind} ${attr(s, "parent-style-name")}`)) { const pr = by(s, "text-properties"); for (const [k, n2] of [["c", "color"], ["z", "font-size"], ["f", "font-name"], ["h", "background-color"]]) if (!(k in to)) { const v = attr(pr, n2) ?? (k === "c" && attr(pr, "use-window-font-color") === "true" ? "auto" : undefined); if (v !== undefined) to[k] = v; } } return to; };
      const side = (id) => { for (let s = st.get(`paragraph ${id}`), n = 0; s && n < 9; n++, s = st.get(`paragraph ${attr(s, "parent-style-name")}`)) { const v = attr(by(s, "paragraph-properties"), "text-align"); if (v) return v === "start" ? "" : v; } return ""; };
      const walk = (e, looks, p, a, el) => { for (const c of e.childNodes) { const t = c.localName; if (c.nodeType === 3) { if (!p) continue; const o = {}; for (const s of [...looks].reverse()) chain(o, "text", s); chain(o, "paragraph", p); for (const ch of c.nodeValue) out.push({ ch, look: show(o), a, p: el, side: side(p) }); continue; } if (c.nodeType !== 1 || /^(annotation|tracked-changes)$/.test(t)) continue; if (t === "bookmark-start" || t === "bookmark") marks.push({ name: attr(c, "name"), at: out.length }); walk(c, t === "span" ? [...looks, attr(c, "style-name")] : looks, t === "p" || t === "h" ? attr(c, "style-name") ?? "-" : p, t === "a" ? attr(c, "href") : a, t === "p" || t === "h" ? c : el); } };
      walk([...d.getElementsByTagName("*")].find((e) => e.localName === "text" && e.prefix === "office"), [], null, ""); return { out, marks };
    },
    html: async (u) => {
      const d = new DOMParser().parseFromString(new TextDecoder().decode(u), "text/html"), out = [], marks = [];
      const walk = (e, o, a) => { for (const c of e.childNodes) { if (c.nodeType === 3) { const p = c.parentNode.closest("p, li, td, body"); for (const ch of c.nodeValue) out.push({ ch, look: show(o), a, p, side: p.style.textAlign }); continue; } if (c.nodeType !== 1 || /^(script|style)$/.test(c.localName)) continue; if (/^m\d/.test(c.id)) marks.push({ name: c.id, at: out.length }); const n = { ...o }; for (const k of c.classList) { const m = /^z(\d+)$/.exec(k); if (m) n.z = m[1]; if (k === "s1") n.c = "s1"; else if (k === "s2") { n.c = "s1"; n.z = "s2"; } else if (/^k/.test(k)) n.k = k; } for (const k of ["color", "font-family", "font-size", "background-color"]) if (c.style.getPropertyValue(k)) n[k] = c.style.getPropertyValue(k); walk(c, n, c.localName === "a" && c.hasAttribute("href") ? c.getAttribute("href") : a); } };
      walk(d.body, {}, ""); return { out, marks };
    },
    rtf: async (u) => {
      const s = T.latin(u), out = [], stack = []; let st = { c: "", f: "0", z: "", a: "", skip: false }, field = "", p = 0, side = "";
      for (const m of s.matchAll(/\\([a-z]+)(-?\d+)? ?|\\'([\da-f]{2})|\\(\*)|\\([^a-z])|([{}])|([^\\{}])/gi)) {
        const [, w, n, , star, sign, brace, ch] = m;
        if (brace === "{") stack.push({ ...st }); else if (brace) st = stack.pop() ?? st;
        else if (star || /^(fonttbl|colortbl|stylesheet|info|pntext|listtext)$/.test(w ?? "")) st.skip = true;
        else if (w === "fldinst") { st.skip = true; st.inst = true; field = ""; } else if (w === "fldrslt") st.a = /"([^"]*)"/.exec(field)?.[1] ?? "";
        else if (w === "par" || w === "cell") p++; else if (w === "pard") side = ""; else if (/^q[clrj]$/.test(w ?? "")) side = w === "ql" ? "" : w; else if (w === "cf") st.c = n === "0" ? "" : n; else if (w === "f") st.f = n; else if (w === "fs") st.z = n; else if (w === "plain") Object.assign(st, { c: "", f: "0", z: "" });
        else if (ch || sign) { if (st.inst) field += ch ?? sign; else if (!st.skip && !/[\r\n]/.test(ch ?? sign)) out.push({ ch: ch ?? sign, look: show({ c: st.c, f: st.f, z: st.z }), a: st.a, p, side }); }
      }
      return { out, marks: [] };
    },
  };
  const solid = ({ out, marks }) => { const n = [0]; for (const l of out) n.push(n.at(-1) + (/\S/.test(l.ch) ? 1 : 0)); return { ls: out.filter((l) => /\S/.test(l.ch)), marks: marks.map((m) => ({ name: m.name, at: n[m.at] })) }; };
  // ---- edits, as a person makes them in the note. Each text node knows where its letters come from (node.o) ----
  const OPS = { letter: 1, type: 1, enter: 1, joining: 1, "cut words": 1, "cut anywhere": 1, "cut across": 1, "bold words": 1, "bold anywhere": 1, slanted: 1, "typed over": 1, "moved paragraph": 1, "cut and pasted": 1, dragged: 1, copied: 1, undone: 1, "paragraph gone": 1, "new paragraph": 1, unbold: 1, "one letter gone": 1, "edited and moved": 1, "cut, edited, pasted": 1, "item lifted": 1 };
  const edits = (d, rnd, between) => { // (between: the editor hands over here too, e.g. after Enter and before what is typed on the new line)
    let typed = 0; const past = [], texts = (x = d.body) => { const w = d.createTreeWalker(x, 4), out = []; while (w.nextNode()) if (w.currentNode.length) out.push(w.currentNode); return out; };
    const part = (n, k) => { if (k <= 0) return n; const o = n.o, t = n.splitText(k); t.o = o.slice(k); n.o = o.slice(0, k); return t; };
    const text = (s) => { const t = d.createTextNode(s); t.o = Array.from(s, () => --typed); return t; };
    const copy = (x) => { const y = x.cloneNode(true), a = texts(x), b = texts(y); a.forEach((n, i) => { b[i].o = [...n.o]; }); return y; };
    const ps = () => [...d.querySelectorAll("p")].filter((x) => x.textContent.trim()), len = (x) => x.textContent.length, holds = (p) => (p.parentNode.localName === "li" ? p.parentNode : p);
    // the text nodes of a stretch of a paragraph, cut free at both ends
    const stretch = (p, from, to) => { const out = []; let at = 0; for (let n of texts(p)) { const a = Math.max(0, from - at), z = Math.min(n.length, to - at), l = n.length; if (z > a) { n = part(n, a); part(n, z - a); out.push(n); } at += l; } return out; };
    const place = (p, at, nodes) => { let n = texts(p), k = 0; for (const t of n) { if (at <= k + t.length) { const off = at - k; if (off === t.length) t.after(...nodes); else if (!off) t.before(...nodes); else { part(t, off); t.after(...nodes); } return; } k += t.length; } p.append(...nodes); };
    // (a link pasted into another one parts it in two, as in the editor)
    const unnest = () => {
      for (let x; (x = d.querySelector("a a"));) {
        const over = x.parentNode.closest("a"), g = d.createRange(), side = (add) => { const e = over.cloneNode(false); e.append(g.extractContents()); if (e.textContent) add(e); };
        g.setStart(over, 0); g.setEndBefore(x); side((e) => over.before(e));
        g.setStartAfter(x); g.setEnd(over, over.childNodes.length); side((e) => over.after(e));
        over.replaceWith(...over.childNodes);
      }
    };
    const put = (...to) => { place(...to); unnest(); };
    const bare = () => { for (let again = true; again;) { again = false; for (const e of d.querySelectorAll("strong, em, a, u, s")) if (!e.textContent) { e.remove(); again = true; } } };
    const words = (p) => { const w = [...p.textContent.matchAll(/[^\s]+/g)], i = rnd(w.length), j = Math.min(w.length - 1, i + rnd(4)); return [w[i].index, w[j].index + w[j][0].length, w.length]; };
    const any = (p) => { const a = rnd(len(p)), z = a + 1 + rnd(len(p) - a); return [a, z]; };
    const wrap = (p, [a, z], tag) => { for (const n of stretch(p, a, z)) if (!n.parentNode.closest(tag)) { const e = d.createElement(tag); n.replaceWith(e); e.append(n); } };
    const drop = (p) => { const b = holds(p), over = b.parentNode; if (over.localName === "td") p.replaceChildren(); else { b.remove(); if (/^[uo]l$/.test(over.localName) && !over.children.length) over.remove(); } };
    const join = (p, q) => { p.append(...q.childNodes); drop(q); }, near = (p, q) => q && !p.closest("td") && !q.closest("td") && !(q.compareDocumentPosition(p) & 8) && ![...d.querySelectorAll("table")].some((t) => p.compareDocumentPosition(t) & 4 && t.compareDocumentPosition(q) & 4);
    // (small things done elsewhere between a cut and its paste)
    const little = async (n, not) => { for (; n > 0; n--) { const l = ps().filter((x) => x !== not && len(x) > 3), p = l[rnd(l.length)]; if (!p) return; const k = rnd(3); if (!k) put(p, rnd(len(p) + 1), [text("theornXQ"[rnd(8)])]); else if (k === 1) { const a = rnd(len(p)); stretch(p, a, a + 1).forEach((x) => x.remove()); } else { const [a, z, all] = words(p); if (all < 3 || z - a > len(p) - 3) continue; stretch(p, a, z).forEach((x) => x.remove()); } await between(); } };
    // (what is taken out of a paragraph, with its bold and its links)
    const lift = (p, a, z) => { stretch(p, a, z); const g = d.createRange(), ts = texts(p); let at = 0, one = null, two = null; for (const t of ts) { if (at >= a && at + t.length <= z) { one ??= t; two = t; } at += t.length; } g.setStartBefore(one); g.setEndAfter(two); const mine = ts.slice(ts.indexOf(one), ts.indexOf(two) + 1), marks = mine.map((t) => { const l = []; for (let e = t.parentNode; e !== p; e = e.parentNode) l.push(e.cloneNode(false)); return l; }); mine.forEach((t) => t.remove()); return mine.map((t, i) => marks[i].reduce((x, e) => { e.append(x); return e; }, t)); };
    return async (op) => {
      const all = ps(), p = all[rnd(all.length)], next = all[all.indexOf(p) + 1]; if (!p) return false;
      if (op === "undone") { if (!past.length) return false; d.body.replaceChildren(...past.pop().childNodes); return true; }
      const was = copy(d.body); let ok = true;
      if (op === "letter") put(p, rnd(len(p) + 1), [text("theornXQ"[rnd(8)])]);
      else if (op === "type") put(p, rnd(len(p) + 1), [text([" the offer", "new words ", "the ", " one"][rnd(4)])]);
      else if (op === "enter") { if (len(p) < 3) return false; const at = 1 + rnd(len(p) - 1), b = holds(p), q = d.createElement("p"), g = d.createRange(); if (p.style.textAlign) q.style.textAlign = p.style.textAlign; stretch(p, 0, at); const first = texts(p); let k = 0, n = first.find((t) => (k += t.length) > at - 0 && k - t.length >= at); if (!n) return false; g.setStart(n, 0); g.setEnd(p, p.childNodes.length); const keep = new Map(texts(p).map((t) => [t.nodeValue + "\0" + t.o.join(), t])), rest = texts(p).slice(texts(p).indexOf(n)).map((t) => t.o); q.append(g.extractContents()); texts(q).forEach((t, i) => { t.o = rest[i]; }); if (keep.size && b !== p) { const li = d.createElement("li"); li.append(q); b.after(li); } else p.after(q); }
      else if (op === "joining") { if (!near(p, next)) return false; join(p, next); }
      else if (op === "cut words" || op === "cut anywhere") { const [a, z] = op === "cut words" ? words(p) : any(p); if (op === "cut words" && a === 0 && z === len(p)) return false; stretch(p, a, z + (op === "cut words" && /\s/.test(p.textContent[z] ?? "") ? 1 : 0)).forEach((n) => n.remove()); }
      else if (op === "one letter gone") { const a = rnd(len(p)); stretch(p, a, a + 1).forEach((n) => n.remove()); }
      else if (op === "cut across") { if (!near(p, next)) return false; stretch(p, rnd(len(p)), len(p)).forEach((n) => n.remove()); stretch(next, 0, rnd(len(next))).forEach((n) => n.remove()); join(p, next); }
      else if (op === "bold words" || op === "bold anywhere" || op === "slanted") wrap(p, op === "bold anywhere" ? any(p) : words(p).slice(0, 2), op === "slanted" ? "em" : "strong");
      else if (op === "unbold") { const b = [...d.querySelectorAll("strong")]; if (!b.length) return false; const x = b[rnd(b.length)]; x.replaceWith(...x.childNodes); }
      else if (op === "typed over") { const [a, z] = words(p), ns = stretch(p, a, z); ns[0].before(text(["order", "the", "one other", "X"][rnd(4)])); ns.forEach((n) => n.remove()); }
      else if (op === "moved paragraph") { const tops = all.filter((x) => x.parentNode === d.body); if (tops.length < 2) return false; const x = tops[rnd(tops.length)], y = tops[rnd(tops.length)]; if (x === y) return false; y.before(x); }
      else if (op === "cut and pasted" || op === "dragged" || op === "copied") { const [a, z] = words(p), ns = stretch(p, a, z), q = all[rnd(all.length)], moved = text(ns.map((n) => n.nodeValue).join("")); if (op !== "copied") { moved.o = ns.flatMap((n) => n.o); ns.forEach((n) => n.remove()); if (op !== "dragged") await between(); } put(q, rnd(len(q) + 1), [moved]); }
      else if (op === "edited and moved") { // (typed in or cut from, cut whole, the empty line taken away or not, something else done, and pasted on a new line or among words)
        const tops = all.filter((x) => x.parentNode === d.body && len(x) > 3); if (tops.length < 2) return false; const x = tops[rnd(tops.length)];
        for (let n = rnd(3); n > 0; n--) { if (rnd(3)) put(x, rnd(len(x) + 1), [text([" five", "the", "o", " one offer"][rnd(4)])]); else { const a = rnd(len(x) - 1); stretch(x, a, a + 1).forEach((n) => n.remove()); } await between(); }
        const mine = lift(x, 0, len(x)); await between(); if (rnd(3)) { x.remove(); await between(); } await little(rnd(4), x);
        const others = ps().filter((y) => y !== x && y.parentNode === d.body); if (!others.length) return false; const y = others[rnd(others.length)];
        if (rnd(4)) { const q = d.createElement("p"); if (x.style.textAlign) q.style.textAlign = x.style.textAlign; if (rnd(2)) y.after(q); else y.before(q); await between(); q.append(...mine); } else put(y, rnd(len(y) + 1), mine);
      }
      else if (op === "cut, edited, pasted") { const [a, z] = rnd(3) ? words(p) : any(p), mine = lift(p, a, z); await between(); await little(1 + rnd(3), null); const l = ps(); if (!l.length) return false; const q = l[rnd(l.length)]; put(q, rnd(len(q) + 1), mine); }
      else if (op === "item lifted") { const l = [...d.querySelectorAll("li > p")]; if (!l.length) return false; const q = l[rnd(l.length)], li = q.parentNode, over = li.parentNode; if (li.nextElementSibling || over.parentNode !== d.body) return false; over.after(q); li.remove(); if (!over.children.length) over.remove(); }
      else if (op === "paragraph gone") { if (all.length < 3) return false; texts(p).forEach((n) => n.remove()); await between(); drop(p); }
      else if (op === "new paragraph") { const q = d.createElement("p"); if (holds(p) !== p || p.closest("td")) return false; p.after(q); await between(); q.append(text("fresh new line")); }
      if (!ok) return false;
      bare(); past.push(was); return true;
    };
  };
  const steps = async (f, u, seed, how, forced = null) => {
    const rnd = random(seed), got = await T.F.read(u, { name: "a." + f, keep: true, picture: async () => "note-image:11111111-1111-4111-8111-111111111111" }), base = solid(await look[f](u)), log = [];
    const d = new DOMParser().parseFromString(got.body, "text/html"); let n = 0;
    { const w = d.createTreeWalker(d.body, 4); while (w.nextNode()) w.currentNode.o = Array.from(w.currentNode.nodeValue.split(""), (ch) => (/\S/.test(ch) ? n++ : null)); }
    const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
    const note = () => { const w = d.createTreeWalker(d.body, 4), out = []; while (w.nextNode()) w.currentNode.nodeValue.split("").forEach((ch, i) => /\S/.test(ch) && out.push({ ch, o: w.currentNode.o[i], a: w.currentNode.parentNode.closest("a")?.getAttribute("href") ?? "", p: w.currentNode.parentNode.closest("p, td") })); return out; };
    if (!same(note().map((l) => l.ch), base.ls.map((l) => l.ch))) return { skip: true };
    let body = got.body, type = "rich", truth;
    // (the caret stands where a change ended, and the editor says so, but not always: three sittings in four)
    let said = null;
    const caret = () => { if (type !== "rich") return null; const now = note(), a = said, b = now.map((l) => l.o); said = b; if (!a || seed % 4 === 0) return null; let p = 0, s = 0; const most = Math.min(a.length, b.length); while (p < most && a[p] === b[p]) p++; while (s < most - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++; return p + s === a.length + b.length - most || p + s < most ? null : now.slice(0, b.length - s).map((l) => l.ch).join(""); };
    const hand = async () => { const before = caret(); if (how !== "jump") await T.F.follow?.({ type, body }, got.kept, false, before); }; said = note().map((l) => l.o);
    if (how === "markdown") { // (the same words as Markdown: its letters are the note's, but for the signs and the links' addresses)
      const { htmlToMarkdown } = T.N; type = "plain"; body = htmlToMarkdown(got.body);
      const plainly = (s) => [...s.matchAll(/\]\([^)]*\)|[^]/g)].flatMap((m) => (m[0].length === 1 && /[a-z.\d]/i.test(m[0]) ? [m.index] : []));
      const at = plainly(body), ids = Array(body.length).fill(null); if (at.length !== base.ls.length || /^\d|^\|.*-/m.test(body)) return { skip: true }; at.forEach((i, k) => { ids[i] = k; });
      await hand();
      let cs = body.split("").map((ch, i) => ({ ch, o: ids[i] }));
      const k = 1 + rnd(4);
      for (let e = 0; e < k; e++) {
        const s = cs.map((c) => c.ch).join(""), w = [...s.matchAll(/(?<![\w(/.:])[a-z]+(?: [a-z]+){0,2}(?![\w/.:?])/g)]; if (!w.length) break;
        const m = w[rnd(w.length)], op = ["cut", "type", "letter", "middle", "over", "bold"][rnd(6)]; let a = m.index, z = a + m[0].length, t = "";
        if (op === "cut") { if (s[z] === " ") z++; else if (s[a - 1] === " ") a--; } else if (op === "type") { z = a; t = "the one "; } else if (op === "letter") { a += rnd(m[0].length); z = a; t = "o"; } else if (op === "middle") { a += rnd(m[0].length); z = a + 1 + rnd(z - a); } else if (op === "over") t = "other"; else { if (/[*_]/.test(s[a - 1] + s[z])) continue; cs.splice(z, 0, { ch: "*", o: null }, { ch: "*", o: null }); z = a; t = "**"; }
        cs.splice(a, z - a, ...t.split("").map((ch) => ({ ch, o: null }))); log.push(`${op} ${JSON.stringify(s.slice(Math.max(0, a - 12), a) + "<" + s.slice(a, z) + ">" + t)}`); body = cs.map((c) => c.ch).join(""); await hand();
      }
      const now = plainly(body).map((i) => cs[i]); truth = now.map((c) => ({ ...c, a: null }));
      // (only where Markdown still reads as those letters)
      const shown = new DOMParser().parseFromString(T.N.markdownToHtml(body), "text/html").body.textContent.replace(/\s/g, ""); if (shown !== truth.map((c) => c.ch).join("")) return { skip: true };
    } else {
      const between = async () => { body = T.N.cleanHtml(d.body.innerHTML); await hand(); }, edit = edits(d, rnd, between), names = Object.keys(OPS), k = forced ? 1 : 1 + rnd(5);
      for (let e = 0; e < k; e++) { const op = forced ?? names[rnd(names.length)], before = d.body.textContent; if (!(await edit(op))) continue; log.push(op); if (globalThis.SHOW) log.push(before.slice(0, 400) + " → " + d.body.innerHTML); body = T.N.cleanHtml(d.body.innerHTML); await hand(); }
      truth = note();
    }
    if (!log.length) return { skip: true };
    const { blob, lost } = await T.F.writeBack({ type, body, link: { name: "a." + f } }, f, got.kept, { picture: async () => new Blob([Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0))], { type: "image/png" }) });
    const bad = [], out = await T.bytes(blob);
    if (!lost) {
      const now = solid(await look[f](out)), say = (...x) => bad.length < 4 && bad.push(x.join(" "));
      const word = (l, i) => l.slice(Math.max(0, i - 8), i).map((x) => x.ch).join("") + "<<" + l.slice(i, i + 8).map((x) => x.ch).join("") + ">>";
      if (!same(now.ls.map((l) => l.ch), truth.map((l) => l.ch))) say("WORDS", now.ls.map((l) => l.ch).join("").slice(0, 200), "| want", truth.map((l) => l.ch).join("").slice(0, 200));
      else {
        truth.forEach((l, i) => { const o = base.ls[l.o]; if (!o) return; const seen = (x) => (l.a !== null && l.a !== o.a ? x.replace(/\b(c|cf|color)=\S+( \d+, \d+\))?/, "").trim() : x); if (seen(now.ls[i].look) !== seen(o.look)) say("LOOK", word(truth, i), o.look, "=>", now.ls[i].look); if ((l.a === null || l.a === o.a) && now.ls[i].a !== o.a) say("LINK", word(truth, i), o.a, "=>", now.ls[i].a); });
        const at = new Map(truth.map((l, i) => [l.o, i]));
        const lines = new Map(); truth.forEach((l, i) => { if (l.p) lines.set(l.p, [...(lines.get(l.p) ?? []), i]); });
        // (a web page's side is shown in the note: what it shows is right)
        const shownAt = f === "html" ? [...T.N.cleanHtml(body).matchAll(/<(p|li|td|th|h\d)\b([^>]*)>|<[^>]*>|&[#\w]+;|[^<]/g)].reduce((o, [x, tag, rest]) => { if (tag) o.side = /text-align: ?(\w+)/.exec(rest)?.[1] ?? ""; else if (x[0] !== "<" && /\S/.test(x) && x !== "&nbsp;") o.at.push(o.side); return o; }, { side: "", at: [] }).at : null;
        for (const l of lines.values()) { const from = new Set(l.flatMap((i) => base.ls[truth[i].o] ?? []).map((x) => x.p)), one = l.find((i) => base.ls[truth[i].o]); if (from.size === 1 && now.ls[one].side !== base.ls[truth[one].o].side && shownAt?.[one] !== now.ls[one].side) say("SIDE", word(truth, one), base.ls[truth[one].o].side || "-", "=>", now.ls[one].side || "-"); }
        for (const m of base.marks) { if (!m.at) continue; const x = at.get(m.at - 1), y = at.get(m.at); if (x === undefined || y !== x + 1) continue; if (!now.marks.some((k) => k.name === m.name && k.at === y)) say("PLACE", m.name, word(truth, y)); }
      }
    }
    return { lost: !!lost, bad, log };
  };
  Object.assign(T, { random, model, make, steps, OPS: Object.keys(OPS) });
}

(async () => {
  const { createServer } = await import("vite");
  const vite = await createServer({ root: ROOT, configFile: path.join(ROOT, "vite.config.js"), logLevel: "error", server: { port: 5399, strictPort: false } });
  await vite.listen();
  const base = `http://localhost:${vite.config.server.port}`, b = await pw[process.env.BROWSER ?? "chromium"].launch(), p = await b.newPage(), said = new Map();
  p.on("console", (m) => { const why = m.text().match(/^linked (?:file|page), not placed: (.{0,60})/)?.[1]; if (why) said.set(why, (said.get(why) ?? 0) + 1); else if (/^check/.test(m.text())) console.log(m.text()); });
  await p.route(base + "/__documents", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><title>documents</title>" }));
  await p.goto(base + "/__documents");
  await p.evaluate(async () => {
    const F = await import("/src/lib/docFiles.js"), N = await import("/src/lib/noteFormat.js"), JSZip = (await import("/node_modules/.vite/deps/jszip.js").catch(() => import("jszip"))).default;
    const bytes = async (x) => new Uint8Array(await x.arrayBuffer()), latin = (u) => Array.from(u, (c) => String.fromCharCode(c)).join("");
    window.T = { F, N, bytes, latin, zip: async (files) => { const z = new JSZip(); for (const [k, v] of Object.entries(files)) z.file(k, v); return bytes(await z.generateAsync({ type: "blob" })); },
      parts: async (u) => { const z = await JSZip.loadAsync(u), out = {}; for (const k of Object.keys(z.files)) if (!z.files[k].dir && /xml|rels|mimetype/.test(k)) out[k] = await z.file(k).async("string"); return out; } };
  });
  await p.evaluate(helpers);
  if (process.env.SHOW) await p.evaluate(() => { globalThis.SHOW = true; });
  let fail = 0;
  const report = (name, r) => { fail += r.silent.length; console.log(`${name}: ${r.n} runs, asked ${r.asked} (${((100 * r.asked) / Math.max(1, r.n)).toFixed(1)} %), silent ${r.silent.length}${r.slow ? `, slowest ${r.slow} ms` : ""}`); for (const s of r.silent.slice(0, Number(process.env.MOST ?? 6))) console.log("   ", s); if (process.env.WHY) for (const [t, n] of [...said].sort((x, y) => y[1] - x[1]).slice(0, 6)) console.log("    why", n, t); said.clear(); };
  const go = (list) => p.evaluate(async (list) => { const r = { n: 0, asked: 0, silent: [], slow: 0 }; for (const [f, seed, how, op, given] of list) { const u = given ? Uint8Array.from(atob(given), (c) => c.charCodeAt(0)) : await T.make[f](T.model(T.random(seed + 7_000_000))), t = performance.now(); let x; try { x = await T.steps(f, u, seed, how, op); } catch (e) { r.silent.push(`seed ${seed} ERROR ${e.stack?.slice(0, 300)}`); continue; } if (x.skip) continue; r.n++; r.slow = Math.max(r.slow, Math.round(performance.now() - t)); if (x.lost) { r.asked++; if (globalThis.SHOW) console.log("check asked", seed, x.log.join("; ")); } else if (x.bad.length) r.silent.push(`seed ${seed} ${x.log.join("; ")}: ${x.bad.join(" | ")}`); } return r; }, list);
  const some = async (name, all) => { const r = { n: 0, asked: 0, silent: [], slow: 0 }; for (let i = 0; i < all.length; i += 50) { const x = await go(all.slice(i, i + 50)); r.n += x.n; r.asked += x.asked; r.silent.push(...x.silent); r.slow = Math.max(r.slow, x.slow); } report(name, r); };
  for (const how of hows) for (const f of only) await some(`${f}, ${how}`, Array.from({ length: RUNS }, (_, i) => [f, FIRST + i, how, null, null]));
  // (one everyday edit: how often is it asked about?)
  if (process.env.EACH) for (const op of await p.evaluate(() => T.OPS)) for (const f of only) await some(`one edit, ${op}, ${f}`, Array.from({ length: Number(process.env.EACH) }, (_, i) => [f, FIRST + 50_000 + i, "steps", op, null]));
  if (dir) for (const name of fs.readdirSync(dir).filter((x) => /\.(docx|odt|rtf|html)$/.test(x))) await some(name, Array.from({ length: RUNS }, (_, i) => [name.split(".").at(-1), FIRST + i, "steps", null, fs.readFileSync(path.join(dir, name)).toString("base64")]));
  await b.close(); await vite.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
