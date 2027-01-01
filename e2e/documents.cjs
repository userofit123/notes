// Documents there and back, in a real browser. Save as: links, lists (nested, numbered from any number, checklists) and
// table cells come back from Word, OpenDocument and RTF as they were. A linked file: saving changes only what was
// edited, and everything Notes doesn't know stays in the file. Files and books that unpack to too much are refused, and
// a book loads nothing from the web. Fails (exit 1) on any failed check.
//   node e2e/documents.cjs        (starts its own Vite server for this folder; NOTES_ROOT=<folder> for another copy)
/* global T -- the helpers put in the page below */
const { chromium } = require("playwright");
const path = require("path");
const ROOT = process.env.NOTES_ROOT ?? path.resolve(__dirname, "..");
const results = {};
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null).slice(0, 1500); };

(async () => {
  const { createServer } = await import("vite");
  const vite = await createServer({ root: ROOT, configFile: path.join(ROOT, "vite.config.js"), logLevel: "error", server: { port: 5299, strictPort: false } });
  await vite.listen();
  const base = `http://localhost:${vite.config.server.port}`;
  const b = await chromium.launch();
  const p = await (await b.newContext()).newPage();
  const errs = [], outside = [];
  p.on("pageerror", (e) => errs.push(e.message));
  p.on("console", (m) => /linked (file|page):/.test(m.text()) && errs.push(m.text()));
  await p.route("**/*", (r) => { const u = r.request().url(); if (u.startsWith(base) || /^(blob|data):/.test(u)) return r.fallback(); outside.push(u); return r.fulfill({ status: 200, contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg'/>" }); });
  await p.route(base + "/__documents", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"script-src 'self' 'wasm-unsafe-eval'\"><title>documents</title>" }));
  await p.goto(base + "/__documents");
  await p.evaluate(async () => {
    const F = await import("/src/lib/docFiles.js"), JSZip = (await import("/node_modules/.vite/deps/jszip.js").catch(() => import("jszip"))).default;
    const bytes = async (x) => new Uint8Array(await x.arrayBuffer()), latin = (u) => Array.from(u, (c) => String.fromCharCode(c)).join("");
    window.T = { F, JSZip, bytes, latin,
      zip: async (files) => { const z = new JSZip(); for (const [k, v] of Object.entries(files)) z.file(k, v); return bytes(await z.generateAsync({ type: "blob", compression: "DEFLATE" })); },
      parts: async (u) => { const z = await JSZip.loadAsync(u), out = {}; for (const k of Object.keys(z.files)) if (!z.files[k].dir) out[k] = latin(await z.file(k).async("uint8array")); return out; },
      // opens a file as a linked one, changes the note, saves it back: { lost, same, out, body, again }
      round: async (u, name, edit) => {
        const got = await F.read(u, { name, keep: true }), body = edit(got.body);
        const { blob, lost } = await F.writeBack({ type: got.type, body, link: { name } }, F.formatOf(name), got.kept, { picture: async () => null });
        const out = await bytes(blob), again = (await F.read(out, { name })).body;
        return { lost, same: out.length === u.length && out.every((x, i) => x === u[i]), out, before: got.body, body, again };
      } };
  });

  // ---- Save as, and opened again ----
  const LISTS = `<h1>Head <a href="https://example.org/h?a=1&amp;b=2">link</a></h1><p>It’s “quoted” — <strong>bold</strong> <em>slanted</em> <u>under</u> <s>gone</s> x<sup>2</sup> H<sub>2</sub>O</p><ul><li><p>one</p><ol><li><p>one a</p><ul><li><p>deep</p></li><li><p>deep <a href="https://example.org/l">linked</a></p></li></ul></li><li><p>one b</p></li></ol></li><li><p>two</p></li></ul><p>Between</p><ol start="5"><li><p>five</p></li><li><p>six</p></li></ol><p>And</p><ol><li><p>first</p></li><li><p>second</p></li></ol><ul data-type="taskList"><li data-checked="true" data-type="taskItem"><p>done</p></li><li data-checked="false" data-type="taskItem"><p>to do</p></li></ul><h2>שלום עולם</h2><p>Привет мир, 你好世界, 😀 end</p><table><tbody><tr><td><p>cell</p><p>second para</p></td><td><p><a href="mailto:a@example.org">mail</a></p></td></tr><tr><td><ul><li><p>in a cell</p></li></ul></td><td><p>last</p></td></tr></tbody></table><p>End</p>`;
  const rounds = await p.evaluate(async (html) => {
    const { cleanHtml } = await import("/src/lib/noteFormat.js"), want = cleanHtml(html), out = { want };
    for (const f of ["docx", "odt", "rtf"]) { const u = await T.bytes(await T.F.write({ title: "", type: "rich", body: want }, f, { picture: null })); out[f] = (await T.F.read(u, { name: "x." + f })).body; }
    return out;
  }, LISTS);
  const plain = (h) => h.replace(/<(table|colgroup|col|td|th)[^>]*>/g, "<$1>").replace(/<\/?(colgroup|col)>/g, "");
  for (const f of ["docx", "odt", "rtf"]) check(`${f}: links, lists in lists, numbers, checklists, cells and every alphabet come back`, plain(rounds[f]) === plain(rounds.want), { got: plain(rounds[f]), want: plain(rounds.want) });
  const looks = await p.evaluate(async () => { const n = { title: "", type: "rich", body: '<p><span style="color: #e5484d; font-size: 20px">red</span> <mark data-color="#ffe36b" style="background-color: #ffe36b">marked</mark></p>' }; return { docx: (await T.parts(await T.bytes(await T.F.write(n, "docx"))))["word/document.xml"], odt: (await T.parts(await T.bytes(await T.F.write(n, "odt"))))["content.xml"], rtf: await (await T.F.write(n, "rtf")).text() }; });
  check("colour, size and highlight are in the documents", /w:color w:val="e5484d"/.test(looks.docx) && /w:sz w:val="30"/.test(looks.docx) && /w:fill="ffe36b"/.test(looks.docx) && /fo:color="#e5484d"/.test(looks.odt) && /\\red229\\green72\\blue77;/.test(looks.rtf), looks);

  // ---- RTF's own signs and alphabets ----
  const rtf = await p.evaluate(async () => {
    const read = async (s) => (await T.F.read(Uint8Array.from(s, (c) => c.charCodeAt(0)), { name: "a.rtf" })).body;
    const R = String.raw;
    return { signs: await read(R`{\rtf1\ansi It\rquote s \ldblquote quoted\rdblquote  a\emdash b \bullet  c\endash d \lquote x\par}`),
      cyr: await read(R`{\rtf1\ansi\ansicpg1251\deff0{\fonttbl{\f0\fcharset204 Arial;}}\f0 \'cf\'f0\'e8\'e2\'e5\'f2\par}`),
      mixed: await read(R`{\rtf1\ansi\ansicpg1252\deff0{\fonttbl{\f0\fcharset0 Arial;}{\f1\fnil\fcharset161 Arial;}{\f2\fcharset128 MS Gothic;}}\f0 caf\'e9 {\f1\'e1\'e2} {\f2\'93\'fa\'96\'7b} \'93q\'94\par}`),
      wordpad: await read(R`{\rtf1\ansi\pard{\pntext\f1\'B7\tab}{\*\pn\pnlvlblt\pnf1\pnindent0{\pntxtb\'B7}}\fi-200\li200 one\par{\pntext\f1\'B7\tab}two\par\pard after\par}`) };
  });
  check("RTF: apostrophes, quotes, dashes and bullets by name", rtf.signs === "<p>It’s “quoted” a—b • c–d ‘x</p>", rtf.signs);
  check("RTF: letters in the alphabet the file names", rtf.cyr === "<p>Привет</p>", rtf.cyr);
  check("RTF: letters in each font's alphabet", rtf.mixed === "<p>café αβ 日本 “q”</p>", rtf.mixed);
  check("RTF: WordPad's bullets", rtf.wordpad === "<ul><li><p>one</p></li><li><p>two</p></li></ul><p>after</p>", rtf.wordpad);

  // ---- a linked text file ----
  const text = await p.evaluate(async () => {
    const enc = new TextEncoder(), u16 = (s) => { const o = [0xff, 0xfe]; for (const c of s) { const v = c.charCodeAt(0); o.push(v & 255, v >> 8); } return new Uint8Array(o); };
    const cases = { crlf: new Uint8Array([0xef, 0xbb, 0xbf, ...enc.encode("# One\r\n\r\nold word\r\nlast\r\n")]), utf16: u16("One\r\nold word\r\nПривет\r\n"), latin: Uint8Array.from("caf\xe9\r\nold word\x93\n\tmixed\r\n", (c) => c.charCodeAt(0)) }, out = {};
    for (const [k, u] of Object.entries(cases)) {
      const same = await T.round(u, "a.md", (x) => x), edit = await T.round(u, "a.md", (x) => x.replace("old word", "new\nline"));
      out[k] = { same: same.same, lost: edit.lost, want: T.latin(u), got: T.latin(edit.out) };
    }
    out.more = T.latin((await T.round(cases.latin, "a.txt", (x) => x + "я")).out);
    return out;
  });
  check("linked text: unchanged gives the same bytes", text.crlf.same && text.utf16.same && text.latin.same, text);
  check("linked text: an edit keeps the byte mark, alphabet and line endings", text.crlf.got === text.crlf.want.replace("old word", "new\r\nline") && text.latin.got === text.latin.want.replace("old word", "new\r\nline") && text.utf16.got === text.utf16.want.replace([..."old word"].map((c) => c + "\0").join(""), [..."new\r\nline"].map((c) => c + "\0").join("")), text);
  check("linked text: a letter its alphabet lacks makes it UTF-8", text.more.startsWith("caf\xc3\xa9") && text.more.endsWith("\xd1\x8f"), text.more);

  // ---- a linked web page ----
  const PAGE = `<!DOCTYPE html>\n<html lang='en'>\n<head><meta charset=utf-8><title>Page</title>\n<meta name="description" content="About">\n<link rel=stylesheet href="css/site.css"><style>p{color:red}</style></head>\n<body class=wide>\n<div id="main"><h1 onclick="go()">Top</h1>\n<p class="lead">Old word with <a href="other.html">a page</a> and <b>bold</b>.</p>\n<img src="pics/a.png" alt=A>\n<ul class=nav><li>alpha</li><li>beta</li></ul><hr>\n<table><tr><td>c1<td>c2</table></div>\n<script>var x = "<p>no</p>";</script>\n</body>\n</html>\n`;
  const page = await p.evaluate(async (src) => {
    const u = new TextEncoder().encode(src), out = {}, go = async (k, f) => { const r = await T.round(u, "a.html", f); out[k] = { lost: r.lost, same: r.same, text: new TextDecoder().decode(r.out), ok: r.again === r.body, body: r.body, again: r.again }; };
    await go("same", (x) => x);
    await go("word", (x) => x.replace("Old word", "New word"));
    await go("bold", (x) => x.replace("Old word", "<strong>Old</strong> word"));
    await go("item", (x) => x.replace("<li><p>alpha</p></li>", "<li><p>alpha</p></li><li><p>added</p></li>"));
    await go("para", (x) => x.replace("<ul>", "<p>Fresh</p><ul>"));
    await go("gone", (x) => x.replace("<li><p>beta</p></li>", ""));
    await go("cell", (x) => x.replace("c2", "c2 more"));
    await go("nest", (x) => x.replace("<li><p>alpha</p></li><li><p>beta</p></li>", "<li><p>alpha</p><ul><li><p>beta</p></li></ul></li>"));
    await go("indented", (x) => x.replace("</table>", "</table><ul><li><p>x</p></li></ul>").replace("<li><p>beta</p></li>", "<li><p>beta</p><ul><li><p>gamma</p></li></ul></li><li><p>delta</p></li>"));
    await go("quote", (x) => x.replace(/<p>Old.*?<\/p>/, "<blockquote>$&</blockquote>"));
    await go("apart", (x) => x.replace("Top", "Tip").replace("beta", "gamma").replace("c1", "c9"));
    await go("rebuilt", (x) => "<ol><li><p>all</p><ul><li><p>new</p></li></ul></li></ol>" + x.replace(/<h1>.*?<\/h1>/, ""));
    return out;
  }, PAGE);
  check("linked page: unchanged gives the same bytes", page.same.same, page.same);
  check("linked page: an edited word is the only change", page.word.text === PAGE.replace("Old word", "New word") && !page.word.lost, page.word);
  check("linked page: a word made bold", page.bold.text === PAGE.replace("Old word", "<strong>Old</strong> word") && !page.bold.lost, page.bold);
  check("linked page: an item, a paragraph and a cell's words, and nothing else", page.item.text === PAGE.replace("<li>alpha</li>", "<li>alpha</li><li>added</li>") && /<p>Fresh<\/p>/.test(page.para.text) && page.para.text.replace(/<p>Fresh<\/p>/, "") === PAGE && page.cell.text === PAGE.replace("c2", "c2 more") && page.gone.text === PAGE.replace("<li>beta</li>", ""), { i: page.item, p: page.para, c: page.cell, g: page.gone });
  check("linked page: every change reads back", ["word", "bold", "item", "para", "gone", "cell", "nest", "rebuilt", "indented"].every((k) => page[k].ok), page);
  check("linked page: its head, styles and script stay through all of them", ["item", "para", "nest"].every((k) => ["css/site.css", "p{color:red}", 'content="About"', "go()", "var x", "pics/a.png"].every((w) => page[k].text.includes(w))) && !page.rebuilt.lost && page.rebuilt.text.includes("var x"), [page.para, page.nest, page.rebuilt].map((x) => [x.lost, x.text]));
  check("linked page: edits far apart change only those words", page.apart.text === PAGE.replace("Top", "Tip").replace("beta", "gamma").replace("c1", "c9"), page.apart);
  check("linked page: what can't be placed is asked about, and the head stays", page.quote.lost && page.quote.again.includes("<blockquote><p>Old word") && page.quote.text.includes("p{color:red}"), page.quote);

  // ---- a linked Word file, as Word makes them ----
  const docs = await p.evaluate(async () => {
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"', H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
    const t = (s, pr = "") => `<w:r w:rsidR="00A1">${pr ? `<w:rPr>${pr}</w:rPr>` : ""}<w:t xml:space="preserve">${s}</w:t></w:r>`, para = (x, pr = "") => `<w:p w:rsidR="00B2">${pr ? `<w:pPr>${pr}</w:pPr>` : ""}${x}</w:p>`;
    const num = (id, l = 0) => `<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${l}"/><w:numId w:val="${id}"/></w:numPr>`;
    const body = para(t("Title here"), '<w:pStyle w:val="Heading1"/>') + para("") + para(t("Old ") + t("word", '<w:rFonts w:ascii="Papyrus"/><w:color w:val="FF0000"/>') + t(" in red") + '<w:r><w:footnoteReference w:id="2"/></w:r>' + t(" and after."), '<w:spacing w:after="400"/><w:ind w:left="500"/>')
      + para('<w:commentRangeStart w:id="1"/>' + t("Commented") + '<w:commentRangeEnd w:id="1"/><w:r><w:commentReference w:id="1"/></w:r>' + t(" words") + '<w:del w:id="9" w:author="x"><w:r><w:delText>struck</w:delText></w:r></w:del>')
      + para(t("five"), num(1)) + para(t("six"), num(1)) + para(t("dot"), num(2)) + para(t("inner"), num(2, 1)) + para(t("Go to ") + `<w:hyperlink r:id="rId9">${t("the site")}</w:hyperlink>` + t("."))
      + `<w:tbl><w:tblPr><w:tblStyle w:val="Fancy"/></w:tblPr><w:tr>${["a", "b"].map((x) => `<w:tc><w:tcPr><w:shd w:fill="EEEEEE"/></w:tcPr>${para(t(x))}</w:tc>`).join("")}</w:tr><w:tr><w:tc>${para("")}</w:tc><w:tc>${para(t("d"))}</w:tc></w:tr></w:tbl>` + para(t("The end"));
    const rel = (id, k, tg, x = "") => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${k}" Target="${tg}"${x}/>`, ov = (n, k) => `<Override PartName="/word/${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${k}+xml"/>`;
    const lvl = (l, f, tx, st = 1) => `<w:lvl w:ilvl="${l}"><w:start w:val="${st}"/><w:numFmt w:val="${f}"/><w:lvlText w:val="${tx}"/></w:lvl>`;
    const docx = await T.zip({ "[Content_Types].xml": `${H}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>${ov("styles", "styles") + ov("numbering", "numbering") + ov("footnotes", "footnotes") + ov("comments", "comments") + ov("header1", "header")}</Types>`,
      "_rels/.rels": `${H}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel("rId1", "officeDocument", "word/document.xml")}</Relationships>`,
      "word/_rels/document.xml.rels": `${H}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel("rId1", "styles", "styles.xml") + rel("rId2", "numbering", "numbering.xml") + rel("rId3", "footnotes", "footnotes.xml") + rel("rId4", "comments", "comments.xml") + rel("rId5", "header", "header1.xml") + rel("rId9", "hyperlink", "https://example.org/", ' TargetMode="External"')}</Relationships>`,
      "word/styles.xml": `${H}<w:styles ${W}><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style><w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/></w:style></w:styles>`,
      "word/numbering.xml": `${H}<w:numbering ${W}><w:abstractNum w:abstractNumId="0">${lvl(0, "decimal", "%1.", 5)}</w:abstractNum><w:abstractNum w:abstractNumId="1">${lvl(0, "bullet", "•") + lvl(1, "bullet", "o")}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`,
      "word/footnotes.xml": `${H}<w:footnotes ${W}><w:footnote w:id="2"><w:p><w:r><w:t>Foot words</w:t></w:r></w:p></w:footnote></w:footnotes>`, "word/comments.xml": `${H}<w:comments ${W}><w:comment w:id="1" w:author="x"><w:p><w:r><w:t>Remark</w:t></w:r></w:p></w:comment></w:comments>`, "word/header1.xml": `${H}<w:hdr ${W}><w:p><w:r><w:t>Letterhead</w:t></w:r></w:p></w:hdr>`,
      "word/document.xml": `${H}<w:document ${W}><w:body>${body}<w:sectPr><w:headerReference w:type="default" r:id="rId5"/></w:sectPr></w:body></w:document>` });
    const was = await T.parts(docx), out = {};
    const go = async (k, f) => { const r = await T.round(docx, "a.docx", f), now = await T.parts(r.out); out[k] = { edited: r.body !== r.before, lost: r.lost, same: r.same, ok: r.again === r.body, body: r.body, again: r.again, parts: Object.keys({ ...was, ...now }).filter((x) => was[x] !== now[x]), doc: now["word/document.xml"] }; };
    out.was = was["word/document.xml"];
    await go("same", (x) => x);
    await go("word", (x) => x.replace("word", "thing"));
    await go("bold", (x) => x.replace("word", "<strong>word</strong>"));
    await go("para", (x) => x.replace("<p>Commented", "<p>Brand new</p><p>Commented"));
    await go("gone", (x) => x.replace(/<p>Commented words<\/p>/, ""));
    await go("item", (x) => x.replace("<li><p>six</p></li>", "<li><p>six</p></li><li><p>seven</p></li>"));
    await go("list", (x) => x.replace("<p>Go to", '<ol start="3"><li><p>three</p><ul data-type="taskList"><li data-checked="false" data-type="taskItem"><label><input type="checkbox"><span></span></label><div><p>tick</p></div></li></ul></li></ol><p>Go to'));
    await go("link", (x) => x.replace("The end", 'The <a target="_blank" rel="noopener noreferrer nofollow" href="https://example.org/new">end</a>'));
    await go("head", (x) => x.replace("<p>The end</p>", "<h2>The end</h2>"));
    await go("cell", (x) => x.replace("<p>d</p>", "<p>d more</p>"));
    await go("foot", (x) => x.replace("Foot words", "Other words"));
    // ---- the same in OpenDocument and RTF, in files Notes wrote with pieces it doesn't know put in ----
    const note = { title: "", type: "rich", body: "<h1>Top</h1><p>Old word here</p><ol start=\"5\"><li><p>five</p></li><li><p>six</p><ul><li><p>in</p></li></ul></li></ol><p>Next</p><table><tbody><tr><td><p>a</p></td><td><p>b</p></td></tr></tbody></table><p>Last</p>" };
    const oz = await T.parts(await T.bytes(await T.F.write(note, "odt")));
    oz["content.xml"] = new TextDecoder().decode(Uint8Array.from(oz["content.xml"], (c) => c.charCodeAt(0))).replace("Old word here", 'Old <text:span text:style-name="Mine">word</text:span><office:annotation><text:p>Remark</text:p></office:annotation> here').replace("</office:automatic-styles>", '<style:style style:name="Mine" style:family="text"><style:text-properties fo:color="#ff0000"/></style:style></office:automatic-styles>');
    oz["Thumbnails/x.png"] = "keep";
    const odt = await T.zip(oz), owas = await T.parts(odt);
    const og = async (k, f) => { const r = await T.round(odt, "a.odt", f), now = await T.parts(r.out); out["odt " + k] = { edited: r.body !== r.before, lost: r.lost, same: r.same, ok: r.again === r.body, body: r.body, again: r.again, parts: Object.keys({ ...owas, ...now }).filter((x) => owas[x] !== now[x]), doc: now["content.xml"] }; };
    out.owas = owas["content.xml"];
    await og("same", (x) => x);
    await og("word", (x) => x.replace("word", "thing"));
    await og("bold", (x) => x.replace("word", "<strong>word</strong>"));
    await og("item", (x) => x.replace("<li><p>in</p></li>", "<li><p>in</p></li><li><p>in two</p></li>"));
    await og("outdented", (x) => x.replace("<ul><li><p>in</p></li></ul></li></ol>", "</li><li><p>in</p></li></ol>"));
    await og("kind", (x) => x.replace(/<ul>(.*?)<\/ul>/, "<ol>$1</ol>"));
    await og("split", (x) => x.replace("<p>five</p></li>", '<p>five</p></li></ol><p>Cut</p><ol start="6">'));
    await og("para", (x) => x.replace("<p>Next</p>", "<p>Next</p><p>Fresh</p>"));
    await og("gone", (x) => x.replace("<p>Next</p>", ""));
    await og("cell", (x) => x.replace("<p>b</p>", "<p>b</p><p>more</p>"));
    await og("row", (x) => x.replace("</tr>", "</tr>" + /<tr>.*<\/tr>/.exec(x)[0].replace("<p>a<", "<p>c<").replace("<p>b<", "<p>d<")));
    const rtf = T.latin(await T.bytes(await T.F.write(note, "rtf"))).replace("{\\stylesheet", "{\\header\\pard Letterhead\\par}{\\stylesheet"), ru = Uint8Array.from(rtf, (c) => c.charCodeAt(0));
    const rg = async (k, f) => { const r = await T.round(ru, "a.rtf", f); out["rtf " + k] = { edited: r.body !== r.before, lost: r.lost, same: r.same, ok: r.again === r.body, body: r.body, again: r.again, doc: T.latin(r.out) }; };
    out.rwas = rtf;
    await rg("same", (x) => x);
    await rg("word", (x) => x.replace("word", "жук"));
    await rg("two", (x) => x.replace("word", "thing").replace("six", "sixth"));
    await rg("list", (x) => x.replace("<li><p>five</p></li>", ""));
    return out;
  });
  const same = docs.same.same && docs["odt same"].same && docs["rtf same"].same;
  check("linked documents: unchanged gives the same bytes", same, [docs.same.same, docs["odt same"].same, docs["rtf same"].same]);
  check("linked Word: an edited word is the only change in the file", docs.word.parts.join() === "word/document.xml" && docs.word.doc.length === docs.was.length + 1 && docs.word.doc.includes('<w:color w:val="FF0000"/></w:rPr><w:t xml:space="preserve">thing</w:t>'), docs.word);
  check("linked Word: a word made bold keeps its font and colour", /<w:rFonts w:ascii="Papyrus"\/><w:b\/><w:color w:val="FF0000"\/>/.test(docs.bold.doc), docs.bold);
  for (const k of ["word", "bold", "para", "gone", "item", "list", "link", "head", "cell"]) check(`linked Word: ${k} reads back as written, nothing lost`, docs[k].edited && docs[k].ok && !docs[k].lost && (docs[k].doc.match(/footnoteReference/g) ?? []).length === 1 && docs[k].doc.includes("headerReference") && docs[k].doc.includes("Fancy"), docs[k]);
  check("linked Word: a comment beside the change stays", docs.para.doc.includes("commentReference") && docs.para.doc.includes("struck"), docs.para);
  check("linked Word: what can't be placed is asked about first", docs.foot.lost && docs.foot.again.includes("Other words") && docs.foot.doc.includes("headerReference"), docs.foot);
  check("linked OpenDocument: an edited word is the only change in the file", docs["odt word"].parts.join() === "content.xml" && docs["odt word"].doc.length === docs.owas.length + 1, docs["odt word"]);
  for (const k of ["word", "bold", "item", "outdented", "kind", "split", "para", "gone", "cell", "row"]) check(`linked OpenDocument: ${k} reads back as written, nothing lost`, docs["odt " + k].edited && docs["odt " + k].ok && !docs["odt " + k].lost && docs["odt " + k].doc.includes("Remark") && docs["odt " + k].doc.includes("Mine"), docs["odt " + k]);
  check("linked RTF: edited words are the only change in the file", docs["rtf word"].doc === docs.rwas.replace("Old word", "Old \\u1078?\\u1091?\\u1082?") && docs["rtf two"].doc === docs.rwas.replace("Old word", "Old thing").replace("six}", "sixth}") && !docs["rtf word"].lost && docs["rtf word"].ok && docs["rtf two"].ok, [docs["rtf word"], docs["rtf two"]]);
  check("linked RTF: another shape is asked about first", docs["rtf list"].lost && docs["rtf list"].ok, docs["rtf list"]);

  // ---- files that unpack to too much, and text that took long ----
  const big = await p.evaluate(async () => {
    const out = {}, lots = new Blob(Array(100).fill(" ".repeat(1_000_000))), N = await import("/src/lib/noteFormat.js"), M = await import("/src/lib/mdPaint.js"), B = await import("/src/lib/bookOpen.js");
    const why = async (f) => { const t = performance.now(); try { await f(); return "opened"; } catch (e) { return [e.message, Math.round(performance.now() - t)]; } };
    const word = await T.zip({ "word/document.xml": lots }), odt = await T.zip({ "content.xml": lots }), web = await T.zip({ "index.html": lots, "metadata.opf": "<x/>" });
    out.size = [word.length, odt.length, web.length];
    out.docx = await why(() => T.F.read(word, { name: "a.docx" }));
    out.odt = await why(() => T.F.read(odt, { name: "a.odt" }));
    out.htmlz = await why(() => B.openBook(new File([web], "a.htmlz"), "htmlz"));
    const took = (f) => { const t = performance.now(); f(); return Math.round(performance.now() - t); };
    out.tags = took(() => N.noHandlers("<a ".repeat(333_000)));
    for (const s of ["**a ", "[a](", "[", "`a ", "~~a ", "_a "]) out["line " + s] = took(() => M.mdPaint(s.repeat(Math.round(1_000_000 / s.length))));
    out.rtf = took(() => T.F.readRtf("{\\rtf1{\\stylesheet" + "{\\s1 ".repeat(60_000) + "}"));
    // a long document, and the time a change in it takes
    const long = "<p>Some words of a paragraph that goes on for a while, as they do in a book.</p>".repeat(6000), u = await T.bytes(await T.F.write({ title: "", type: "rich", body: long }, "docx"));
    const t = performance.now(), r = await T.round(u, "a.docx", (x) => x.slice(0, 200_000) + x.slice(200_000).replace("words", "letters"));
    out.long = [Math.round(performance.now() - t), r.lost, r.again === r.body];
    return out;
  });
  check("documents and books that unpack to too much are refused", ["docx", "odt", "htmlz"].every((k) => /too large/.test(big[k][0]) && big[k][1] < 15000), big);
  check("text made to be slow is read within a second or so", Object.entries(big).filter(([k]) => k === "tags" || k === "rtf" || k.startsWith("line")).every(([, v]) => v < 2500), big);
  check("a long document is saved back whole", !big.long[1] && big.long[2], big.long);

  // ---- a book asks nothing of the web ----
  const books = await p.evaluate(async () => {
    const B = await import("/src/lib/bookOpen.js"), c = new OffscreenCanvas(3, 2); c.getContext("2d").fillRect(0, 0, 3, 2);
    const png = new Uint8Array(await (await c.convertToBlob()).arrayBuffer()), far = "http://far.example.org/", X = 'xmlns="http://www.w3.org/1999/xhtml"';
    const asks = (n) => `<img src="${far}${n}-img"/><img srcset="${far}${n}-set 1x" src="a.png"/><div style="background:url(${far}${n}-css)">x</div><video poster="${far}${n}-poster" src="${far}${n}-video"></video><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image width="9" height="9" xlink:href="${far}${n}-svg"/></svg>`;
    const item = (id, href, type) => `<item id="${id}" href="${href}" media-type="${type}"/>`;
    const epub = await T.zip({ mimetype: "application/epub+zip", "META-INF/container.xml": '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="b.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
      "b.opf": `<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>B</dc:title></metadata><manifest>${item("p", "p.xhtml", "application/xhtml+xml") + item("s", "s.svg", "image/svg+xml") + item("c", "c.css", "text/css") + item("a", "a.png", "image/png")}</manifest><spine><itemref idref="p"/><itemref idref="s"/></spine></package>`,
      "p.xhtml": `<?xml-stylesheet href="${far}pi.css"?><html ${X}><!-- <head> --><head><title>P</title><link rel="stylesheet" href="c.css"/><link rel="stylesheet" href="${far}link.css"/><link rel="preconnect" href="${far}"/></head><body><p>Words</p><img id="own" src="a.png"/>${asks("epub")}</body></html>`,
      "s.svg": `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 20"><image width="9" height="9" xlink:href="${far}page-svg"/><text>Drawn</text></svg>`, "c.css": `@import "${far}imp.css"; p { color: rgb(1, 2, 3); background: url(${far}sheet) }`, "a.png": png });
    const fb2 = new Blob([`<?xml version="1.0"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink"><description><title-info><book-title>F</book-title></title-info></description><body><section><p>Words</p><image l:href="${far}fb2"/></section></body></FictionBook>`]);
    const web = await T.zip({ "index.html": `<html><head><title>x</title></head><body><p>Words</p><img id="own" src="a.png">${asks("htmlz")}</body></html>`, "metadata.opf": "<x/>", "a.png": png });
    const out = {};
    for (const [kind, data, n] of [["epub", epub, 0], ["epub", epub, 1], ["fb2", fb2, 0], ["htmlz", web, 0]]) {
      const book = await B.openBook(new File([data], "b." + kind), kind), f = document.createElement("iframe");
      const url = await book.sections[n].load();
      await new Promise((ok) => { f.onload = ok; f.src = url; document.body.append(f); });
      await new Promise((ok) => setTimeout(ok, 400));
      const d = f.contentDocument, own = d.getElementById("own"), P = d.querySelector("p");
      out[kind + n] = { words: d.body?.textContent.trim().slice(0, 5), own: own ? own.naturalWidth : null, color: P && f.contentWindow.getComputedStyle(P).color, view: d.querySelector("meta[name=viewport]")?.content };
    }
    return out;
  });
  check("a book asks nothing of the web", !outside.length, outside);
  check("a book's own words, pictures and styles are shown", books.epub0.words === "Words" && books.epub0.own === 3 && books.epub0.color === "rgb(1, 2, 3)" && books.epub1.words === "Drawn" && books.epub1.view === "width=10,height=20" && books.fb20.words === "Words" && books.htmlz0.own === 3, books);
  check("no page errors", !errs.length, errs);
  await b.close(); await vite.close();
  for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : ": " + v.slice(7)}`);
  process.exit(Object.values(results).some((v) => v !== "ok") ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
