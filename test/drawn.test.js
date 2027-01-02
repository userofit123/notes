import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { mathIn, palette, whyNot } from "../src/lib/drawn.js";

test("formulas in a line: $…$ and $$…$$, never money", () => {
  assert.deepEqual(mathIn("Area is $\\pi r^2$ here").map((m) => m.tex), ["\\pi r^2"]);
  assert.deepEqual(mathIn("$$E = mc^2$$").map((m) => [m.tex, m.block]), [["E = mc^2", true]]);
  assert.deepEqual(mathIn("It costs $5 and $10 today"), []);
  assert.deepEqual(mathIn("Pay \\$3 or $x$"), [{ from: 11, to: 14, tex: "x", block: false }]);
});

// (WCAG: 4.5:1 for words, 3:1 for lines and shapes)
const light = (h) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
test("a diagram's words and lines are readable in every colour set, light and dark", async () => {
  mock.timers.enable({ apis: ["setInterval"] }); // (the look's own clock)
  const { loadStore } = await import("./lib-store.js"); await loadStore();
  const { ATM, TX } = await import("../src/core/theme.js");
  for (const [name, set] of Object.entries(ATM)) for (const k of ["L", "D"]) {
    const [acc, , , bg] = set[k], tx = TX[k], v = palette({ night: k === "D", bg, tx, acc, tx2: tx }).themeVariables, at = (x) => `${name} ${k} ${x}`;
    const unders = ["primaryColor", "secondaryColor", "tertiaryColor", "taskBkgColor", "activeTaskBkgColor", "doneTaskBkgColor", "critBkgColor", ...Object.keys(v).filter((x) => /^(cScale|pie|git)\d+$/.test(x))];
    assert.equal(unders.length, 7 + 12 + 12 + 8);
    for (const x of unders) assert.ok(contrast(v[x], tx) >= 4.5, at(x) + " " + contrast(v[x], tx).toFixed(2));
    for (let i = 0; i < 12; i++) assert.ok(contrast(v["cScalePeer" + i], bg) >= 3, at("line " + i));
  }
});

test("why a diagram isn't drawn: yet, unless it never will be", () => {
  assert.equal(whyNot("diagram", { error: "check how it's written" }), "This diagram can't be drawn yet: check how it's written");
  assert.equal(whyNot("diagram", { error: "no", never: true }), "This diagram can't be drawn: no");
  assert.equal(whyNot("math", { error: "no" }), "This formula can't be drawn yet: no");
});
