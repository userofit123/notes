// (R, decision 11) a Markdown note painted under its box: the marks dimmed, the text itself untouched, letter for letter
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mdPaint, mdPaintLines } from "../src/lib/mdPaint.js";

const text = (html) => html.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

test("the paint holds exactly the note's text, every letter in place", () => {
  for (const s of ["# Head **b** and `c`", "- [ ] task\n> quote\n```\nx < y && z\n```\n", "مرحبا **bold** text", "", "\n\n", "a_b*c [x](y) #t ~~s~~"]) assert.equal(text(mdPaint(s)), s + "\n");
});
test("marks are dimmed, headings and bold strong, code tinted", () => {
  const h = mdPaint("## Title\nsome **bold** and `code`\n```\nlet x\n```");
  assert.match(h, /<span class="md-m">## <\/span><span class="md-h">Title<\/span>/);
  assert.match(h, /<span class="md-b">bold<\/span>/);
  assert.match(h, /<span class="md-c">code<\/span>/);
  assert.match(h, /<span class="md-k">let x<\/span>/);
});
test("a misspelt word gets its red line, at its place in the note", () => {
  const h = mdPaint("one twoo three", [{ at: 4, len: 4 }]);
  assert.match(h, /<mark class="nb-miss" data-at="4">twoo<\/mark>/);
});
test("one line per line, and an unchanged line is painted the same", () => {
  const a = mdPaintLines("x\n**y**\nz"), b = mdPaintLines("x!\n**y**\nz");
  assert.equal(a.length, 3); assert.equal(a[1], b[1]);
});
test("(R, decision 14) the sign-in and sign-up screen shows no clock or date", () => {
  const s = readFileSync(new URL("../src/components/auth/SignIn.vue", import.meta.url), "utf8");
  assert.doesNotMatch(s, /gate-clock|toLocaleTimeString|toLocaleDateString/);
});
