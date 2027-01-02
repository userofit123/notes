import test from "node:test";
import assert from "node:assert/strict";
import { Schema } from "@tiptap/pm/model";
import { findNotes, hitText, markWords } from "../src/lib/notebook.js";
import { finder } from "../src/lib/fold.js";
import { matchesIn } from "../src/lib/findReplace.js";
import { linkChoices, nameRank } from "../src/lib/noteLinkFind.js";
import { bookPlaces } from "../src/lib/bookSearch.js";

const note = (body, id = "a") => ({ id, body, title: "" });
const found = (body, q) => findNotes([note(body)], q).length === 1;

test("search finds accented words typed without the accent, however the accent was written", () => {
  assert.ok(found("Café crème", "cafe creme"));
  assert.ok(found("Cafe\u0301", "café"), "written as two signs, typed as one");
  assert.ok(found("Café", "cafe\u0301"), "typed as two signs");
  assert.ok(found("İndex", "index"), "a capital written with a dot");
  assert.ok(found("Άλφα", "αλφα"));
  assert.ok(found("Ёлка", "елка"));
  assert.ok(found("\u05e9\u05b8\u05c1\u05dc\u05d5\u05b9\u05dd", "\u05e9\u05dc\u05d5\u05dd"), "Hebrew without its vowel points");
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

test("with Replace shown accents count, however they were written", () => {
  const text = "a cafe\u0301, a café and a cafe";
  const words = (q, o) => finder(text, { exact: true, ...o })(q).map(([a, z]) => text.slice(a, z));
  assert.deepEqual(words("cafe"), ["cafe"]);
  assert.deepEqual(words("café"), ["cafe\u0301", "café"], "typed as one sign, found written as two");
  assert.deepEqual(words("cafe\u0301"), ["cafe\u0301", "café"]);
  assert.deepEqual(words("CAFE", { caseSensitive: true }), []);
  // a capital that takes two letters to write small: what follows it is still where it was
  assert.deepEqual(finder("İzmir and Ankara", { exact: true })("ankara"), [[10, 16]]);
  assert.deepEqual(finder("ΟΔΟΣ", { exact: true })("οδος"), [[0, 4]]);
  assert.deepEqual(finder("οδος", {})("ΟΔΟΣ"), [[0, 4]]);
});

test("a name with the accents as typed comes before one without them", () => {
  const notes = [{ id: "plain", title: "Cafe", at: 1 }, { id: "accent", title: "Café", at: 2 }, { id: "inside", title: "My cafe", at: 3 }];
  const ids = (q) => linkChoices(notes, q, "z", (n) => n.title).map((n) => n.id);
  assert.deepEqual(ids("Cafe"), ["plain", "accent", "inside"]);
  assert.deepEqual(ids("Café"), ["accent", "plain", "inside"]);
  assert.ok(nameRank("Cafe", "cafe") < nameRank("Café", "cafe"));
  assert.ok(nameRank("Café", "cafe\u0301") < nameRank("Cafe", "café"));
  assert.ok(nameRank("Café", "cafe") < nameRank("Cafe au lait", "cafe"), "the whole name still comes first");
});

test("search inside a book finds words without their accents, at their own places", () => {
  const strs = ["Za żółtym café, İzmir:\n   cre\u0301me", " bru\u0302lée and sm\u00adorgas", "bord"];
  const at = (q) => bookPlaces(strs, q).map((p) => { const [a, i, z, j] = p.at; return a === z ? strs[a].slice(i, j) : strs[a].slice(i) + strs.slice(a + 1, z).join("") + strs[z].slice(0, j); });
  assert.deepEqual(at("cafe"), ["café"]);
  assert.deepEqual(at("creme brulee"), ["cre\u0301me bru\u0302lée"]);
  assert.deepEqual(at("smorgasbord"), ["sm\u00adorgasbord"]);
  assert.equal(bookPlaces(strs, "creme")[0].match, "cre\u0301me");
});

test("a picture sign is found whole, never as a part of another one", () => {
  const family = "\u{1f468}\u200d\u{1f469}\u200d\u{1f467}", dark = "\u{1f44d}\u{1f3fd}", flags = "\u{1f1fa}\u{1f1f8}\u{1f1ea}\u{1f1f8}";
  for (const exact of [true, false]) {
    const at = (text, q) => finder(text, { exact })(q);
    for (const [text, part] of [[family, "\u{1f468}"], [family, "\u{1f469}"], [family, "\u{1f467}"], [dark, "\u{1f44d}"], [dark, "\u{1f3fd}"], [flags, "\u{1f1f8}\u{1f1ea}"], ["1\ufe0f\u20e3", "1"]]) assert.deepEqual(at(`a ${text} b`, part), [], `${part} in ${text}`);
    for (const whole of [family, dark, "1\ufe0f\u20e3", "\u2764\ufe0f"]) assert.deepEqual(at(`a ${whole} b`, whole), [[2, 2 + whole.length]], whole);
    assert.deepEqual(at(flags, "\u{1f1ea}\u{1f1f8}"), [[4, 8]]);
    assert.deepEqual(at(`${dark}\u{1f44d}\u{1f44d}1`, "\u{1f44d}"), [[4, 6], [6, 8]]);
  }
  assert.deepEqual(finder("I \u2764\ufe0f tea")("\u2764"), [[2, 4]], "in colour or not, it is the same sign");
});
