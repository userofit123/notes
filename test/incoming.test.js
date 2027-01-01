import test from "node:test";
import assert from "node:assert/strict";
import { onIncoming, fromApp, sharedBody, sharedTitle, withTexts } from "../src/core/incoming.js";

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

const file = (name, bytes) => ({ name, type: "text/plain", data: Buffer.from(bytes).toString("base64") });
test("a shared file of text becomes the shared words, in the letters it's written in, named after the file", async () => {
  const one = await withTexts({ kind: "share", pictures: [], skipped: 0, texts: [file("Shopping list.txt", "\ufeffMilk\ncaf\u00e9")] });
  assert.deepEqual(one, { kind: "share", pictures: [], skipped: 0, text: "Milk\ncaf\u00e9", subject: "Shopping list" });
  assert.equal((await withTexts({ texts: [file("a.txt", Buffer.from("caf\u00e9", "latin1"))] })).text, "caf\u00e9");
  const more = await withTexts({ text: "Look", subject: "Mine", skipped: 1, texts: [file("a.txt", "one"), file("b.txt", [1, 0, 2, 0, 0, 7])] });
  assert.deepEqual(more, { text: "Look\n\none", subject: "Mine", skipped: 2 }, "what isn't text is left out, and counted");
});
test("what the Android app sends reaches the page once it's there", async () => {
  const got = [], stop = onIncoming((x) => got.push(x));
  await fromApp({ kind: "coming", id: 1, name: "Big.cbz" });
  assert.deepEqual(got, [], "only said, when it takes long");
  await fromApp({ kind: "open", id: 1, files: [{ name: "Big.cbz" }] });
  await fromApp({ kind: "share", id: 2, pictures: [], texts: [file("a.txt", "Words")] });
  stop();
  assert.deepEqual(got.map((x) => [x.kind, x.text]), [["open", undefined], ["share", "Words"]]);
});
