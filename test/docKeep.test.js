import test from "node:test";
import assert from "node:assert/strict";
import { decoded, encoded, spliced, sameBytes } from "../src/lib/docKeep.js";
import { nestLists, xml } from "../src/lib/docWrite.js";
import { noHandlers } from "../src/lib/noteFormat.js";
import { mdPaint, mdMarks } from "../src/lib/mdPaint.js";

// A linked file is the person's own: what wasn't edited is written back as it was (the rest in e2e/documents.cjs)
test("a linked text keeps its own line endings where it wasn't edited", () => {
  assert.equal(spliced("a\r\nb\r\nc\r\n", "a\nb\nc\n"), "a\r\nb\r\nc\r\n");
  assert.equal(spliced("a\r\nb\r\nc\r\n", "a\nB\nnew\nc\n"), "a\r\nB\r\nnew\r\nc\r\n");
  assert.equal(spliced("a\r\nb\nc\rd", "a\nb!\nc\nd"), "a\r\nb!\nc\rd");
  assert.equal(spliced("a\r\n", ""), "");
  assert.equal(spliced("", "x\ny"), "x\ny");
});
test("a linked text goes back in its own alphabet, byte for byte", () => {
  const every = Uint8Array.from({ length: 256 }, (_, i) => i);
  for (const b of [every, new Uint8Array([0xff, 0xfe, 65, 0, 0x16, 4]), new Uint8Array([0xfe, 0xff, 0, 65]), new Uint8Array([0xef, 0xbb, 0xbf, 0xc3, 0xa9]), new Uint8Array([0xc3, 0xa9])]) { const t = decoded(b); assert.ok(sameBytes(encoded(t.text, t), b), t.enc); }
  const page = decoded(Uint8Array.from('<meta charset="windows-1251">\xcf\xf0', (c) => c.charCodeAt(0)), { html: true });
  assert.ok(page.text.endsWith("Пр"));
  assert.equal(encoded("я", decoded(new Uint8Array([0xe9]))), null);
});
test("lists in lists are written one inside the other, each closed", () => {
  const html = (items) => nestLists(items, { open: (b) => `<${b.list}>`, close: (b) => `</${b.list}>`, start: () => "<li>", end: () => "</li>", body: (b) => b.t });
  const it = (t, depth, list = "ul", of = depth) => ({ t, depth, list, of });
  assert.equal(html([it("a", 0), it("b", 1, "ol"), it("c", 2), it("d", 1, "ol"), it("e", 0)]), "<ul><li>a<ol><li>b<ul><li>c</li></ul></li><li>d</li></ol></li><li>e</li></ul>");
  assert.equal(html([it("a", 0, "ol", 1), it("b", 0, "ol", 2)]), "<ol><li>a</li></ol><ol><li>b</li></ol>");
  assert.equal(html([it("a", 1)]), "<ul><li><ul><li>a</li></ul></li></ul>");
});
test("a letter XML can't hold never reaches a document", () => assert.equal(xml("a\u0000\u000bb<"), "ab&lt;"));
test("text with many unclosed tags or marks is read at once", () => {
  const took = (f) => { const t = performance.now(); f(); return performance.now() - t; };
  assert.ok(took(() => noHandlers("<a ".repeat(333_000))) < 2000);
  for (const s of ["**a ", "[a](", "[", "~~a ", "`a ", "_a "]) assert.ok(took(() => mdPaint(s.repeat(Math.round(1_000_000 / s.length)))) < 5000, s);
  assert.equal(noHandlers(`<img src=x onerror="a()" onload=b><p on>one on=1</p>`), `<img src=x data-was-onerror="a()" data-was-onload=b><p on>one on=1</p>`);
});
test("marks in a very long line are still dimmed, past the first stretch too", () => {
  const line = "word ".repeat(3000) + "**strong** end", at = line.indexOf("**");
  assert.ok(mdMarks(line).some(([a, z, k]) => k === "b" && a === at + 2 && z === at + 8));
  assert.equal(mdPaint(line).replace(/<[^>]+>/g, ""), line + "\n");
});
