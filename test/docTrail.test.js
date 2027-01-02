import test from "node:test";
import assert from "node:assert/strict";
import { trailOf, step, packed, unpacked } from "../src/lib/docKeep.js";

// Where each letter of a linked document comes from is followed through every edit (lib/docKeep.js). Here each letter's
// true origin is carried along by the edits themselves: the trail has to name it, among the ones it says it may be.
// (the whole way, with real files: e2e/documents-random.cjs)
const random = (seed) => { let a = seed; return (n) => { a = (Math.imul(a, 1664525) + 1013904223) >>> 0; return Math.floor((a / 4294967296) * n); }; };
const WORDS = "then red words follow the red then end".split(" ");
const blocks = (ls) => { const out = [{ kind: "p", runs: [] }]; for (const l of ls) { if (l.ch === "\n") { out.push({ kind: "p", runs: [] }); continue; } const runs = out.at(-1).runs, r = runs.at(-1); if (r && !!r.b === l.b) r.text += l.ch; else runs.push({ text: l.ch, ...(l.b ? { b: true } : {}) }); } return out; };
const typed = (s) => [...s].map((ch) => ({ ch, o: null, b: false }));
const edits = {
  letter: (ls, r) => ls.splice(r(ls.length + 1), 0, ...typed("then"[r(4)])),
  words: (ls, r) => ls.splice(r(ls.length + 1), 0, ...typed(` ${WORDS[r(8)]}`)),
  enter: (ls, r) => ls.splice(r(ls.length + 1), 0, ...typed("\n")),
  cut: (ls, r) => ls.splice(r(ls.length), 1 + r(9)),
  over: (ls, r) => ls.splice(r(ls.length), 1 + r(5), ...typed(WORDS[r(8)])),
  bold: (ls, r) => { const a = r(ls.length); ls.forEach((l, i) => { if (i >= a && i < a + 9 && l.ch !== "\n") ls[i] = { ...l, b: !ls[a].b }; }); },
  dragged: (ls, r) => { const was = ls.slice(), x = ls.splice(r(ls.length), 2 + r(12)); ls.splice(r(ls.length + 1), 0, ...x); if (ls.every((l, i) => l.ch === was[i].ch)) ls.splice(0, ls.length, ...was); }, // (a word for the same word: nothing to hand over)
};
const wrong = (t, ls) => ls.filter((l, j) => /\S/.test(l.ch) && l.o !== null && t.from[j] !== l.o && !t.or.get(j)?.includes(l.o));
test("every letter's origin is known, or what it may be, through any edits", () => {
  const names = Object.keys(edits);
  for (let seed = 1; seed <= 400; seed++) {
    const r = random(seed * 7919), past = [], log = [];
    let ls = typed(Array.from({ length: 4 + r(12) }, () => WORDS[r(8)] + (r(5) ? " " : "\n")).join("") + "end").map((l, o) => ({ ...l, o })), t = trailOf(blocks(ls));
    const first = t;
    for (let k = 0; k < 6; k++) {
      if (!r(6) && past.length) { ls = past.pop(); log.push("undone"); } else { const op = names[r(names.length)]; past.push([...ls]); edits[op](ls, r); log.push(op); }
      t = step(t, blocks(ls), first);
      if (!r(4)) { t = unpacked(JSON.parse(JSON.stringify(packed(t))), blocks(ls), first); assert.ok(t, "kept with the words, and back"); past.length = 0; }
      assert.deepEqual(wrong(t, ls).map((l) => l.ch), [], `seed ${seed}: ${log.join(", ")}`);
    }
  }
});
test("the plain word stays the plain one, the red one the red", () => {
  const p = (...runs) => [{ kind: "p", runs }], was = p({ text: "words then red words follow end." }), t = trailOf(was);
  const bold = step(t, p({ text: "words " }, { text: "then red", b: true }, { text: " words follow end." }), t);
  assert.deepEqual(bold.from, t.from); assert.equal(bold.or.size, 0);
  // (cut from the middle of a word to the middle of another: the letter both have may be either)
  const a = typed("an offer, Friday at noon").map((l) => l.ch).join(""), cut = trailOf(p({ text: a })), now = step(cut, p({ text: "an o" + a.slice(a.indexOf("no") + 2) }), cut);
  const told = step(cut, p({ text: "an o" + a.slice(a.indexOf("no") + 2) }), cut, false, "an o"), other = step(cut, p({ text: "an o" + a.slice(a.indexOf("no") + 2) }), cut, false, "an "); // (the caret says which)
  assert.deepEqual([told.from[3], told.or.size, other.from[3], other.or.size], [3, 0, a.indexOf("no") + 1, 0]);
  assert.deepEqual([now.from[3], ...(now.or.get(3) ?? [])].filter((x, i, l) => l.indexOf(x) === i).sort((x, y) => x - y), [3, a.indexOf("no") + 1]);
});
// A document as letters, edited by hand: what's cut stays known through later edits, and comes back as what it was
const doc = (s) => typed(s).map((l, o) => ({ ...l, o }));
const upTo = (ls, edit, t, first) => { edit(ls); return step(t, blocks(ls), first); };
const cutOut = (ls, words) => ls.splice(ls.map((l) => l.ch).join("").indexOf(words), words.length);
const letters = (t, ls, kept) => { for (const l of kept) { const j = ls.indexOf(l); assert.ok(t.from[j] === l.o || t.or.get(j)?.includes(l.o), `"${l.ch}" is known`); } };
test("words cut before other words are still known when they're pasted", () => {
  const ls = doc("first plain line\nthe price is forty euros until friday\na middle line\nthe end"), first = trailOf(blocks(ls));
  let t = first, price, middle;
  t = upTo(ls, (l) => { price = cutOut(l, "forty euros"); }, t, first);
  t = upTo(ls, (l) => { middle = cutOut(l, "middle"); }, t, first);
  for (let k = 0; k < 5; k++) t = upTo(ls, (l) => l.splice(2, 1), t, first);
  t = unpacked(JSON.parse(JSON.stringify(packed(t))), blocks(ls), first);
  assert.ok(t, "the cut words are kept with the trail");
  t = upTo(ls, (l) => l.push(...price), t, first); letters(t, ls, price);
  t = upTo(ls, (l) => l.splice(0, 0, ...middle), t, first); letters(t, ls, middle);
});
test("a paragraph that was edited is known where it's moved to, typed words as typed", () => {
  const ls = doc("first plain line\nthe price is forty euros until friday\na middle line\nthe end"), first = trailOf(blocks(ls));
  let t = first, moved; const five = typed("five ");
  t = upTo(ls, (l) => l.splice(l.map((x) => x.ch).join("").indexOf("euros"), 0, ...five), t, first);
  t = upTo(ls, (l) => { moved = cutOut(l, "the price is forty five euros until friday"); }, t, first);
  t = upTo(ls, (l) => cutOut(l, "\n"), t, first);
  t = upTo(ls, (l) => l.push(...typed("\n")), t, first);
  t = upTo(ls, (l) => l.push(...moved), t, first);
  letters(t, ls, moved.filter((l) => l.o !== null && /\S/.test(l.ch)));
  assert.ok(five.slice(0, 4).every((l) => t.from[ls.indexOf(l)] === -1));
});
