// Files in and out, in a real browser (functionality audit S-3, S-13, S-17, S-18; security audit L-6): Save as keeps a note's pictures
// in every kind of file, an edited linked text file is written back as it is, an RTF file's headings, lists and tables
// come in, and reading an HTML file never makes the page try to run its code. Fails (exit 1) on any failed check.
//   node e2e/files.cjs            (starts its own Vite server for this folder; NOTES_ROOT=<folder> for another copy)
const { chromium } = require("playwright");
const path = require("path");
const ROOT = process.env.NOTES_ROOT ?? path.resolve(__dirname, "..");
const results = {};
const check = (name, ok, got) => { results[name] = ok ? "ok" : "FAILED " + JSON.stringify(got ?? null).slice(0, 400); };

(async () => {
  const { createServer } = await import("vite");
  const vite = await createServer({ root: ROOT, configFile: path.join(ROOT, "vite.config.js"), logLevel: "error", server: { port: 5199, strictPort: false } });
  await vite.listen();
  const base = `http://localhost:${vite.config.server.port}`;
  const b = await chromium.launch();
  const p = await (await b.newContext()).newPage();
  const errs = [], blocked = [];
  p.on("pageerror", (e) => errs.push(e.message));
  p.on("console", (m) => /inline event handler|violates/i.test(m.text()) && blocked.push(m.text().slice(0, 200)));
  // (an empty page of this site, so its own modules can be loaded in it, under the app's own security policy)
  await p.route(base + "/__files", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"script-src 'self'\"><title>files</title>" }));
  await p.goto(base + "/__files");
  await p.evaluate(() => { window.__violations = []; document.addEventListener("securitypolicyviolation", (e) => window.__violations.push(e.violatedDirective)); });
  const got = await p.evaluate(async () => {
    const F = await import("/src/lib/docFiles.js");
    const JSZip = (await import("/node_modules/.vite/deps/jszip.js").catch(() => import("jszip"))).default;
    const out = {};
    // a 3×2 red picture, as a PNG and as a WebP
    const c = new OffscreenCanvas(3, 2); const g = c.getContext("2d"); g.fillStyle = "red"; g.fillRect(0, 0, 3, 2);
    const png = await c.convertToBlob({ type: "image/png" }), webp = await c.convertToBlob({ type: "image/webp" });
    const A = "11111111-2222-4333-8444-555555555555", B = "66666666-7777-4888-9999-aaaaaaaaaaaa";
    const picture = async (id) => (id === A ? png : id === B ? webp : null);
    const note = { title: "With pictures", type: "rich", body: `<p>Before</p><p><img src="note-image:${A}"></p><p>Between</p><p><img src="note-image:${B}"></p>` };
    const md = await (await F.write({ ...note, type: "plain", body: `Before\n\n![a](note-image:${A})\n\n![b](note-image:${B})` }, "md", { picture })).text();
    out.md = { data: (md.match(/data:image\/[a-z]+;base64,/g) ?? []).length, left: md.includes("note-image:") };
    const html = await (await F.write(note, "html", { picture })).text();
    out.html = { data: (html.match(/src="data:image\/[a-z]+;base64,/g) ?? []).length, left: html.includes("note-image:") };
    const dz = await JSZip.loadAsync(await F.write(note, "docx", { picture }));
    const doc = await dz.file("word/document.xml").async("string"), rels = await dz.file("word/_rels/document.xml.rels").async("string"), ct = await dz.file("[Content_Types].xml").async("string");
    out.docx = { media: Object.keys(dz.files).filter((f) => f.startsWith("word/media/") && !f.endsWith("/")), embeds: (doc.match(/r:embed="/g) ?? []).length, rels: (rels.match(/relationships\/image/g) ?? []).length, png: ct.includes('Extension="png"') };
    const oz = await JSZip.loadAsync(await F.write(note, "odt", { picture }));
    const content = await oz.file("content.xml").async("string"), man = await oz.file("META-INF/manifest.xml").async("string");
    out.odt = { pics: Object.keys(oz.files).filter((f) => f.startsWith("Pictures/") && !f.endsWith("/")), frames: (content.match(/<draw:image /g) ?? []).length, listed: (man.match(/Pictures\//g) ?? []).length };
    const rtf = await (await F.write(note, "rtf", { picture })).text();
    out.rtf = { picts: (rtf.match(/\\pngblip/g) ?? []).length };
    // the files open as documents again (valid XML)
    out.xmlOk = [doc, content].every((x) => !new DOMParser().parseFromString(x, "application/xml").querySelector("parsererror"));
    // L-6: a body that didn't come from the editor (written through the server's API) is cleaned when saved as a page
    const dirty = await (await F.write({ title: "Page", type: "rich", body: `<p>Words</p><script>alert(1)</script><img src="https://example.org/x.png" onerror="alert(2)"><a href="javascript:alert(3)">l</a>` }, "html", { picture: null })).text();
    out.l6 = { words: dirty.includes("Words"), code: /<script|onerror|javascript:/i.test(dirty) };
    // S-3: a linked text file written back exactly as it is
    const yaml = "# settings\nlist:\n  - one\n  - two\nx &amp; y **literal**\nZZ";
    out.linkedTxt = await (await F.write({ title: "config", type: "plain", body: yaml, link: { name: "config.yaml" } }, "txt")).text() === yaml;
    // S-17: an RTF file as LibreOffice writes it: a heading style, a bullet list (its bullet in \listtext), a table
    const r = String.raw`{\rtf1\ansi\deff0{\fonttbl{\f0 Liberation Serif;}{\f1 OpenSymbol;}}{\stylesheet{\s0 Normal;}{\s1\sbasedon0\snext2\b\fs36 Heading 1;}}{\*\listtable{\list\listtemplateid1{\listlevel\levelnfc23{\leveltext\'01\u8226 ?;}}\listid1}}{\*\listoverridetable{\listoverride\listid1\listoverridecount0\ls1}}
\pard\plain\s1\b\fs36 Docx heading\par
\pard\plain\ilvl0\ls1{\listtext\pard\plain\f1 \u61623\'3f\tab}item a\par
\pard\plain\ilvl0\ls1{\listtext\pard\plain\f1 \u61623\'3f\tab}item b\par
\pard\plain\ilvl1\ls1{\listtext\pard\plain\f1 \u61623\'3f\tab}item b1\par
\trowd\cellx2000\cellx4000\pard\plain\intbl t1\cell\pard\plain\intbl t2\cell\row
\trowd\cellx2000\cellx4000\pard\plain\intbl t3\cell\pard\plain\intbl t4\cell\row
\pard\plain After the table, caf\'e9 \u8364?\par}`;
    out.rtfIn = F.readRtf(r);
    // S-18: an HTML file with code in it
    const file = new File([`<html><head><title>Page</title></head><body><p>Words</p><img src="x" onerror="window.__ran=1"><a href="#" onclick="window.__ran=1">l</a><svg onload="window.__ran=1"></svg></body></html>`], "page.html", { type: "text/html" });
    const h = await F.read(file);
    await new Promise((ok) => setTimeout(ok, 300));
    out.html18 = { body: h.body, ran: !!window.__ran, violations: window.__violations.slice() };
    return out;
  });
  check("S-13 Markdown: both pictures in the file", got.md.data === 2 && !got.md.left, got.md);
  check("S-13 HTML: both pictures in the page", got.html.data === 2 && !got.html.left, got.html);
  check("S-13 Word: both pictures in the document (the WebP one as a PNG)", got.docx.media.length === 2 && got.docx.media.every((f) => f.endsWith(".png")) && got.docx.embeds === 2 && got.docx.rels === 2 && got.docx.png, got.docx);
  check("S-13 OpenDocument: both pictures in the document", got.odt.pics.length === 2 && got.odt.frames === 2 && got.odt.listed === 2, got.odt);
  check("S-13 RTF: both pictures in the document", got.rtf.picts === 2, got.rtf);
  check("S-13 the documents are still valid", got.xmlOk, got.xmlOk);
  check("L-6 Save as HTML keeps the words and none of a stored body's code", got.l6.words && !got.l6.code, got.l6);
  check("S-3 a linked .yaml file is written back exactly as it is", got.linkedTxt, got.linkedTxt);
  const rt = got.rtfIn;
  check("S-17 RTF heading comes in as a heading, in its place", /^<h1[^>]*>Docx heading<\/h1><ul>/.test(rt), rt);
  check("S-17 the list, the table and the words after it stay in order", rt.indexOf("item b1") < rt.indexOf("t1") && rt.indexOf("t4") < rt.indexOf("After the table"), rt);
  check("S-17 RTF bullets come in as a list (nested too), without a stray ?", /<ul><li><p>item a<\/p><\/li><li><p>item b<\/p><ul><li><p>item b1<\/p><\/li><\/ul><\/li><\/ul>/.test(rt) && !rt.includes("?"), rt);
  check("S-17 RTF table comes in as a table, a cell each", /<table[^>]*>.*<td[^>]*>.*t1.*<\/td><td[^>]*>.*t2.*<\/td>.*<td[^>]*>.*t3.*<\/td><td[^>]*>.*t4/.test(rt) && !/t1t4|t1t2/.test(rt), rt);
  check("S-17 RTF words after the table and accented letters", rt.includes("After the table, café €"), rt);
  check("S-18 reading an HTML file: its words, none of its code", got.html18.body.includes("Words") && !/onerror|onclick|onload/.test(got.html18.body) && !got.html18.ran, got.html18);
  check("S-18 reading an HTML file: the page never tries to run its code", !got.html18.violations.length && !blocked.length, { violations: got.html18.violations, console: blocked });
  check("no page errors", !errs.length, errs);
  await b.close(); await vite.close();
  const failed = Object.entries(results).filter(([, v]) => v !== "ok");
  for (const [k, v] of Object.entries(results)) console.log(`${v === "ok" ? "ok  " : "FAIL"} ${k}${v === "ok" ? "" : ": " + v.slice(7)}`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
