// Find and replace inside a rich note (src/lib/findReplace.js): which match is the current one, stepping round, and
// what Replace and Replace all change, with the editor's own state (no page needed). What counts as a match: fold.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { FindReplace, findKey } from "../src/lib/findReplace.js";

globalThis.requestAnimationFrame ??= () => 0; // (bringing the match into sight: nothing to scroll here)
const schema = getSchema([StarterKit]);
const p = (...parts) => ({ type: "paragraph", content: parts.map((x) => (typeof x === "string" ? { type: "text", text: x } : x)) });
const bold = (text) => ({ type: "text", text, marks: [{ type: "bold" }] });
// a note with its own commands and plugin, as the editor runs them; changes: how many steps of Undo it would be
function open(...content) {
  const storage = FindReplace.config.addStorage(), e = { storage, changes: 0, commands: {} };
  e.state = EditorState.create({ doc: schema.nodeFromJSON({ type: "doc", content }), plugins: FindReplace.config.addProseMirrorPlugins.call({ storage }) });
  e.dispatch = (tr) => { if (tr.docChanged) e.changes++; e.state = e.state.apply(tr); };
  for (const [name, make] of Object.entries(FindReplace.config.addCommands())) e.commands[name] = (...args) => make(...args)({ state: e.state, tr: e.state.tr, dispatch: e.dispatch, view: null });
  return e;
}
const found = (e) => findKey.getState(e.state);
const words = (e) => e.state.doc.textBetween(0, e.state.doc.content.size, "\n");
const shown = (e) => found(e).matches.map((m) => e.state.doc.textBetween(m.from, m.to));

test("every match is found, across bold and plain words, and not across a line break or two paragraphs", () => {
  const e = open(p("The ri", bold("ver"), " ran"), p("riv", { type: "hardBreak" }, "er"), p("ri"), p("ver, River"));
  e.commands.setFind("river");
  assert.deepEqual(shown(e), ["river", "River"]);
  e.commands.setFind("river", { caseSensitive: true });
  assert.deepEqual(shown(e), ["river"]);
  e.commands.setFind("");
  assert.deepEqual(shown(e), []);
});

test("the current match is the first after the cursor; next and previous go round", () => {
  const e = open(p("one cat"), p("two cat"), p("three cat"));
  e.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, 10)));
  e.commands.setFind("cat");
  assert.equal(found(e).current, 1);
  const at = () => { const { from, to } = e.state.selection; return [found(e).current, e.state.doc.textBetween(from, to)]; };
  e.commands.findStep(1); assert.deepEqual(at(), [2, "cat"]);
  e.commands.findStep(1); assert.deepEqual(at(), [0, "cat"]);
  e.commands.findStep(-1); assert.deepEqual(at(), [2, "cat"]);
  e.commands.setFind("dog");
  assert.equal(e.commands.findStep(1), false);
  assert.equal(e.commands.replaceCurrent("x"), false);
  assert.equal(e.commands.replaceAll("x"), false);
});

test("Replace changes one and goes on to the next, never into the words it just put in", () => {
  const e = open(p("cat cat cat"));
  e.commands.setFind("cat");
  e.commands.replaceCurrent("cats");
  assert.equal(words(e), "cats cat cat");
  assert.deepEqual([found(e).current, found(e).matches.length], [1, 3]);
  e.commands.replaceCurrent("cats");
  assert.equal(words(e), "cats cats cat");
});

test("Replace all changes every match, keeps the rest as it is, and is one Undo", () => {
  const e = open(p("a cat, ", bold("a cat"), " and a Cat"), p("no match here"));
  e.commands.setFind("cat");
  e.commands.replaceAll("bird");
  assert.equal(words(e), "a bird, a bird and a bird\nno match here");
  assert.deepEqual(e.state.doc.toJSON().content[0].content.map((x) => [x.text, !!x.marks]), [["a bird, ", false], ["a bird", true], [" and a bird", false]]);
  assert.equal(found(e).matches.length, 0);
  assert.equal(e.changes, 1);
  // (with nothing in its place: the words go)
  e.commands.setFind("bird, ");
  e.commands.replaceAll("");
  assert.equal(words(e).split("\n")[0], "a a bird and a bird");
});

test("typing while a search is open keeps its matches in place", () => {
  const e = open(p("one cat and a cat"));
  e.commands.setFind("cat");
  e.dispatch(e.state.tr.insertText("the cat, ", 1));
  assert.deepEqual(shown(e), ["cat", "cat", "cat"]);
});
