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
  await p.route(base + "/__own.js*", (r) => r.fulfill({ contentType: "text/javascript", body: "parent.ran.push(new URL(document.currentScript.src).search.slice(1))" }));
  await p.route(base + "/__documents", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"script-src 'self' 'wasm-unsafe-eval'\"><title>documents</title>" }));
  await p.goto(base + "/__documents");
  await p.evaluate(async () => {
    const F = await import("/src/lib/docFiles.js"), JSZip = (await import("/node_modules/.vite/deps/jszip.js").catch(() => import("jszip"))).default;
    const bytes = async (x) => new Uint8Array(await x.arrayBuffer()), latin = (u) => Array.from(u, (c) => String.fromCharCode(c)).join("");
    window.T = { F, JSZip, bytes, latin,
      zip: async (files) => { const z = new JSZip(); for (const [k, v] of Object.entries(files)) z.file(k, v); return bytes(await z.generateAsync({ type: "blob", compression: "DEFLATE" })); },
      parts: async (u) => { const z = await JSZip.loadAsync(u), out = {}; for (const k of Object.keys(z.files)) if (!z.files[k].dir) out[k] = latin(await z.file(k).async("uint8array")); return out; },
      // opens a file as a linked one, changes the note, saves it back: { lost, same, out, body, again }
      round: async (u, name, edit, before = null) => {
        const got = await F.read(u, { name, keep: true }), hand = (body, at = null) => F.follow({ type: got.type, body }, got.kept, false, at), body = edit(got.body, hand);
        hand(body, before);
        const { blob, lost, goes } = await F.writeBack({ type: got.type, body, link: { name } }, F.formatOf(name), got.kept, { picture: async () => null });
        const out = await bytes(blob), again = (await F.read(out, { name })).body;
        return { lost, goes, same: out.length === u.length && out.every((x, i) => x === u[i]), out, before: got.body, body, again };
      } };
  });

  // ---- Save as, and opened again ----
  const LISTS = `<h1>Head <a href="https://example.org/h?a=1&amp;b=2">link</a></h1><p>It’s “quoted” — <strong>bold</strong> <em>slanted</em> <u>under</u> <s>gone</s> x<sup>2</sup> H<sub>2</sub>O</p><ul><li><p>one</p><ol><li><p>one a</p><ul><li><p>deep</p></li><li><p>deep <a href="https://example.org/l">linked</a></p></li></ul></li><li><p>one b</p></li></ol></li><li><p>two</p></li></ul><p>Between</p><ol start="5"><li><p>five</p></li><li><p>six</p></li></ol><p>And</p><ol><li><p>first</p></li><li><p>second</p></li></ol><ul data-type="taskList"><li data-checked="true" data-type="taskItem"><p>done</p></li><li data-checked="false" data-type="taskItem"><p>to do</p></li></ul><h2>\u05e9\u05dc\u05d5\u05dd \u05e2\u05d5\u05dc\u05dd</h2><p>Привет мир, 你好世界, 😀 end</p><table><tbody><tr><td><p>cell</p><p>second para</p></td><td><p><a href="mailto:a@example.org">mail</a></p></td></tr><tr><td><ul><li><p>in a cell</p></li></ul></td><td><p>last</p></td></tr></tbody></table><p>End</p>`;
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
    const more = await T.round(cases.latin, "a.txt", (x) => x + "я");
    out.more = T.latin(more.out); out.moreLost = more.lost;
    return out;
  });
  check("linked text: unchanged gives the same bytes", text.crlf.same && text.utf16.same && text.latin.same, text);
  check("linked text: an edit keeps the byte mark, alphabet and line endings", text.crlf.got === text.crlf.want.replace("old word", "new\r\nline") && text.latin.got === text.latin.want.replace("old word", "new\r\nline") && text.utf16.got === text.utf16.want.replace([..."old word"].map((c) => c + "\0").join(""), [..."new\r\nline"].map((c) => c + "\0").join("")), text);
  check("linked text: a letter its alphabet lacks makes it UTF-8, asked first", text.moreLost && text.more.startsWith("caf\xc3\xa9") && text.more.endsWith("\xd1\x8f"), text.more);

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
  check("linked RTF: another shape reads back as written, nothing lost", docs["rtf list"].edited && !docs["rtf list"].lost && docs["rtf list"].ok, docs["rtf list"]);

  // ---- paragraphs cut, joined, moved, typed in and undone, in every kind of document ----
  // Each word of these files has a look of its own that the note doesn't show. After any edit every word still there has
  // its look, nothing hidden is gone, and only the text's own part of the file is another.
  const mix = await p.evaluate(async () => {
    const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main", O = "urn:oasis:names:tc:opendocument:xmlns:", H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
    const r = (s, c) => `<w:r><w:rPr><w:color w:val="${c}"/><w:sz w:val="40"/></w:rPr><w:t xml:space="preserve">${s}</w:t></w:r>`, para = (x, pr = "") => `<w:p>${pr && `<w:pPr>${pr}</w:pPr>`}${x}</w:p>`;
    const fc = (k) => `<w:r><w:fldChar w:fldCharType="${k}"/></w:r>`, li = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>';
    const BODY = para(r("alpha beta ", "FF0000") + r("gamma delta", "00AA00"), '<w:spacing w:after="111"/>') + para(r("black single double triple", "000001")) + para("") + para(r("kept ", "000002") + `<w:ins w:id="5" w:author="x">${r("added words", "000003")}</w:ins><w:del w:id="6" w:author="x"><w:r><w:delText>struck out</w:delText></w:r></w:del>` + r(" tail", "000004"))
      + para('<w:commentRangeStart w:id="1"/>' + r("remarked thus", "000005") + '<w:commentRangeEnd w:id="1"/><w:r><w:commentReference w:id="1"/></w:r>' + r(" plus upon", "000006"), '<w:jc w:val="both"/>') + para(r("item first", "000007"), li) + para(r("item second", "000008") + r(" more", "000009"), li)
      + para(fc("begin") + '<w:r><w:instrText xml:space="preserve"> TOC \\o </w:instrText></w:r>' + fc("separate") + r("contents line", "00000A")) + para(r("contents next", "00000B")) + para(r("contents last", "00000C") + fc("end")) + para(`<w:hyperlink r:id="rId9" w:tooltip="tip">${r("linked words", "00000D")}</w:hyperlink>` + r(" beyond that", "00000E")) + para(r("closing line", "00000F"));
    const docxOf = (body) => T.zip({ "[Content_Types].xml": `${H}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/><Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/></Types>`,
      "word/footnotes.xml": `${H}<w:footnotes xmlns:w="${W}"><w:footnote w:id="2"><w:p><w:r><w:t>Foot</w:t></w:r></w:p></w:footnote></w:footnotes>`,
      "_rels/.rels": `${H}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
      "word/_rels/document.xml.rels": `${H}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.org/" TargetMode="External"/></Relationships>`,
      "word/comments.xml": `${H}<w:comments xmlns:w="${W}"><w:comment w:id="1" w:author="x"><w:p><w:r><w:t>Remark</w:t></w:r></w:p></w:comment></w:comments>`, "word/numbering.xml": `${H}<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
      "word/document.xml": `${H}<w:document xmlns:w="${W}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>` });
    const sp = (s, n) => `<text:span text:style-name="C${n}">${s}</text:span>`;
    const odt = await T.zip({ mimetype: "application/vnd.oasis.opendocument.text", "META-INF/manifest.xml": `<manifest:manifest xmlns:manifest="${O}manifest:1.0"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>`,
      "content.xml": `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="${O}office:1.0" xmlns:text="${O}text:1.0" xmlns:style="${O}style:1.0" xmlns:fo="${O}xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" office:version="1.3"><office:automatic-styles>${Array.from({ length: 12 }, (_, i) => `<style:style style:name="C${i}" style:family="text"><style:text-properties fo:color="#0000${(16 + i).toString(16)}" fo:font-size="20pt"/></style:style>`).join("")}<style:style style:name="P9" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-left="2cm"/></style:style></office:automatic-styles><office:body><office:text><text:p text:style-name="P9">${sp("alpha beta ", 0) + sp("gamma delta", 1)}</text:p><text:p>${sp("black single double triple", 2)}</text:p><text:p>${sp("remarked ", 3)}<office:annotation><text:p>Remark</text:p></office:annotation>${sp("here plus upon", 4)}</text:p><text:list><text:list-item><text:p>${sp("item first", 5)}</text:p></text:list-item><text:list-item><text:p>${sp("item second", 6) + sp(" more", 7)}</text:p></text:list-item></text:list><text:p><text:a xlink:type="simple" xlink:href="https://example.org/">${sp("linked words", 8)}</text:a>${sp(" beyond that", 9)}</text:p><text:p>${sp("closing line", 10)}</text:p></office:text></office:body></office:document-content>` });
    const c = (s, n) => `<SPAN CLASS='c${n}'>${s}</SPAN>`;
    const PAGE = `<!-- top --><HTML><HEAD><TITLE>x</TITLE><META CHARSET=utf-8></HEAD>\n<BODY BGCOLOR=white>\n<P CLASS=lead>${c("alpha beta ", 0) + c("gamma delta", 1)}</P>\n<P>${c("black single double triple", 2)}\n<P ID=k>${c("remarked ", 3)}<!-- hidden -->${c("here plus upon", 4)}</P>\n<UL><LI>${c("item first", 5)}<LI>${c("item second", 6) + c(" more", 7)}</UL>\n<P><A HREF="https://example.org/" TITLE=t>${c("linked words", 8)}</A>${c(" beyond that", 9)}</P>\n<SCRIPT>var a = "<p>";</SCRIPT><P>${c("closing line", 10)}</P>\n</BODY>\n</HTML>\n<!-- after -->\n`;
    // every word with its look
    const looks = { docx: (x) => { const d = new DOMParser().parseFromString(x, "application/xml"), out = []; if (d.querySelector("parsererror")) return null; for (const t of d.getElementsByTagNameNS(W, "t")) { const R = t.parentNode, v = R.getElementsByTagNameNS(W, "color")[0]?.getAttributeNS(W, "val"); out.push([t.textContent, `${v} ${R.getElementsByTagNameNS(W, "sz").length} ${R.parentNode.localName === "ins" ? "ins" : ""}${R.closest("hyperlink") ? "link" : ""}`]); } return out; } };
    looks.odt = (x) => { const d = new DOMParser().parseFromString(x, "application/xml"), out = []; if (d.querySelector("parsererror")) return null; const st = new Map([...d.getElementsByTagNameNS(O + "style:1.0", "style")].map((s) => [s.getAttribute("style:name"), s])); const walk = (n, look) => { for (const k of n.childNodes) if (k.nodeType === 3) out.push([k.nodeValue, look]); else if (k.localName !== "annotation") walk(k, k.localName === "span" ? [...st.get(k.getAttribute("text:style-name")).getElementsByTagName("*")].map((e) => e.getAttribute("fo:color") + e.getAttribute("fo:font-size")).join() + (k.closest("a") ? "link" : "") : look); }; walk(d.getElementsByTagNameNS(O + "office:1.0", "text")[0], ""); return out; };
    looks.html = (x) => { const d = new DOMParser().parseFromString(x, "text/html"), out = [], w = d.createTreeWalker(d.body, 4); while (w.nextNode()) { const e = w.currentNode.parentElement; if (e.localName !== "script") out.push([w.currentNode.nodeValue, `${e.closest("span")?.className ?? ""}${e.closest("a")?.title ?? ""}`]); } return out; };
    const words = (list) => { const out = new Map(); for (const [t, k] of list) for (const m of t.matchAll(/[a-z]{2,}/g)) out.set(m[0], [...(out.get(m[0]) ?? []), k]); return out; };
    const hidden = { docx: [/<w:delText[^>]*>struck out/, /w:commentReference/, /<w:ins /, /fldCharType="begin"/, /fldCharType="end"/, /instrText/, /w:sectPr/, /w:after="111"/, /w:tooltip="tip"/], odt: [/Remark/, /"P9"/, /xlink:href/], html: [/<!-- top -->/, /<HTML><HEAD><TITLE>x<\/TITLE><META CHARSET=utf-8><\/HEAD>\n<BODY BGCOLOR=white>/, /<!-- hidden -->/, /<SCRIPT>var a = "<p>";<\/SCRIPT>/, /<\/BODY>\n<\/HTML>\n<!-- after -->\n$/, /CLASS="?lead/i] };
    let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
    const edit = (body, steps, log, hand) => {
      const d = new DOMParser().parseFromString(body, "text/html"), was = [], ps = () => [...d.querySelectorAll("p")].filter((x) => x.textContent), blockOf = (x) => (x.parentNode.localName === "li" ? x.parentNode : x);
      const spot = (x, at) => { const w = d.createTreeWalker(x, 4); let n; while ((n = w.nextNode())) { if (at <= n.length) return [n, at]; at -= n.length; } return null; };
      for (let k = 0; k < steps; k++) {
        const all = ps(), i = rnd(all.length), x = all[i], len = x.textContent.length, op = ["split", "join", "move", "type", "word", "bold", "undo"][rnd(7)];
        if (op === "undo") { if (was.length) { d.body.innerHTML = was.pop(); log.push("undo"); } continue; }
        was.push(d.body.innerHTML); log.push(`${op} ${i}`);
        if (op === "split") { const at = 1 + rnd(len - 1), g = d.createRange(), B = blockOf(x), half = B.cloneNode(false), q = d.createElement("p"); if (len < 4) continue; g.setStart(...spot(x, at)); g.setEnd(x, x.childNodes.length); q.append(g.extractContents()); if (B === x) x.after(q); else { half.append(q); B.after(half); } log[log.length - 1] += ` ${at}`; }
        else if (op === "join") { const y = all[i + 1]; if (!y) continue; x.append(...y.childNodes); const B = blockOf(y), L = B.parentNode; B.remove(); if (L.localName === "ul" && !L.children.length) L.remove(); }
        else if (op === "move") { const B = blockOf(x); if (B !== x) { const o = B.parentNode.children[0]; if (o !== B) o.before(B); } else { const tops = [...d.body.children], to = tops[rnd(tops.length)]; if (to !== B) to.before(B); } }
        else if (op === "type") { const [n, o] = spot(x, rnd(len + 1)); n.insertData(o, [" XX ", "Q", "\u05d0", "&<"][rnd(4)]); }
        else if (op === "word") { const m = [...x.textContent.matchAll(/[a-z]+/g)]; if (m.length < 2) continue; const w = m[rnd(m.length)], g = d.createRange(); g.setStart(...spot(x, w.index)); g.setEnd(...spot(x, w.index + w[0].length)); g.deleteContents(); }
        else { const w = d.createTreeWalker(x, 4).nextNode(), b = d.createElement("strong"); if (!w || w.length < 3) continue; const t = w.splitText(1 + rnd(w.length - 1)); t.replaceWith(b); b.append(t); }
        hand(d.body.innerHTML);
      }
      return d.body.innerHTML.replace(/<(a|strong)[^>]*><\/\1>/g, "");
    };
    const out = { bad: [], asked: {}, done: {} };
    const files = { docx: await docxOf(BODY), odt, html: new TextEncoder().encode(PAGE) };
    for (const [f, u] of Object.entries(files)) {
      const text = (x) => (f === "html" ? { page: new TextDecoder().decode(x) } : T.parts(x)), part = { docx: "word/document.xml", odt: "content.xml", html: "page" }[f], first = await text(u), base = words(looks[f](first[part]));
      out.done[f] = 0; out.asked[f] = 0;
      for (let k = 0; k < 130; k++) {
        const log = [], got = await T.round(u, "a." + f, (x, hand) => edit(x, 1 + (k % 4), log, hand)), now = await text(got.out), list = looks[f](now[part]);
        out.done[f]++;
        if (got.lost) { out.asked[f]++; out["why " + f] = [...(out["why " + f] ?? []), log.join("; ")].slice(0, 12); continue; }
        const say = (w) => out.bad.push([f, k, log.join("; "), w].join(" | "));
        if (!list) { say("not readable"); continue; }
        for (const [w, ks] of words(list)) if (base.has(w)) for (const x of ks) if (!base.get(w).includes(x)) say(`${w}: ${base.get(w)} > ${x}`);
        const others = Object.keys({ ...first, ...now }).filter((x) => first[x] !== now[x] && x !== part); if (others.length) say("other parts: " + others);
        const gone = /word|join/.test(log.join()) ? [] : hidden[f].filter((h) => !h.test(now[part])); if (gone.length) say("gone: " + gone.join(" "));
        if (f === "docx" && (now[part].match(/"begin"/g) ?? []).length !== (now[part].match(/"end"/g) ?? []).length) say("half a field");
      }
    }
    // ---- the single cases ----
    const one = async (k, body, f, name = "a.docx", before = null) => {  const x = typeof body === "string" ? await docxOf(body) : body, g = await T.round(x, name, f, before).catch((e) => ({ lost: String(e), body: "", before: "", again: "", out: x, goes: [] })); out[k] = { edited: g.body !== g.before, lost: g.lost, goes: g.goes ?? [], doc: name.endsWith("docx") ? (await T.parts(g.out))["word/document.xml"] : T.latin(g.out), body: g.body, again: g.again }; };
    await one("toc", BODY, (x) => x.replace("<p>contents line</p>", ""), "a.docx", BODY.slice(0, BODY.indexOf("contents line")).replace(/<w:del .*?<\/w:del>|<w:instrText.*?<\/w:instrText>|<[^>]+>/g, ""));
    await one("tocAll", BODY, (x) => x.replace("<p>contents line</p><p>contents next</p><p>contents last</p>", ""));
    await one("sdt", para(r("before", "1")) + `<w:sdt><w:sdtPr><w:text/></w:sdtPr><w:sdtContent>${para(r("filled", "2"))}</w:sdtContent></w:sdt>` + para(`<w:sdt><w:sdtPr><w:text/></w:sdtPr><w:sdtContent>${r("inline", "3")}</w:sdtContent></w:sdt>` + r(" rest", "4")), (x) => x.replace("<p>filled</p>", "").replace("inline", ""));
    await one("address", BODY, (x) => x.replace('href="https://example.org/"', 'href="https://example.org/\u000bnew"'));
    await one("control", BODY, (x) => x.replace("closing", "clos\u000b\ud800ing"));
    await one("rtl", para(r("side", "1"), "<w:bidi/>"), (x) => x.replace("<p>", '<p style="text-align: right">'));
    await one("many", BODY, (x) => x.replace("alpha", "ALPHA").replace("delta", "DELTA"));
    await one("asks", para(r("a b", "1") + "<w:r><w:footnoteReference w:id=\"2\"/></w:r>") + para(`<w:ins w:id="1" w:author="x">${r("c", "2")}</w:ins>`), (x) => `<blockquote>${x}</blockquote>`);
    const oz = await T.parts(odt); delete oz["META-INF/manifest.xml"];
    await one("bare", await T.zip(oz), (x) => x.replace("closing", "ending"), "a.odt");
    const bytes = (s) => Uint8Array.from(s, (ch) => ch.charCodeAt(0)), R = String.raw;
    await one("uc0", bytes(R`{\rtf1\ansi\uc0 caf\u233 {\b x} end\par}`), (x) => x.replace("caf\u00e9", "caf\u00e9\u044f!"), "a.rtf");
    await one("uc2", bytes(R`{\rtf1\ansi\uc2 caf\u233\'c3\'a9 end\par}`), (x) => x.replace("caf\u00e9 end", "caf\u00e9\u044fto end"), "a.rtf");
    // (looks that come from two paragraphs put together, each way; a file with a picture; lines put in and taken out in RTF)
    const GREEN = '<w:rFonts w:ascii="Georgia"/><w:color w:val="008000"/>', two = (a, b) => (x) => x.replace(/<p>Our offer holds[^]*?everyone coming\.[^]*?<\/p>/, (m) => { const t = m.replace(/<\/p>\s*<p[^>]*>/, "\u2029"), i = t.indexOf(a) + a.length, j = t.indexOf(b); return t.slice(0, i) + (t.slice(i, j).match(/<[^>]+>/g) ?? []).join("") + t.slice(j); });
    const OFFER = "Our offer holds until Friday at noon.", TOTAL = "Total price is 400 euros for everyone coming.";
    const offer = { docx: await docxOf(para(`<w:r><w:t>${OFFER}</w:t></w:r>`) + para(`<w:r><w:rPr>${GREEN}</w:rPr><w:t>${TOTAL}</w:t></w:r>`)), html: new TextEncoder().encode(`<p>${OFFER}</p>\n<p><span class="green">${TOTAL}</span></p>`), rtf: bytes(R`{\rtf1\ansi{\fonttbl{\f0 Arial;}{\f1 Georgia;}}{\colortbl;\red0\green128\blue0;}\pard\f0 ${OFFER}\par\pard\cf1\f1 ${TOTAL}\par\pard\cf0\f0 Last.\par}`) };
    for (const [f, u] of Object.entries(offer)) { await one(`short ${f}`, u, two("Our offer", "coming."), `a.${f}`); await one(`long ${f}`, u, two("Our offer", "everyone coming."), `a.${f}`); }
    for (const [k, f] of Object.entries({ enter: (x) => x.replace(" until ", "</p><p>"), line: (x) => x.replace("until ", "until<br>"), next: (x) => x.replace("noon.</p>", "noon.</p><p>Fresh words</p>"), join: (x) => x.replace(/<\/p><p>Total/, " Total"), gone: (x) => x.replace(/<p>Total.*?<\/p>/, "") })) await one(`rtf ${k}`, offer.rtf, f, "a.rtf", k === "gone" ? OFFER : null);
    await one("sign", para(r("before ", "1") + '<w:r><w:sym w:font="Wingdings" w:char="F0FC"/></w:r>' + r(" after", "2")), (x) => x.replace(" after", " x after"));
    const TABLE = "<table><tbody><tr><td><p>a</p></td><td><p>b</p></td></tr><tr><td><p>c</p></td><td><p>d</p></td></tr></tbody></table>", wider = (x) => x.replace(/<p>([ac])<\/p><\/td>/g, "$&<td><p>new $1</p></td>");
    for (const f of ["docx", "odt", "html"]) await one(`column ${f}`, await T.bytes(await T.F.write({ title: "", type: "rich", body: `<p>x</p>${TABLE}<p>y</p>` }, f)), wider, `a.${f}`);
    await one("inner", new TextEncoder().encode("<ul><li>one<ul><li>deep</ul><li>two</ul><table><tr><td>cell words</table>"), (x) => x.replace("<p>one</p>", "<p>one</p></li><li><p>fresh</p>").replace("<p>cell words</p>", "<p>cell</p><p>between</p><p>words</p>"), "a.html");
    { const pic = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0)), id = "note-image:11111111-1111-4111-8111-111111111111", picture = async () => new Blob([pic], { type: "image/png" });
      for (const f of ["docx", "odt"]) { const u = await T.bytes(await T.F.write({ title: "", type: "rich", body: `<p>Old words</p><p><img src="${id}"> beside</p>` }, f, { picture })), got = await T.F.read(u, { name: `a.${f}`, keep: true, picture: async () => id }), back = await T.F.writeBack({ type: "rich", body: got.body.replace("words</p>", "</p><p>words</p>"), link: { name: `a.${f}` } }, f, got.kept, { picture }); out[`picture ${f}`] = back.lost; } }
    await one("rtfTwo", bytes(R`{\rtf1\ansi one {\cf1 red} three\par}`), (x) => x.replace("one", "ONE").replace("three", "THREE"), "a.rtf");
    return out;
  });
  const looksLike = { docx: (d) => /<w:r><w:t>Our offer<\/w:t><\/w:r><w:r><w:rPr><w:rFonts w:ascii="Georgia"\/><w:color w:val="008000"\/><\/w:rPr><w:t>(everyone )?coming\.<\/w:t>/.test(d), html: (d) => /<p>Our offer<span class="green">(everyone )?coming\.<\/span><\/p>/.test(d), rtf: (d) => /\\f0 Our offer.*\\cf1\\f1 (everyone )?coming\./.test(d) };
  for (const f of ["docx", "html", "rtf"]) check(`linked ${f}: words of two paragraphs put together each keep their look`, ["short", "long"].every((k) => mix[`${k} ${f}`].edited && !mix[`${k} ${f}`].lost && looksLike[f](mix[`${k} ${f}`].doc)), [mix[`short ${f}`], mix[`long ${f}`]]);
  check("linked RTF: a line cut, put in, joined or taken out isn't asked about", ["enter", "line", "next", "join", "gone"].every((k) => mix[`rtf ${k}`].edited && !mix[`rtf ${k}`].lost && mix[`rtf ${k}`].again === mix[`rtf ${k}`].body), ["enter", "line", "next", "join", "gone"].map((k) => mix[`rtf ${k}`]));
  check("linked Word: words beside a letter of a sign font", mix.sign.edited && !mix.sign.lost && /<w:sym /.test(mix.sign.doc), mix.sign);
  check("a table's new column goes into the file", ["docx", "odt", "html"].every((f) => mix[`column ${f}`].edited && !mix[`column ${f}`].lost && plain(mix[`column ${f}`].again) === plain(mix[`column ${f}`].body)), [mix["column docx"], mix["column odt"], mix["column html"]]);
  check("linked page: a new item before a list in a list, and lines in a cell, stand where they were written", mix.inner.edited && !mix.inner.lost && /one<\/p><\/li><li><p>fresh<\/p><ul><li><p>deep/.test(mix.inner.again) && /<p>cell<\/p><p>between<\/p><p>words<\/p>/.test(mix.inner.again), mix.inner);
  check("a document with a picture isn't asked about for a new line", mix["picture docx"] === false && mix["picture odt"] === false, [mix["picture docx"], mix["picture odt"]]);
  check("a word keeps its own look through every edit, and nothing hidden is lost", !mix.bad.length, [mix.bad.length, ...mix.bad.slice(0, 8)]);
  check("edits are placed in the file, seldom asked about", ["docx", "odt", "html"].every((f) => mix.asked[f] < mix.done[f] / 5), [mix.asked, mix.done, mix["why docx"], mix["why odt"], mix["why html"]]);
  const n = (s, re) => (s.match(re) ?? []).length;
  check("the first line of a contents list deleted: the list is still whole", !mix.toc.lost && n(mix.toc.doc, /"begin"/g) === 1 && n(mix.toc.doc, /"end"/g) === 1 && /TOC/.test(mix.toc.doc) && !/contents line/.test(mix.toc.doc), mix.toc);
  check("a contents list deleted whole leaves nothing of it", !mix.tocAll.lost && !/fldChar|TOC/.test(mix.tocAll.doc), mix.tocAll);
  check("a content control goes with the words it held", mix.sdt.edited && !mix.sdt.lost && !/w:sdt/.test(mix.sdt.doc) && /rest/.test(mix.sdt.doc), mix.sdt);
  check("a link with a new address leaves nothing of the old one", !mix.address.lost && n(mix.address.doc, /<w:hyperlink/g) === 1 && /00000D/.test(mix.address.doc), mix.address);
  check("letters no document can hold are left out", !mix.control.lost && mix.control.again.includes("closing line") && mix.control.doc.includes("closing"), mix.control);
  check("to the right in a right-to-left paragraph is Word's start", /<w:jc w:val="start"\/>/.test(mix.rtl.doc), mix.rtl);
  check("two words edited leave what stands between them alone", !mix.many.lost && /ALPHA beta /.test(mix.many.doc) && /gamma DELTA/.test(mix.many.doc), mix.many);
  check("what would go is named from the file itself", mix.asks.lost && ["tracked changes", "footnotes", "fonts and colors"].every((x) => mix.asks.goes.includes(x)) && !mix.asks.goes.includes("comments"), mix.asks);
  check("an OpenDocument file with no list of parts is saved", mix.bare.edited && !mix.bare.lost && mix.bare.again.includes("ending line"), mix.bare);
  check("RTF: letters typed where the file counts stand-ins its own way", ["uc0", "uc2"].every((k) => mix[k].edited && !mix[k].lost && mix[k].again === mix[k].body), [mix.uc0, mix.uc2]);
  check("RTF: two words edited leave the one between them alone", mix.rtfTwo.doc === String.raw`{\rtf1\ansi ONE {\cf1 red} THREE\par}`, mix.rtfTwo);

  // ---- letters that could be another one, and what can't be written ----
  const told = await p.evaluate(async () => {
    const R = String.raw, bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0)), out = {};
    const rtf = bytes(R`{\rtf1\ansi{\colortbl;\red200\green0\blue0;}Plain black words then {\cf1 red words follow} end.\par}`), colour = (doc, word) => { const at = doc.indexOf(word); return at >= 0 && at < doc.indexOf("\\cf1") ? "plain" : at < 0 ? "gone" : "red"; };
    const bold = await T.round(rtf, "a.rtf", (x) => x.replace("then red", "<strong>then red</strong>"));
    out.bold = [!!bold.lost, colour(T.latin(rtf), "then"), colour(T.latin(bold.out), "then")];
    // one "then" of two taken out, in one sitting; the words wait for their file, and go on from there in the next
    const two = bytes(R`{\rtf1\ansi{\colortbl;\red200\green0\blue0;}one then {\cf1 then} end.\par}`), link = { name: "a.rtf" };
    const first = await T.F.read(two, { name: "a.rtf", keep: true }), n = { type: "rich", body: first.body, link };
    for (const body of ["<p>one  then end.</p>", "<p>one then end.</p>"]) { n.body = body; T.F.follow(n, first.kept); }
    const trail = JSON.parse(JSON.stringify(T.F.trailFor(n, first.kept))), next = await T.F.read(two, { name: "a.rtf", keep: true });
    T.F.takeUp(n, next.kept, trail);
    const kept = await T.F.writeBack(n, "rtf", next.kept, { picture: async () => null }); out.kept = [!!kept.lost, /\\cf1 ?then/.test(T.latin(await T.bytes(kept.blob)))];
    const strict = await T.zip({ "[Content_Types].xml": '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      "_rels/.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      "word/document.xml": '<w:document xmlns:w="http://purl.oclc.org/ooxml/wordprocessingml/main" w:conformance="strict"><w:body><w:p><w:r><w:t>Strict words</w:t></w:r></w:p></w:body></w:document>' });
    const got = await T.F.read(strict, { name: "a.docx", keep: true }); out.strict = [got.body, !!got.readonly, got.why];
    return out;
  });
  check("linked RTF: a word made bold beside a red one stays as it was", told.bold.join() === "false,plain,plain", told.bold);
  check("words kept for the next time still know which letter of the file each is", told.kept.join() === "false,true", told.kept);
  check("a Strict Word document opens read only, and says why", told.strict[0].includes("Strict words") && told.strict[1] && /Strict/.test(told.strict[2] ?? ""), told.strict);

  // ---- saving a linked file: what it says, and when it asks ----
  const saving = await p.evaluate(async () => {
    const store = {}, out = {}, wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
    window.notesApp = { desktop: true, files: { roots: async () => [], read: async (path) => ({ bytes: store[path], mtime: 1 }), write: async (path, bytes) => { if (path === "fails") throw new Error("no"); store[path] = bytes; return { ok: true, mtime: 1 }; } } };
    localStorage.setItem("notes:linked-ok", "[]");
    const L = await import("/src/core/linked.js"), A = await import("/src/core/ask.js"), N = await import("/src/stores/notebook.js"); await N.ensureNotebook();
    const open = async (path, name, bytes) => { store[path] = bytes; const id = await L.linkFile("device", { path, name, root: "" }); await L.openLinked(id, { again: true }); localStorage.setItem("notes:linked-ok", JSON.stringify([id])); return id; };
    const change = async (id, f) => { const n = N.noteById(id); n.body = f(n.body); const done = L.saveLinked(id); for (let k = 0; k < 40 && !A.asking.open && L.linked.state[id] !== "saved" && L.linked.state[id] !== "failed"; k++) await wait(50); return { done, asked: A.asking.open, text: A.asking.text }; };
    const latin = Uint8Array.from("caf\xe9", (c) => c.charCodeAt(0)), a = await open("a", "a.txt", latin), one = await change(a, (x) => x + "\u044f");
    out.first = one.asked; out.text = one.text; out.before = T.latin(store.a) === "caf\xe9"; if (one.asked) A.answer(true); await one.done;
    L.linked.state[a] = "saving"; const two = await change(a, (x) => x + "\u044f"); out.again = two.asked; if (two.asked) A.answer(true); await two.done; out.state = L.linked.state[a];
    store.a = latin; await L.openLinked(a, { again: true }); L.linked.state[a] = "saving"; const three = await change(a, (x) => x + "\u044f"); out.reopened = three.asked; if (three.asked) { A.answer(false); await three.done; } out.no = L.linked.state[a];
    const b = await open("fails", "b.txt", latin); L.linked.state[b] = "saving"; const four = await change(b, (x) => x + "!").catch(() => null); await four?.done.catch(() => {}); out.failed = [L.linked.state[b], L.linked.why[b]];
    const own = window.fetch; window.fetch = (u, ...x) => (/files\//.test(String(u?.url ?? u)) ? Promise.reject(new TypeError("Failed to fetch")) : own(u, ...x));
    out.away = await L.readFile({ where: "server", root: "r", path: "x.docx", name: "x.docx" }).then(() => "read", (e) => e.message); window.fetch = own;
    return out;
  });
  check("a linked file asks before it's written another way, once while it's open, and again when it's opened again", saving.first && saving.before && /UTF-8/.test(saving.text) && !saving.again && saving.state === "saved" && saving.reopened && saving.no === "failed", saving);
  check("a file that can't be saved says so, with why", saving.failed[0] === "failed" && !!saving.failed[1], saving.failed);

  check("a server that can't be reached is said in plain words", saving.away === "The server can't be reached right now.", saving.away);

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
    for (const [k, t] of Object.entries({ bold: "**a ".repeat(10_000), less: "<".repeat(100_000), quotes: "> ".repeat(10_000), lists: "+ ".repeat(10_000), tags: "<a>".repeat(20_000), both: "***a ".repeat(8000) })) out["line md " + k] = took(() => N.markdownToHtml(t));
    const long2 = "# Head\n\nSome **bold** and _slanted_ words, a < b, [a link](https://example.org) and `code **a`.\n\n- one\n  - two\n\n> quoted\n\n".repeat(300); out.plain = N.tame(long2) === long2;
    const page = "<!--x-->\n".repeat(40) + "<p>one</p>", pu = new TextEncoder().encode(page); let pr; out["line comments"] = 0; { const t0 = performance.now(); pr = await T.round(pu, "a.html", (x) => x.replace("one", "two")); out["line comments"] = Math.round(performance.now() - t0); } out.comments = !pr.lost && new TextDecoder().decode(pr.out) === page.replace("one", "two");
    // a long document, and the time a change in it takes
    const long = "<p>Some words of a paragraph that goes on for a while, as they do in a book.</p>".repeat(6000), u = await T.bytes(await T.F.write({ title: "", type: "rich", body: long }, "docx"));
    const t = performance.now(), r = await T.round(u, "a.docx", (x) => x.slice(0, 200_000) + x.slice(200_000).replace("words", "letters"));
    out.long = [Math.round(performance.now() - t), r.lost, r.again === r.body];
    return out;
  });
  check("documents and books that unpack to too much are refused", ["docx", "odt", "htmlz"].every((k) => /too large/.test(big[k][0]) && big[k][1] < 15000), big);
  check("text made to be slow is read within a second or so", Object.entries(big).filter(([k]) => k === "tags" || k === "rtf" || k.startsWith("line")).every(([, v]) => v < 2500), big);
  check("comments before a page, and long notes with nothing odd in them, stay as they are", big.plain && big.comments, big);
  check("a long document is saved back whole", !big.long[1] && big.long[2], big.long);

  // ---- a book asks nothing of the web ----
  const bookPages = async () => {
    const B = await import("/src/lib/bookOpen.js"), c = new OffscreenCanvas(3, 2); c.getContext("2d").fillRect(0, 0, 3, 2);
    const png = new Uint8Array(await (await c.convertToBlob()).arrayBuffer()), far = "http://far.example.org/", X = 'xmlns="http://www.w3.org/1999/xhtml"';
    const asks = (n) => `<img src="${far}${n}-img"/><img srcset="${far}${n}-set 1x" src="a.png"/><div style="background:url(${far}${n}-css)">x</div><video poster="${far}${n}-poster" src="${far}${n}-video"></video><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image width="9" height="9" xlink:href="${far}${n}-svg"/></svg><script src="${location.origin}/__own.js?${n}"></script><script>parent.ran.push("${n}")</script>`;
    window.ran = [];
    const item = (id, href, type) => `<item id="${id}" href="${href}" media-type="${type}"/>`;
    const epub = await T.zip({ mimetype: "application/epub+zip", "META-INF/container.xml": '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="b.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
      "b.opf": `<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>B</dc:title></metadata><manifest>${item("p", "p.xhtml", "application/xhtml+xml") + item("s", "s.svg", "image/svg+xml") + item("c", "c.css", "text/css") + item("a", "a.png", "image/png")}</manifest><spine><itemref idref="p"/><itemref idref="s"/></spine></package>`,
      "p.xhtml": `<?xml-stylesheet href="${far}pi.css"?><html ${X}><!-- <head> --><head><title>P</title><link rel="stylesheet" href="c.css"/><link rel="stylesheet" href="${far}link.css"/><link rel="preconnect" href="${far}"/></head><body><p>Words</p><img id="own" src="a.png"/>${asks("epub")}</body></html>`,
      "s.svg": `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 20"><image width="9" height="9" xlink:href="${far}page-svg"/><text>Drawn</text></svg>`, "c.css": `@import "${far}imp.css"; p { color: rgb(1, 2, 3); background: url(${far}sheet) }`, "a.png": png });
    const fb2 = new Blob([`<?xml version="1.0"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink"><description><title-info><book-title>F</book-title></title-info></description><body><section><p>Words</p><image l:href="${far}fb2"/></section></body></FictionBook>`]);
    const web = await T.zip({ "index.html": `<html><head><title>x</title></head><body><p>Words</p><img id="own" src="a.png">${asks("htmlz")}</body></html>`, "metadata.opf": "<x/>", "a.png": png });
    const out = {};
    // pages that go by another name, or whose names aren't the web's own, and a Kindle book
    const one = (type, page) => T.zip({ mimetype: "application/epub+zip", "META-INF/container.xml": '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="b.opf" media-type="application/oebps-package+xml"/></rootfiles></container>', "b.opf": `<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>B</dc:title></metadata><manifest>${item("p", "p.xhtml", type)}</manifest><spine><itemref idref="p"/></spine></package>`, "p.xhtml": page });
    const own = (n, head = "<head><title>P</title></head>") => `<html ${X} xmlns:h="http://www.w3.org/1999/xhtml">${head}<body><p>Words</p>${asks(n)}</body></html>`;
    const named = { xml: await one("application/xml", own("xml")), text: await one("text/xml", own("text")), odd: await one("x/unknown", own("odd")), caps: await one("Application/XHTML+XML; charset=utf-8", own("caps")), otherHead: await one("application/xhtml+xml", own("head", '<head xmlns="urn:x"><title>P</title></head>')), refresh: await one("application/xhtml+xml", own("refresh", `<head><title>P</title><h:meta http-equiv="refresh" content="0;url=${far}refresh"/></head>`)),
      otherRoot: await one("application/xhtml+xml", `<r xmlns="urn:x" xmlns:h="http://www.w3.org/1999/xhtml"><h:p>Words</h:p><h:img src="${far}root"/></r>`) };
    const mobi = (() => { const text = new TextEncoder().encode(`<html><head></head><body><p>Words</p><img src="${far}kindle"/><img src="${far}kindle2" recindex="9"/></body></html>`), head = new Uint8Array(300), v = new DataView(head.buffer), str = (b, at, t) => { for (let i = 0; i < t.length; i++) b[at + i] = t.charCodeAt(i); };
      v.setUint16(0, 1); v.setUint32(4, text.length); v.setUint16(8, 1); v.setUint16(10, 4096); str(head, 16, "MOBI"); v.setUint32(20, 232); v.setUint32(24, 2); v.setUint32(28, 65001); v.setUint32(36, 6); v.setUint32(84, 280); v.setUint32(88, 1); v.setUint32(108, 2); str(head, 280, "K"); v.setUint32(244, 0xffffffff); for (const at of [40, 44, 48, 52, 56, 60, 64, 68, 72, 76, 80]) v.setUint32(at, 0xffffffff);
      const db = new Uint8Array(78 + 16 + 2), d = new DataView(db.buffer); str(db, 0, "K"); str(db, 60, "BOOKMOBI"); d.setUint16(76, 2); d.setUint32(78, db.length); d.setUint32(86, db.length + head.length); return new Blob([db, head, text]); })();
    for (const [kind, data, n, name = kind + n] of [["epub", epub, 0], ["epub", epub, 1], ["fb2", fb2, 0], ["htmlz", web, 0], ["mobi", mobi, 0], ...Object.entries(named).map(([k, x]) => ["epub", x, 0, k])]) {
      const book = await B.openBook(new File([data], "b." + kind), kind), f = document.createElement("iframe");
      const url = await book.sections[n].load();
      await new Promise((ok) => { f.onload = ok; f.src = url; document.body.append(f); });
      await new Promise((ok) => setTimeout(ok, 400));
      const d = f.contentDocument, own = d.getElementById("own"), P = d.querySelector("p");
      out[name] = { words: d.body?.textContent.trim().slice(0, 5), own: own ? own.naturalWidth : null, color: P && f.contentWindow.getComputedStyle(P).color, view: d.querySelector("meta[name=viewport]")?.content };
    }
    // (and the same page with no rule does ask: this check would see it)
    await new Promise((ok) => { const f = document.createElement("iframe"); f.onload = ok; f.src = URL.createObjectURL(new Blob([own("control")], { type: "application/xhtml+xml" })); document.body.append(f); });
    await new Promise((ok) => setTimeout(ok, 800));
    out.ran = window.ran;
    return out;
  };
  const askedBy = (list) => { const control = list.filter((u) => u.includes("/control-")); return { control: control.length, other: list.filter((u) => !control.includes(u)) }; };
  const shown = (x) => x.epub0.words === "Words" && x.epub0.own === 3 && x.epub0.color === "rgb(1, 2, 3)" && x.epub1.words === "Drawn" && x.epub1.view === "width=10,height=20" && ["fb20", "mobi0", "xml", "text", "odd", "caps", "otherHead", "refresh"].every((k) => x[k].words === "Words") && x.otherRoot.words === "This " && x.htmlz0.own === 3;
  const books = await p.evaluate(bookPages), asked = askedBy(outside);
  check("a book asks nothing of the web", asked.control > 2 && !asked.other.length, asked);
  check("a book's own words, pictures and styles are shown", shown(books), books);
  // (the page without the rule does run the one that comes from the address Notes itself is at)
  const still = (x) => x.ran.length > 0 && x.ran.every((n) => n === "control");
  check("nothing in a book runs, wherever it comes from", still(books), books.ran);
  // (Firefox reads pages its own way: the same there, where it's installed)
  const fox = await require("playwright").firefox.launch().catch(() => null);
  if (!fox) console.log("--   Firefox isn't installed: books weren't checked in it");
  else {
    const q = await (await fox.newContext()).newPage(), far = [];
    await q.route("**/*", (r) => { const u = r.request().url(); if (u.startsWith(base) || /^(blob|data):/.test(u)) return r.fallback(); far.push(u); return r.fulfill({ status: 200, contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg'/>" }); });
    await q.route(base + "/__own.js*", (r) => r.fulfill({ contentType: "text/javascript", body: "parent.ran.push(new URL(document.currentScript.src).search.slice(1))" }));
    await q.route(base + "/__documents", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><title>documents</title>" }));
    await q.goto(base + "/__documents");
    await q.evaluate(async () => { const JSZip = (await import("/node_modules/.vite/deps/jszip.js").catch(() => import("jszip"))).default; window.T = { zip: async (files) => { const z = new JSZip(); for (const [k, v] of Object.entries(files)) z.file(k, v); return new Uint8Array(await (await z.generateAsync({ type: "blob" })).arrayBuffer()); } }; });
    const got = await q.evaluate(bookPages), asks = askedBy(far);
    check("Firefox: a book asks nothing of the web, runs nothing, and is shown", asks.control > 2 && !asks.other.length && shown(got) && still(got), [asks, got]);
    await fox.close();
  }
  check("no page errors", !errs.length, errs);
  await b.close(); await vite.close();
  for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : ": " + v.slice(7)}`);
  process.exit(Object.values(results).some((v) => v !== "ok") ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
