import test from "node:test";
import assert from "node:assert/strict";
import { mathIn } from "../src/lib/drawn.js";

test("formulas in a line: $…$ and $$…$$, never money", () => {
  assert.deepEqual(mathIn("Area is $\\pi r^2$ here").map((m) => m.tex), ["\\pi r^2"]);
  assert.deepEqual(mathIn("$$E = mc^2$$").map((m) => [m.tex, m.block]), [["E = mc^2", true]]);
  assert.deepEqual(mathIn("It costs $5 and $10 today"), []);
  assert.deepEqual(mathIn("Pay \\$3 or $x$"), [{ from: 11, to: 14, tex: "x", block: false }]);
});
