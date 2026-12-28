// Small books of every kind Notes opens (and a few it can't), made here so the checks need no downloads:
// node e2e/book-samples.cjs DIR. Neutral English words only.
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const dir = process.argv[2] || "/tmp/book-samples";
fs.mkdirSync(dir, { recursive: true });

// a zip, each file stored as it is (the mimetype first, as EPUB asks)
function zip(files) {
  const parts = [], central = []; let at = 0;
  for (const [name, data0] of files) {
    const data = Buffer.isBuffer(data0) ? data0 : Buffer.from(data0), nm = Buffer.from(name), crc = zlib.crc32(data);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nm.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, nm, data); central.push(c, nm); at += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(central), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, cd, e]);
}
// a PNG of one colour with a darker band (a comic's page)
function png(w, h, shade) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x++) { const v = y > h * 0.4 && y < h * 0.6 ? shade - 80 : shade; raw.fill(v, y * (w * 3 + 1) + 1 + x * 3, y * (w * 3 + 1) + 4 + x * 3); } }
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(zlib.crc32(td) >>> 0); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const chapters = [1, 2, 3].map((i) => ({ id: `c${i}`, title: `Chapter ${i}`, text: Array.from({ length: 30 }, (_, k) => `Paragraph ${k + 1} of chapter ${i}. The river ran past the old mill, and the morning light lay on the water.`) }));
const xhtml = (c) => `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${c.title}</title></head><body><h1>${c.title}</h1>${c.text.map((t) => `<p>${t}</p>`).join("")}</body></html>`;
function epub(extra = []) {
  return zip([
    ["mimetype", "application/epub+zip"],
    ["META-INF/container.xml", `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`],
    ...extra,
    ["OEBPS/content.opf", `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">sample-book-1</dc:identifier><dc:title>The Mill on the River</dc:title><dc:creator>A. Sample</dc:creator><dc:language>en</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="cover" href="cover.png" media-type="image/png" properties="cover-image"/>${chapters.map((c) => `<item id="${c.id}" href="${c.id}.xhtml" media-type="application/xhtml+xml"/>`).join("")}</manifest><spine>${chapters.map((c) => `<itemref idref="${c.id}"/>`).join("")}</spine></package>`],
    ["OEBPS/nav.xhtml", `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol>${chapters.map((c) => `<li><a href="${c.id}.xhtml">${c.title}</a></li>`).join("")}</ol></nav></body></html>`],
    ["OEBPS/cover.png", png(60, 90, 200)],
    ...chapters.map((c) => [`OEBPS/${c.id}.xhtml`, xhtml(c)]),
  ]);
}
// a PDF of three pages of words
function pdf() {
  const objs = [], pages = 3;
  objs.push("<< /Type /Catalog /Pages 2 0 R >>");
  objs.push(`<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${pages} >>`);
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  for (let i = 0; i < pages; i++) {
    const text = `BT /F1 18 Tf 72 720 Td (Page ${i + 1} of the sample document) Tj 0 -30 Td (The river ran past the old mill.) Tj ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
    objs.push(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  }
  let out = "%PDF-1.4\n"; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info << /Title (The Sample Document) >> >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
const fb2 = `<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><description><title-info><genre>prose</genre><author><first-name>A.</first-name><last-name>Sample</last-name></author><book-title>The Mill on the River</book-title><lang>en</lang></title-info></description><body>${chapters.map((c) => `<section><title><p>${c.title}</p></title>${c.text.map((t) => `<p>${t}</p>`).join("")}</section>`).join("")}</body></FictionBook>`;
// an Xteink book: 3 pages, 1 bit a pixel (XTG), with a title
function xtc() {
  const W = 120, H = 160, pages = 3, row = W / 8;
  const page = (i) => { const hdr = Buffer.alloc(22); hdr.write("XTG\0", 0, "latin1"); hdr.writeUInt16LE(W, 4); hdr.writeUInt16LE(H, 6); const px = Buffer.alloc(row * H, 0xff); for (let y = 20 + i * 30; y < 40 + i * 30; y++) px.fill(0x00, y * row, y * row + row); return Buffer.concat([hdr, px]); };
  const pg = Array.from({ length: pages }, (_, i) => page(i));
  const metaAt = 56, indexAt = metaAt + 256, dataAt = indexAt + pages * 16;
  const h = Buffer.alloc(56); h.write("XTC\0", 0, "latin1"); h.writeUInt16LE(1, 4); h.writeUInt16LE(pages, 6); h[8] = 0; h[9] = 1;
  h.writeBigUInt64LE(BigInt(metaAt), 0x10); h.writeBigUInt64LE(BigInt(indexAt), 0x18); h.writeBigUInt64LE(BigInt(dataAt), 0x20);
  const meta = Buffer.alloc(256); meta.write("The Mill on the River", 0, "utf8"); meta.write("A. Sample", 0x80, "utf8"); meta.writeUInt16LE(0, 0xf4);
  const ix = Buffer.alloc(pages * 16); let at = dataAt;
  pg.forEach((p, i) => { ix.writeBigUInt64LE(BigInt(at), i * 16); ix.writeUInt32LE(p.length, i * 16 + 8); ix.writeUInt16LE(W, i * 16 + 12); ix.writeUInt16LE(H, i * 16 + 14); at += p.length; });
  return Buffer.concat([h, meta, ix, ...pg]);
}
const write = (name, data) => fs.writeFileSync(path.join(dir, name), data);
write("The Mill on the River.epub", epub());
write("Locked book.epub", epub([["META-INF/encryption.xml", `<?xml version="1.0"?><encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/><enc:CipherData><enc:CipherReference URI="OEBPS/c1.xhtml"/></enc:CipherData></enc:EncryptedData></encryption>`]]));
write("The Sample Document.pdf", pdf());
write("Picture Story.cbz", zip([1, 2, 3, 4].map((i) => [`page${i}.png`, png(300, 450, 120 + i * 25)])));
write("The Mill on the River.fb2", fb2);
write("Zipped Mill.fb2.zip", zip([["mill.fb2", fb2]]));
write("Plain Text Book.txtz", zip([["index.txt", chapters.map((c) => `${c.title}\n\n${c.text.join("\n\n")}`).join("\n\n")], ["metadata.opf", `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Plain Text Book</dc:title></metadata></package>`]]));
write("Web Book.htmlz", zip([["index.html", `<html><head><title>Web Book</title></head><body>${chapters.map((c) => `<h1>${c.title}</h1>${c.text.map((t) => `<p>${t}</p>`).join("")}`).join("")}</body></html>`]]));
write("Page Pictures.xtc", xtc());
write("Old Scan.djvu", Buffer.concat([Buffer.from("AT&TFORM", "latin1"), Buffer.alloc(64)]));
write("Store Book.kfx", Buffer.concat([Buffer.from("CONT", "latin1"), Buffer.alloc(64)]));
console.log(fs.readdirSync(dir).join("\n"));
