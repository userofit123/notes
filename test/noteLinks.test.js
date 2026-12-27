import test from "node:test";
import assert from "node:assert/strict";
import { linkChoices, linksTo, mdLinkQuery } from "../src/lib/noteLinks.js";

const name = (n) => n.title;
const notes = [
  { id: "a", title: "Groceries", at: 1, body: "" },
  { id: "b", title: "Garden plan", at: 3, body: '<p><a href="#note=a">Groceries</a></p>' },
  { id: "c", title: "Big garage sale", at: 2, body: "see [list](#note=a)" },
  { id: "d", title: "Old", at: 9, body: "#note=a", gone: true },
  { id: "e", title: "Locked", at: 9, body: "#note=a", shut: true },
];
test("[[ offers names that start with the words first, then names that hold them, never the note itself", () => {
  assert.deepEqual(linkChoices(notes, "ga", "x", name).map((n) => n.id), ["b", "c"]);
  assert.deepEqual(linkChoices(notes, "", "b", name).map((n) => n.id), ["e", "c", "a"]);
  assert.deepEqual(linkChoices(notes, "zzz", "x", name), []);
});
test("Linked from: rich and Markdown links, not deleted or locked notes", () => {
  assert.deepEqual(linksTo(notes, "a", (n) => !!n.shut).map((n) => n.id), ["b", "c"]);
});
test("a Markdown note's unfinished [[ before the caret", () => {
  assert.deepEqual(mdLinkQuery("hi [[gro", 8), { query: "gro", from: 3, to: 8 });
  assert.equal(mdLinkQuery("hi [[gro]] x", 12), null);
  assert.equal(mdLinkQuery("[[a\nb", 5), null);
});
