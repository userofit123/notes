import test from "node:test";
import assert from "node:assert/strict";
import { decoded, encoded, spliced, sameBytes, shared } from "../src/lib/docKeep.js";
import { nestLists, xml } from "../src/lib/docWrite.js";
import { noHandlers, throughRich, tame } from "../src/lib/noteFormat.js";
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
// (each text in the alphabet it's written in, none of them saying which)
test("a text that doesn't say its alphabet is read in the one it's in, and stays in it", () => {
  const all = { "windows-1255": "\u05e9\u05dc\u05d5\u05dd \u05e2\u05d5\u05dc\u05dd, \u05d6\u05d4 \u05de\u05e1\u05de\u05da", "windows-1251": "\u041f\u0440\u0438\u0432\u0435\u0442, \u044d\u0442\u043e \u043f\u0440\u043e\u0441\u0442\u043e\u0439 \u0442\u0435\u043a\u0441\u0442", "koi8-r": "\u041f\u0440\u0438\u0432\u0435\u0442, \u044d\u0442\u043e \u043f\u0440\u043e\u0441\u0442\u043e\u0439 \u0442\u0435\u043a\u0441\u0442", "windows-1253": "\u03ba\u03b1\u03bb\u03b7\u03bc\u03ad\u03c1\u03b1, \u03b1\u03c5\u03c4\u03cc \u03b5\u03af\u03bd\u03b1\u03b9 \u03ba\u03b5\u03af\u03bc\u03b5\u03bd\u03bf", "windows-1252": "caf\u00e9, d\u00e9j\u00e0 vu \u2014 \u201cna\u00efve\u201d" };
  for (const [enc, text] of Object.entries(all)) {
    const b = encoded(text, { enc, bom: new Uint8Array() }), got = decoded(b);
    assert.equal(got.enc, enc); assert.equal(got.text, text); assert.ok(sameBytes(encoded(got.text, got), b));
  }
  assert.equal(String.fromCharCode(...encoded("a\u05d0\u044f", { enc: "windows-1255", bom: new Uint8Array() }, { html: true })), "a\xe0&#1103;");
});
test("UTF-16 without its byte mark is read as it is, and bytes that are no text are known for it", () => {
  for (const enc of ["utf-16le", "utf-16be"]) { const b = encoded("One two\r\n\u05e9\u05dc\u05d5\u05dd \u044f", { enc, bom: new Uint8Array() }), got = decoded(b); assert.equal(got.enc, enc); assert.ok(!got.odd); assert.ok(sameBytes(encoded(got.text, got), b)); }
  assert.ok(decoded(new Uint8Array([65, 0, 66, 1, 2, 0, 67])).odd);
  assert.ok(!decoded(new Uint8Array([65, 66])).odd);
});
test("what two lists share is found in order, in long ones with little in common too", () => {
  const same = (a, b) => shared([...a], [...b]).map(([i, j]) => (assert.equal(a[i], b[j]), a[i])).join("");
  assert.equal(same("abcabba", "cbabac").length, 4);
  assert.equal(same("", "abc"), ""); assert.equal(same("abc", "abc"), "abc"); assert.equal(same("axbyc", "abc"), "abc");
  const a = Array.from({ length: 5000 }, (_, i) => `a${i}`), b = a.map((x, i) => (i % 2 ? x : x + "!"));
  assert.ok(shared(a, b).length > 2000);
});
test("Markdown that nests or opens without end is read at once, and any other stays as it is", () => {
  for (const s of ["**a ", "_a ", "~a ", "<", "> ", "+ ", "1. "]) { const t = performance.now(); throughRich(s.repeat(Math.round(20_000 / s.length))); assert.ok(performance.now() - t < 1500, s); }
  for (const s of ["- \n  ", "1. \n", "_a_", "![", "![](", "- \n\n", "a\n\n", "---\n", "<b > ", "\\~~a~~", "!", "*_a", "__a__", "`a", "a*", "|-|\n", "|a\n|-\n", "--  \n", "a.__", "[[`😀"]) { const t = process.cpuUsage(); throughRich(s.repeat(Math.round(100_000 / s.length))); assert.ok(process.cpuUsage(t).user < 3e6, s); } // (the work done, not the clock: a busy computer is no fault)
  const long = "Some **bold** words, a < b, [x](https://example.org).\n\n> > quoted\n\n```\n" + "**a < ".repeat(900) + "\n```\n\n".repeat(3);
  assert.equal(tame(long), long);
  const names = "_one_ and some_long_name ![a](https://example.org/a.png) ".repeat(150); // (hundreds of names with _ in them read the same)
  assert.equal(throughRich(names).match(/some/g).length, 150); assert.equal(throughRich(names).trim(), Array(150).fill("*one* and some\\_long\\_name ![a](https://example.org/a.png)").join(" ")); assert.equal(tame("- ".repeat(3000).trim()), "- ".repeat(3000).trim());
});
