import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createNotebook, pictureIds as serverIds, pictureType, VERSION_AGE } from "../server/notebook.js";
import { findNotes, losesWords, nameOf, pictureIds, plainText, safeLink, safePicture, settle, snippet, typedLink } from "../src/lib/notebook.js";
import { throughRich } from "../src/lib/noteFormat.js";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(20)]);
function make(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notes-test-"));
  const said = [];
  const n = createNotebook(dir, { broadcast: (...a) => said.push(a), ...opts });
  const ask = async (user, route, body, query = "") => {
    const req = Readable.from(body === undefined ? [] : [Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))]);
    Object.assign(req, { user: { id: user }, headers: { "content-type": "application/json" } });
    let out;
    const res = { writeHead: (status, headers) => { out = { status, headers }; }, on() { return this; }, once() { return this; }, emit() {}, write() { return true; }, end() {}, destroy() {} };
    await n[route](req, res, new URL("http://x/" + query), (r, status, data) => { out = { status, data }; });
    return out;
  };
  return { dir, n, ask, said };
}
const note = (over = {}) => ({ id: id(1), title: "One", body: "Hello", type: "rich", folder: null, pinned: false, at: 5, created: 5, ...over });

test("a note is kept as a Markdown file and read back; a second person never sees it", async () => {
  const { ask, dir, said } = make();
  assert.deepEqual((await ask("me", "PUT /api/notebook/note", { note: note(), base: 0, from: "p" })).data, { rev: 1, missing: [], missingBooks: [], folder: null });
  assert.equal(fs.readFileSync(path.join(dir, "notebook/me/n", id(1) + ".md"), "utf8"), "Hello");
  assert.equal((await ask("me", "POST /api/notebook/read", { ids: [id(1)] })).data.notes[0].body, "Hello");
  assert.deepEqual(said[0], ["notebook", { from: "p", id: id(1) }, "me"]);
  assert.deepEqual((await ask("eve", "GET /api/notebook")).data, { folders: [], notes: [], prefs: {}, settings: {}, vault: null, caps: ["folder-names", "trash-seal", "key-chain", "version-seal", "book-seal", "relock", "file-forms"] });
  assert.deepEqual((await ask("eve", "POST /api/notebook/read", { ids: [id(1)] })).data.notes, []);
  await ask("eve", "POST /api/notebook/delete", { id: id(1), base: 1 });
  assert.equal((await ask("me", "GET /api/notebook")).data.notes.length, 1);
});

test("a change from an old version is answered with the note as it is; the same change twice is fine", async () => {
  const { ask } = make();
  await ask("me", "PUT /api/notebook/note", { note: note(), base: 0 });
  await ask("me", "PUT /api/notebook/note", { note: note({ body: "Two" }), base: 1 });
  const r = await ask("me", "PUT /api/notebook/note", { note: note({ body: "Three" }), base: 1 });
  assert.equal(r.status, 409); assert.equal(r.data.note.body, "Two"); assert.equal(r.data.note.rev, 2);
  assert.equal((await ask("me", "PUT /api/notebook/note", { note: note({ body: "Two" }), base: 1 })).data.rev, 2);
  assert.equal((await ask("me", "POST /api/notebook/delete", { id: id(1), base: 1 })).status, 409, "written in since: it stays");
  assert.equal((await ask("me", "POST /api/notebook/delete", { id: id(1), base: 2 })).status, 200);
  assert.equal((await ask("me", "PUT /api/notebook/note", { note: note(), base: 2 })).data.note, null, "gone: the device sends it as a new one");
});

test("input is limited and checked", async () => {
  const { ask } = make();
  for (const bad of ["../../etc", "__proto__", "", null]) assert.equal((await ask("me", "PUT /api/notebook/note", { note: note({ id: bad }), base: 0 })).status, 400);
  assert.equal((await ask("me", "PUT /api/notebook/note", { note: note({ body: "x".repeat(1_000_001) }), base: 0 })).status, 413);
  await ask("me", "PUT /api/notebook/note", { note: note({ title: "t".repeat(500), type: "evil", folder: "__proto__" }), base: 0 });
  const n = (await ask("me", "POST /api/notebook/read", { ids: [id(1)] })).data.notes[0];
  assert.deepEqual([n.title.length, n.type, n.folder], [200, "rich", null]);
  const closed = make({ ownPage: () => false, sameOrigin: () => false });
  assert.equal((await closed.ask("me", "PUT /api/notebook/note", { note: note(), base: 0 })).status, 403);
  assert.equal((await closed.ask("me", "POST /api/notebook/picture", PNG, "?id=" + id(9))).status, 403);
});

test("a deleted folder leaves its notes", async () => {
  const { ask } = make();
  await ask("me", "PUT /api/notebook/folder", { id: id(7), name: " Work " });
  await ask("me", "PUT /api/notebook/note", { note: note({ folder: id(7) }), base: 0 });
  assert.deepEqual((await ask("me", "GET /api/notebook")).data.folders, [{ id: id(7), name: "Work", parent: null, set: {}, lock: null, link: null, order: null }]);
  await ask("me", "POST /api/notebook/folder/delete", { id: id(7) });
  const n = (await ask("me", "POST /api/notebook/read", { ids: [id(1)] })).data.notes[0];
  assert.deepEqual([n.folder, n.rev], [null, 2]);
});

test("a folder keeps the place it was dragged to (order), a number or nothing", async () => {
  const { ask } = make();
  await ask("me", "PUT /api/notebook/folder", { id: id(7), name: "Work", order: 20 });
  await ask("me", "PUT /api/notebook/folder", { id: id(8), name: "Home", order: "first" });
  const fs = (await ask("me", "GET /api/notebook")).data.folders;
  assert.deepEqual(fs.map((f) => [f.name, f.order]), [["Work", 20], ["Home", null]]);
});

test("pictures: only real ones, only their owner's, and gone a day after the last note that used them", async () => {
  let t = 1e12;
  const { ask, n, dir } = make({ now: () => t });
  const file = path.join(dir, "notebook/me/p", id(9));
  assert.equal((await ask("me", "POST /api/notebook/picture", Buffer.from("<svg onload=alert(1)>"), "?id=" + id(9))).status, 415);
  assert.equal((await ask("me", "POST /api/notebook/picture", PNG, "?id=../x")).status, 400);
  assert.equal((await ask("me", "POST /api/notebook/picture", PNG, "?id=" + id(9))).status, 200);
  const body = `![a](note-image:${id(9)}) ![b](note-image:${id(8)})`;
  assert.deepEqual((await ask("me", "PUT /api/notebook/note", { note: note({ body }), base: 0 })).data.missing, [id(8)]);
  assert.equal((await ask("eve", "GET /api/notebook/picture", undefined, "?id=" + id(9))).status, 404);
  const got = await ask("me", "GET /api/notebook/picture", undefined, "?id=" + id(9));
  assert.deepEqual([got.status, got.headers["content-type"], got.headers["x-content-type-options"]], [200, "image/png", "nosniff"]);
  t += 3 * 86_400_000; n.tidy(); assert.ok(fs.existsSync(file), "in use: stays");
  await ask("me", "PUT /api/notebook/note", { note: note({ body: "" }), base: 1 });
  t += 3_600_000; n.tidy(); assert.ok(fs.existsSync(file), "an hour later an undo still finds it");
  t += 86_400_001; n.tidy(); assert.ok(fs.existsSync(file), "the note's earlier version still shows it");
  t += VERSION_AGE; n.tidy(); // (that version goes)
  t += 86_400_001; n.tidy(); assert.ok(!fs.existsSync(file));
  assert.equal(pictureType(Buffer.from("GIF89a....")), "image/gif");
});

test("a removed person's notes go; an unreadable list is never written over", async () => {
  const { ask, n, dir } = make();
  await ask("me", "PUT /api/notebook/note", { note: note(), base: 0 });
  n.removeUser("me");
  assert.ok(!fs.existsSync(path.join(dir, "notebook/me")));
  fs.mkdirSync(path.join(dir, "notebook/you"), { recursive: true });
  fs.writeFileSync(path.join(dir, "notebook/you/index.json"), "{broken");
  await assert.rejects(ask("you", "PUT /api/notebook/note", { note: note(), base: 0 }));
  assert.equal(fs.readFileSync(path.join(dir, "notebook/you/index.json"), "utf8"), "{broken");
});

test("rich notes keep their Markdown", () => {
  for (const md of ["# A\n\nB **bold** *it* ~~no~~ `c` [l](https://a.b)", "- [ ] one\n- [x] two\n  - [ ] sub", "1. a\n2. b\n   - c", "> quote", "```js\nlet a = `x` < 2;\n```",
    `![p](note-image:${id(1)})\n\nend`, "\\# not a heading", "\\- not a list", "1\\. May", "a\n\n\n\nb", "line one\nline two", "مرحبا **بالعالم**"]) {
    assert.equal(throughRich(md), md);
    assert.equal(losesWords(md, throughRich(md)), false);
  }
  assert.match(throughRich("| a | b |\n|---|---|\n| 1 | 2 |"), /\| 1 +\| 2 +\|/);
  assert.ok(losesWords("a <b>word</b> b", "a b"), "said before switching");
  assert.ok(!losesWords("1. a\n1. b", "1. a\n2. b"));
});

test("addresses that could run something are no links and no pictures", () => {
  for (const x of ["javascript:alert(1)", " java\nscript:alert(1)", "\u0001javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<script>", "vbscript:x", "file:///etc/passwd", ""]) {
    assert.equal(safeLink(x), null); assert.equal(safePicture(x), null); if (x.trim() && !x.includes("\n")) assert.equal(typedLink(x), null);
  }
  assert.equal(safePicture("note-image:../../x"), null);
  assert.equal(typedLink("example.com/a"), "https://example.com/a");
  assert.equal(typedLink("a@b.com"), "mailto:a@b.com");
  assert.equal(typedLink("localhost:8080"), "https://localhost:8080");
});

test("the list: names, first lines and search read words, not Markdown", () => {
  assert.equal(plainText("## Hi **you**\n- [x] done\n[a link](https://x.y)"), "Hi you\ndone\na link");
  assert.equal(nameOf({ title: "", body: "\n# First\nmore" }), "First");
  assert.equal(nameOf({ title: "", body: "" }), "New note");
  assert.equal(snippet({ body: "a\n\n- b" }), "a · b");
  assert.equal(snippet({ body: "One.\nTwo" }), "One. Two");
  assert.equal(findNotes([{ title: "Soup", body: "**leek** and potato" }, { title: "x", body: "" }], "potato soup").length, 1);
  const md = `![a](note-image:${id(1)}) note-image:nope`;
  assert.deepEqual(pictureIds(md), serverIds(md));
});

test("the same note changed on two devices loses nothing", () => {
  const base = { title: "T", body: "a", type: "rich", folder: null, pinned: false };
  const a = settle(base, { ...base, body: "mine" }, { ...base, pinned: true });
  assert.deepEqual([a.note.body, a.note.pinned, a.copy], ["mine", true, null]);
  const b = settle(base, { ...base, folder: "f" }, { ...base, body: "theirs" });
  assert.deepEqual([b.note.body, b.note.folder, b.copy], ["theirs", "f", null]);
  // (CS-2) both changed the words: the one that reached the server first keeps the name; the late one is the copy,
  // named for where and when it was written
  const c = settle(base, { ...base, body: "mine" }, { ...base, body: "theirs" }, { label: "Android phone, 23:04" });
  assert.equal(c.note.body, "theirs"); assert.equal(c.copy.body, "mine"); assert.equal(c.copy.title, "T (conflict copy, Android phone, 23:04)");
  const d = settle(base, { ...base, title: "New" }, { ...base, body: "theirs" });
  assert.deepEqual([d.note.title, d.note.body, d.copy], ["New", "theirs", null]);
});

test("folders go up to 8 levels deep, never into themselves; a deleted folder's folders and notes move up into its folder", async () => {
  const { ask } = make();
  await ask("me", "PUT /api/notebook/folder", { id: id(20), name: "Work", set: { color: 3, offline: false, bogus: 1 } });
  await ask("me", "PUT /api/notebook/folder", { id: id(21), name: "Clients", parent: id(20) });
  await ask("me", "PUT /api/notebook/folder", { id: id(22), name: "Deeper", parent: id(21) });
  let f = (await ask("me", "GET /api/notebook")).data.folders;
  assert.deepEqual(f.map((x) => [x.name, x.parent]), [["Work", null], ["Clients", id(20)], ["Deeper", id(21)]]);
  assert.deepEqual(f[0].set, { color: 3, offline: false });
  // not into a folder inside itself (a loop): it goes to the top
  await ask("me", "PUT /api/notebook/folder", { id: id(20), name: "Work", parent: id(22) });
  assert.equal((await ask("me", "GET /api/notebook")).data.folders.find((x) => x.id === id(20)).parent, null);
  // eight levels, and not a ninth
  let up = id(22);
  for (let i = 4; i <= 9; i++) { await ask("me", "PUT /api/notebook/folder", { id: id(40 + i), name: "L" + i, parent: up }); up = id(40 + i); }
  f = (await ask("me", "GET /api/notebook")).data.folders;
  assert.equal(f.find((x) => x.id === id(48)).parent, id(47));
  assert.equal(f.find((x) => x.id === id(49)).parent, null);
  await ask("me", "PUT /api/notebook/note", { note: note({ id: id(23), folder: id(21) }), base: 0 });
  await ask("me", "POST /api/notebook/folder/delete", { id: id(21) });
  const got = (await ask("me", "POST /api/notebook/read", { ids: [id(23)] })).data.notes[0];
  assert.equal(got.folder, id(20));
  assert.equal((await ask("me", "GET /api/notebook")).data.folders.find((x) => x.id === id(22)).parent, id(20));
});

test("the account's settings keep only what's known; a locked note's text is kept as given", async () => {
  const { ask } = make();
  await ask("me", "PUT /api/notebook/settings", { settings: { offline: false, sort: "name", lock: "root" } });
  assert.deepEqual((await ask("me", "GET /api/notebook")).data.settings, { offline: false, sort: "name" });
  await ask("me", "PUT /api/notebook/vault", { vault: { salt: "c2FsdA==", iter: 600_000, key: "a2V5", recovery: "cmVj", check: "Y2hlY2s=" } });
  await ask("me", "PUT /api/notebook/note", { note: note({ id: id(30), title: "secret", body: "QUJDRA==", enc: 1, pictures: [id(31), "x"] }), base: 0 });
  const n = (await ask("me", "POST /api/notebook/read", { ids: [id(30)] })).data.notes[0];
  assert.deepEqual([n.title, n.body, n.enc, n.pictures], ["", "QUJDRA==", 1, [id(31)]]);
});

test("server folders: listed and read, never outside them; saved back only in an rw folder and only if unchanged", async () => {
  const { createFiles } = await import("../server/files.js");
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "notes-files-"));
  fs.mkdirSync(path.join(base, "rw", "sub"), { recursive: true }); fs.mkdirSync(path.join(base, "ro"));
  fs.writeFileSync(path.join(base, "rw", "a.md"), "# A"); fs.writeFileSync(path.join(base, "rw", ".hidden.md"), "x"); fs.writeFileSync(path.join(base, "rw", "b.exe"), "x");
  fs.writeFileSync(path.join(base, "ro", "c.txt"), "C"); fs.writeFileSync(path.join(base, "secret.txt"), "no");
  fs.symlinkSync(path.join(base, "secret.txt"), path.join(base, "rw", "link.txt"));
  const routes = createFiles(`Mine=${path.join(base, "rw")}:rw, Shared=${path.join(base, "ro")}`);
  const go = async (route, query, body) => {
    const req = Readable.from(body ? [Buffer.from(body)] : []); req.headers = {};
    let out = {}, chunks = [];
    const res = { writeHead: (status, headers) => { out = { status, headers }; }, on() { return this; }, once() { return this; }, emit() { return true; }, write(c) { chunks.push(c); return true; }, end(c) { if (c) chunks.push(c); }, destroy() {} };
    await routes[route](req, res, new URL("http://x/?" + query), (r, status, data) => { out = { status, data }; });
    return out;
  };
  assert.deepEqual((await go("GET /api/files", "")).data.roots, [{ name: "Mine", rw: true }, { name: "Shared", rw: false }]);
  assert.deepEqual((await go("GET /api/files/list", "root=Mine&path=")).data.items.map((x) => x.name), ["sub", "a.md"]);
  assert.equal((await go("GET /api/files/list", "root=Mine&path=../ro")).status, 404);
  assert.equal((await go("GET /api/files/read", "root=Mine&path=link.txt")).status, 404);
  assert.equal((await go("PUT /api/files/write", "root=Shared&path=c.txt", "x")).status, 403);
  assert.equal((await go("PUT /api/files/write", "root=Mine&path=a.md&mtime=1", "x")).status, 409);
  const mt = Math.round(fs.statSync(path.join(base, "rw", "a.md")).mtimeMs);
  assert.equal((await go("PUT /api/files/write", `root=Mine&path=a.md&mtime=${mt}`, "# B")).status, 200);
  assert.equal(fs.readFileSync(path.join(base, "rw", "a.md"), "utf8"), "# B");
});

test("layout choices kept on the server are only the known ones, within their limits", async () => {
  const { cleanPrefs } = await import("../server/notebook.js");
  const p = cleanPrefs({ view: "tree", side: "hidden", listw: 9999, nick: "x".repeat(80), evil: "<script>", look: { accent: "#f00", deep: { a: { b: { c: 1 } } } } });
  assert.equal(p.view, "tree");
  assert.equal(p.side, "hidden");
  assert.equal(p.listw, undefined);
  assert.equal(p.nick.length, 60);
  assert.equal(p.evil, undefined);
  assert.equal(p.look.accent, "#f00");
  assert.equal(cleanPrefs({ view: "nope" }).view, undefined);
});

test("Recently deleted: a deleted note and folder wait 30 days, come back where they were, then go for good", async () => {
  let t = 1_000_000;
  const { ask, n, dir } = make({ now: () => t });
  const f = id(50);
  assert.equal((await ask("me", "PUT /api/notebook/folder", { id: f, name: "Work" })).status, 200);
  await ask("me", "PUT /api/notebook/note", { note: note({ id: id(51), title: "Plan", body: "The plan", folder: f }), base: 0 });
  await ask("me", "PUT /api/notebook/note", { note: note({ id: id(52), title: "Other", folder: f }), base: 0 });
  assert.equal((await ask("me", "POST /api/notebook/delete", { id: id(51), base: 1 })).status, 200);
  let trash = (await ask("me", "GET /api/notebook/trash")).data;
  assert.deepEqual(trash.notes.map((n) => [n.title, n.folderName, n.start]), [["Plan", "Work", "The plan"]]);
  assert.equal((await ask("me", "GET /api/notebook")).data.notes.some((n) => n.id === id(51)), false);
  // the folder goes too: Other moves to the top, and comes back with it
  await ask("me", "POST /api/notebook/folder/delete", { id: f });
  trash = (await ask("me", "GET /api/notebook/trash")).data;
  assert.deepEqual(trash.folders.map((x) => [x.name, x.notes]), [["Work", 1]]);
  assert.equal((await ask("me", "POST /api/notebook/trash/restore", { id: f, kind: "folder" })).status, 200);
  assert.equal((await ask("me", "POST /api/notebook/trash/restore", { id: id(51), kind: "note" })).status, 200);
  const back = (await ask("me", "POST /api/notebook/read", { ids: [id(51), id(52)] })).data.notes;
  assert.deepEqual(back.map((n) => [n.title, n.folder, n.body]), [["Plan", f, "The plan"], ["Other", f, "Hello"]]);
  // 30 days on, a deleted note is gone for good (and someone else never sees it)
  await ask("me", "POST /api/notebook/delete", { id: id(52), base: (await ask("me", "GET /api/notebook")).data.notes.find((n) => n.id === id(52)).rev });
  assert.equal((await ask("you", "GET /api/notebook/trash")).data.notes.length, 0);
  t += 31 * 86_400_000;
  n.tidy(); // (every six hours)
  assert.equal((await ask("me", "GET /api/notebook/trash")).data.notes.length, 0);
  assert.equal(fs.existsSync(path.join(dir, "notebook", "me", "t", id(52) + ".md")), false);
  // empty: everything at once
  await ask("me", "POST /api/notebook/delete", { id: id(53), base: 1 });
  await ask("me", "POST /api/notebook/trash/empty", { all: true });
  assert.equal((await ask("me", "GET /api/notebook/trash")).data.notes.length, 0);
});
