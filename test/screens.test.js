// Small rules of the screens that need no browser (the rest: e2e/screens.cjs).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (f) => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");

test("every colour set's main button and coloured words are easy to read, light and dark", () => {
  const ATM = Function(`return ${/export const ATM =\s*(\{[^]*?\});/.exec(read("core/theme.js"))[1]}`)();
  const rgb = (h) => (h.length === 4 ? [...h.slice(1)].map((c) => c + c) : h.slice(1).match(/../g)).map((c) => parseInt(c, 16) / 255);
  const light = (h) => rgb(h).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  assert.equal(Object.keys(ATM).length, 18);
  for (const [name, set] of Object.entries(ATM)) for (const [mode, [acc, box, onBox, page, , on]] of Object.entries(set)) {
    for (const [what, a, b] of [["the words on the main button", on, acc], ["coloured words on the page", acc, page], ["words on the tinted button", onBox, box]]) assert.ok(ratio(a, b) >= 4.5, `${name} ${mode}, ${what}: ${ratio(a, b).toFixed(2)}`);
  }
});

test("no two actions show the same keys", () => {
  const ed = read("components/notes/NoteEditor.vue"), app = read("components/notes/usePalette.js");
  const format = [...ed.matchAll(/(?:btn\("\w+", "[^"]+", |\["\w+", "[^"]+", "\w+", )"((?:Ctrl|Shift)\+[^"]+)"/g)].map((m) => m[1]), actions = [...app.matchAll(/ id: "\w+", .*?keys: `\$\{MOD\}\+([^`]+)`/g)].map((m) => `Ctrl+${m[1].replace("\\\\", "\\")}`);
  assert.ok(format.length > 10 && actions.length > 8, `${format.length} ${actions.length}`);
  const all = [...format, ...actions];
  assert.deepEqual(all.filter((k, i) => all.indexOf(k) !== i), []);
});

test("keys that choose a word in an input method never reach the app; every other key does", async () => {
  let hear; globalThis.addEventListener = (type, f, capture) => { assert.deepEqual([type, capture], ["keydown", true]); hear = f; };
  await import("../src/core/inputMethod.js");
  const reaches = (key, keyCode, box = true, isComposing = keyCode === 229) => { let on = true; hear({ key, keyCode, isComposing, target: { matches: () => box }, stopImmediatePropagation: () => (on = false) }); return on; };
  for (const k of ["Enter", "Escape", "Tab", "ArrowDown"]) { assert.equal(reaches(k, 229), false, k); assert.equal(reaches(k, 13), true, k); }
  assert.equal(reaches("Enter", 13, true, true), true, "a phone's own Enter with a word underlined means done");
  assert.equal(reaches("a", 229), true);
  assert.equal(reaches("Enter", 229, false), true, "a note's editor looks after it itself");
});

test("a list's mark from Word: what counts and what is a bullet", async () => {
  const { counts } = await import("../src/lib/wordLists.js");
  for (const m of ["1.", "12)", "a.", "iv)", "(b)", "2.1.", "3", "一、"]) assert.ok(counts(m), m);
  for (const m of ["·", "o", "§", "–", "ü", "•", ""]) assert.ok(!counts(m), m);
});
