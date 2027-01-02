import test from "node:test";
import assert from "node:assert/strict";
import { arrivals, arrived, onIncoming, fromApp, sharedBody, sharedTitle, withTexts, nextTurn, heldFor } from "../src/core/incoming.js";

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
  assert.deepEqual(one, { kind: "share", pictures: [], skipped: 0, notText: 0, text: "Milk\ncaf\u00e9", subject: "Shopping list" });
  assert.equal((await withTexts({ texts: [file("a.txt", Buffer.from("caf\u00e9", "latin1"))] })).text, "caf\u00e9");
  const more = await withTexts({ text: "Look", subject: "Mine", skipped: 1, texts: [file("a.txt", "one"), file("b.txt", [1, 0, 2, 0, 0, 7])] });
  assert.deepEqual(more, { text: "Look\n\none", subject: "Mine", skipped: 1, notText: 1 }, "what isn't text is left out, and counted apart from what the app left out");
  for (const [what, bytes] of [["no zero in it", [0x89, 0x50, 1, 2, 3, 0xe9]], ["as if UTF-16", [0xff, 0xfe, 0x41, 0xd8, 0x42, 0x30, 0x43, 0x31]], ["as if UTF-16, a sign", [0xff, 0xfe, 0x41, 0x30, 0x02, 0x00]]])
    assert.deepEqual(await withTexts({ texts: [file("a.txt", bytes)] }), { text: "", subject: "", notText: 1 }, what);
  assert.equal((await withTexts({ texts: [file("a.txt", Buffer.from("\ufeffTab\there\r\n\u05d0", "utf16le"))] })).text, "Tab\there\r\n\u05d0");
});
test("a log with colour codes, a DOS text and one with a bell or a backspace are text, without those signs", async () => {
  const of = async (words) => { const got = await withTexts({ texts: [file("a.log", words)] }); return [got.text, got.notText]; };
  assert.deepEqual(await of("\x1b[1;32mok\x1b[0m done\x1b[K\r\n\x1b(B\x1b]0;title\x07next"), ["ok done\r\nnext", 0], "colour codes");
  assert.deepEqual(await of("DIR\r\n\x1a"), ["DIR\r\n", 0], "the end-of-file sign");
  assert.deepEqual(await of("ding\x07 ab\x08c"), ["ding abc", 0], "bell and backspace");
  for (const words of ["a\x00b", "a\x01b", "a\x1ab", "a\x1bb", "a\x0eb", "a\x7fb"]) assert.deepEqual(await of(words), ["", 1], JSON.stringify(words));
});
test("what the Android app sends reaches the page once it's there", async () => {
  const got = [], stop = onIncoming((x) => got.push(x.kind));
  await fromApp({ kind: "coming", id: 1, name: "Big.cbz" });
  assert.deepEqual([got, [...arrivals]], [[], []], "only said, when it takes long");
  await fromApp({ kind: "open", id: 1, files: [{ name: "Big.cbz" }] });
  await fromApp({ kind: "share", id: 2, pictures: [], texts: [file("a.txt", "Words")] });
  await fromApp({ kind: "today" });
  stop();
  assert.deepEqual(got, ["today"]);
  assert.deepEqual(arrivals.map((x) => [x.kind, x.text]), [["open", undefined], ["share", "Words"]], "these wait for their turn");
  arrived(arrivals[0]);
  assert.deepEqual(arrivals.map((x) => x.kind), ["share"]);
});
test("a long run of end-of-file signs in the middle doesn't hold Notes up", async () => {
  const t = performance.now(), got = await withTexts({ texts: [file("a.log", "a" + "\x1a".repeat(300_000) + "b")] });
  assert.ok(performance.now() - t < 2000, `${Math.round(performance.now() - t)} ms`); assert.equal(got.notText, 1);
  assert.equal((await withTexts({ texts: [file("a.log", "a\x1a\x1a\x1a")] })).text, "a");
});
test("several books opened at once each get their turn", async () => {
  arrivals.length = 0;
  await fromApp({ kind: "open", id: 9, files: [{ id: 9, name: "A.fb2" }, { id: 10, name: "B.fb2" }] });
  assert.deepEqual(arrivals.map((x) => x.files.map((f) => f.name)), [["A.fb2"], ["B.fb2"]]);
  assert.notEqual(arrivals[0].key, arrivals[1].key); arrivals.length = 0;
});
test("whose turn it is: one thing at a time on a phone, a computer's books don't wait for each other", () => {
  const book = { kind: "open" }, share = { kind: "share" }, idle = { desk: false, shared: null, outside: null, reading: false };
  assert.equal(nextTurn([book, share], idle), book);
  assert.equal(nextTurn([book, share], { ...idle, outside: {} }), undefined);
  assert.equal(nextTurn([book, share], { ...idle, desk: true, outside: {} }), book);
  assert.equal(nextTurn([book, share], { ...idle, desk: true, reading: true }), share);
});
test("what waits is held only while the note asked for is open: with none open, it gets its turn", () => {
  const hold = { items: new Set([{}]), note: null };
  assert.deepEqual(heldFor(hold, "n1", 2), { ...hold, note: "n1" });
  assert.equal(heldFor(hold, null, 2), null);
  assert.equal(heldFor(hold, "n0", 1), null);
});
