// A whole folder copied into Notes (src/core/importFolder.js), as from Obsidian: the folders in it, each note in its
// place, pictures and links between the notes, and what is left out. Deep folders and locked ones: arrivals.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadStore } from "./lib-store.js";

const S = await loadStore();
const { copyTree, withoutProperties } = await import("../src/core/importFolder.js");
await S.ensureNotebook();
globalThis.createImageBitmap ??= async () => ({ width: 1, height: 1, close() {} }); // (a browser's own; the picture here is one dot)
const picture = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const tree = (files) => Object.entries(files).map(([rel, words]) => ({ rel, file: async () => new File([words], rel.split("/").pop(), { type: rel.endsWith(".png") ? "image/png" : "" }) }));
const notesIn = (id) => S.notebook.notes.filter((n) => !n.gone && n.folder === id);
const sub = (id, name) => S.notebook.folders.find((f) => !f.gone && f.parent === id && f.name === name);

test("folders and notes keep their places; hidden folders and files Notes doesn't know stay out", async () => {
  const steps = [];
  const got = await copyTree(tree({ "Start.md": "hello", "Trips/Coast.md": "sea", "Trips/2026/Plan.txt": "plan", ".obsidian/app.json": "{}", "__MACOSX/Start.md": "x", "Trips/.trash/Old.md": "old", "tool.exe": "MZ" }),
    { name: "Vault", onProgress: (i, n) => steps.push(`${i}/${n}`) });
  assert.deepEqual([got.notes, got.skipped, got.deeper], [3, [], 0]);
  assert.equal(S.notebook.folders.find((f) => f.id === got.folder).name, "Vault");
  const trips = sub(got.folder, "Trips"), year = sub(trips.id, "2026");
  assert.deepEqual([notesIn(got.folder), notesIn(trips.id), notesIn(year.id)].map((l) => l.map((n) => [n.title, n.body])), [[["Start", "hello"]], [["Coast", "sea"]], [["Plan", "plan"]]]);
  assert.equal(S.notebook.folders.filter((f) => !f.gone).length, 3);
  assert.deepEqual([steps[0], steps.at(-1)], ["0/3", "3/3"]);
});

test("[[links]] open the notes they name, by name, by path and to a part; one that names nothing is its words", async () => {
  const { folder } = await copyTree(tree({ "A.md": "See [[b]], [[Sub/C|the third]], [[B#Part one]] and [[Nowhere]].", "B.md": "back to [[A.md]]", "Sub/C.md": "c" }), { name: "Linked" });
  const [a, b] = ["A", "B"].map((t) => notesIn(folder).find((n) => n.title === t)), c = notesIn(sub(folder, "Sub").id)[0];
  assert.equal(a.body, `See [b](#note=${b.id}), [the third](#note=${c.id}), [B › Part one](#note=${b.id}) and Nowhere.`);
  assert.equal(b.body, `back to [A.md](#note=${a.id})`);
});

test("pictures in the folder come in with the note that shows them, once each; one on the web stays an address", async () => {
  const { folder, skipped } = await copyTree(tree({ "One.md": "![[sea.png|300]] and ![again](pics/sea.png)\n![web](https://example.com/a.png)\n![[lost.png]]end", "pics/sea.png": picture, "unused.png": picture }), { name: "Pictures" });
  const [n] = notesIn(folder), shown = [...n.body.matchAll(/note-image:([0-9a-f-]{36})/g)].map((m) => m[1]);
  assert.deepEqual(skipped, []);
  assert.equal(shown.length, 2);
  assert.equal(shown[0], shown[1]);
  assert.equal(n.body.replaceAll(shown[0], "ID"), "![sea](note-image:ID) and ![again](note-image:ID)\n![web](https://example.com/a.png)\nend");
  assert.equal(notesIn(folder).length, 1, "a picture is no note");
});

test("a properties block goes, a dividing line and its words stay; a heading that repeats the name isn't shown twice", async () => {
  assert.equal(withoutProperties("---\ntags:\n  - a\ncreated: 2026-01-01\n---\nwords"), "words");
  assert.equal(withoutProperties("---\nJust some words\n---\nmore"), "---\nJust some words\n---\nmore");
  const { folder } = await copyTree(tree({ "Recipe.md": "---\ntags: food\n---\n# recipe\n\nFlour", "Other.md": "# A heading\n\nkept" }), { name: "Heads" });
  assert.deepEqual(notesIn(folder).map((n) => [n.title, n.body]).sort(), [["Other", "# A heading\n\nkept"], ["Recipe", "Flour"]]);
});

test("a file that can't be read is named, and the others still come in", async () => {
  const got = await copyTree([...tree({ "Good.md": "fine" }), { rel: "Sub/Bad.md", file: async () => { throw new Error("the disk is away"); } }, ...tree({ "Broken.epub": "no book" })], { name: "Part" });
  assert.equal(got.notes, 1);
  assert.equal(got.skipped.length, 2);
  assert.equal(got.skipped[0], "Bad.md (the disk is away)");
  assert.match(got.skipped[1], /^Broken\.epub \(/);
});
