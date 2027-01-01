import test from "node:test";
import assert from "node:assert/strict";
import { Schema } from "@tiptap/pm/model";
import { findNotes, hitText, markWords } from "../src/lib/notebook.js";
import { finder } from "../src/lib/fold.js";
import { matchesIn } from "../src/lib/findReplace.js";
import { linkChoices } from "../src/lib/noteLinkFind.js";

const note = (body, id = "a") => ({ id, body, title: "" });
const found = (body, q) => findNotes([note(body)], q).length === 1;

test("search finds accented words typed without the accent, however the accent was written", () => {
  assert.ok(found("Café crème", "cafe creme"));
  assert.ok(found("Cafe\u0301", "café"), "written as two signs, typed as one");
  assert.ok(found("Café", "cafe\u0301"), "typed as two signs");
  assert.ok(found("İndex", "index"), "a capital written with a dot");
  assert.ok(found("Άλφα", "αλφα"));
  assert.ok(found("Ёлка", "елка"));
  assert.ok(found("שָׁלוֹם", "שלום"), "Hebrew without its vowel points");
  assert.ok(found("مُحَمَّد", "محمد"), "Arabic without its marks");
  assert.equal(linkChoices([note("")], "cafe", "z", () => "Café").length, 1);
});

test("signs that make another letter are not dropped", () => {
  assert.ok(!found("がっこう", "かっこう"));
  assert.ok(!found("か\u3099", "か"), "the same, written as two signs");
  assert.ok(!found("край", "краи"));
  assert.ok(!finder("край".normalize("NFD"))("краи").length);
  assert.ok(!finder("한글")("하").length);
  assert.ok(found("किताब", "कित"));
  assert.deepEqual(finder("का")("क"), [[0, 1]], "a vowel sign is never taken with the letter (Replace would delete it)");
});

test("matches are marked where they are in the words as written", () => {
  const text = "a Cafe\u0301 and a café";
  assert.deepEqual(finder(text)("cafe").map(([a, z]) => text.slice(a, z)), ["Cafe\u0301", "café"]);
  assert.deepEqual(finder(text, { caseSensitive: true })("cafe").map(([a, z]) => text.slice(a, z)), ["café"]);
  assert.deepEqual(markWords("Crème brûlée", "brulee creme"), [{ t: "Crème", m: true }, { t: " ", m: false }, { t: "brûlée", m: true }]);
  assert.deepEqual(markWords("plain", ""), [{ t: "plain", m: false }]);
  assert.equal(hitText(note("one two Éléphant three"), "elephant"), "…Éléphant three");
});

test("find in a note marks accented words; with Replace shown only the very same writing", () => {
  const schema = new Schema({ nodes: { doc: { content: "block+" }, paragraph: { content: "text*", group: "block" }, text: {} } });
  const doc = schema.node("doc", null, [schema.node("paragraph", null, schema.text("resume résumé re\u0301sume\u0301"))]);
  const words = (o) => matchesIn(doc, "resume", o).map((m) => doc.textBetween(m.from, m.to));
  assert.deepEqual(words(), ["resume", "résumé", "re\u0301sume\u0301"]);
  assert.deepEqual(words({ exact: true }), ["resume"]);
});

test("searching 5,000 accented notes stays quick", () => {
  const notes = Array.from({ length: 5000 }, (_, i) => note(`Crème brûlée ${i}\n` + "déjà vu, naïve façade. ".repeat(20), "n" + i));
  assert.equal(findNotes(notes, "facade").length, 5000);
  const t = performance.now();
  for (const q of ["c", "cr", "cre", "crem", "creme"]) findNotes(notes, q);
  assert.ok((performance.now() - t) / 5 < 100, "a key typed");
});
