import test from "node:test";
import assert from "node:assert/strict";
import { sharedBody, sharedTitle } from "../src/core/incoming.js";

test("shared text becomes a note's words: links stay links, nothing runs", () => {
  assert.equal(sharedBody("Look\nhttps://example.com/a?b=1", [], true), '<p>Look</p><p><a href="https://example.com/a?b=1">https://example.com/a?b=1</a></p>');
  assert.equal(sharedBody("<script>x</script>", [], true), "<p>&lt;script&gt;x&lt;/script&gt;</p>");
  assert.equal(sharedBody("hi", ["note-image:1"], false), "hi\n\n![Picture](note-image:1)");
  assert.equal(sharedBody("", ["note-image:1"], true), '<img src="note-image:1" alt="Picture">');
});
test("a shared item's name: its subject, its first line, or a link's site", () => {
  assert.equal(sharedTitle({ subject: "Recipe", text: "x" }), "Recipe");
  assert.equal(sharedTitle({ text: "\nhttps://www.example.com/page\n" }), "example.com");
  assert.equal(sharedTitle({ text: "", pictures: [{}, {}] }), "2 pictures");
});
