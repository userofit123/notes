// A save on the server is kept whole or not at all (server/notebook.js commit): stopped at any step, a disk that is full at
// any step, a list or a note's file that went missing. What a device was told is saved is there after a restart.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { Readable } from "node:stream";
import { createNotebook, KEEP_DELETED, SESSION, VERSION_AGE } from "../server/notebook.js";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const DAY = 86_400_000;
const mkdir = () => fs.mkdtempSync(path.join(os.tmpdir(), "notes-whole-"));
function open(dir, clock = { t: 1_800_000_000_000 }) {
  const n = createNotebook(dir, { now: () => clock.t });
  const ask = async (route, body, query = "") => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))]), { user: { id: "me" }, headers: {} });
    let out;
    await n[route](req, {}, new URL("http://x/" + query), (r, status, data) => { out = { status, data }; });
    return out;
  };
  const put = (note, base, more = {}) => ask("PUT /api/notebook/note", { note: { type: "plain", folder: null, at: clock.t, title: "", ...note }, base, ...more });
  return { n, ask, put, clock, me: path.join(dir, "notebook", "me") };
}
// everything a device could be told, in one piece
async function all(s) {
  const top = (await s.ask("GET /api/notebook")).data, ids = top.notes.map((n) => n.id).sort();
  const trash = (await s.ask("GET /api/notebook/trash")).data;
  const read = (await s.ask("POST /api/notebook/read", { ids })).data;
  assert.equal(read.unreadable, undefined, "every note in the list can be read");
  const out = { folders: top.folders, settings: top.settings, notes: read.notes.sort((a, b) => (a.id < b.id ? -1 : 1)), trash, versions: {} };
  for (const t of trash.notes) { const r = await s.ask("GET /api/notebook/trash/note", undefined, "?id=" + t.id); assert.equal(r.status, 200, "a deleted note's text is there"); t.body = r.data.body || r.data.cipher; }
  for (const i of [...ids, ...trash.notes.map((t) => t.id)]) {
    const l = (await s.ask("GET /api/notebook/versions", undefined, "?id=" + i)).data.versions;
    out.versions[i] = await Promise.all(l.map(async (v) => { const r = await s.ask("GET /api/notebook/version", undefined, `?id=${i}&at=${v.at}`); assert.equal(r.status, 200, "a version's text is there"); return { ...v, body: r.data.body }; }));
  }
  return JSON.parse(JSON.stringify(out));
}
const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(200, 7)]);
// (encrypted notes need a Notes password on the server)
const VAULT = { vault: { salt: "c2FsdA==", iter: 600_000, key: "a2V5", recovery: "cmVj", check: "Y2hlY2s=" } };
const steps = [
  (s) => s.ask("PUT /api/notebook/folder", { id: id(50), name: "Work" }),
  (s) => s.put({ id: id(1), title: "One", body: "first words", folder: id(50) }, 0),
  (s) => s.put({ id: id(1), title: "One", body: "first words and more", folder: id(50) }, 1),
  (s) => s.ask("POST /api/notebook/picture", png, "?id=" + id(70)),
  (s) => s.put({ id: id(2), title: "Two", body: `a picture note-image:${id(70)}` }, 0),
  (s) => s.ask("PUT /api/notebook/vault", VAULT),
  (s) => s.ask("POST /api/notebook/version/seal", { id: id(1), at: 1_800_000_000_000 + SESSION * 4, body: "SEALED" }),
  (s) => s.put({ id: id(1), title: "", body: "CIPHER", enc: 1, folder: id(50) }, 2),
  (s) => s.ask("POST /api/notebook/delete", { id: id(2), base: 1 }),
  (s) => s.ask("POST /api/notebook/trash/restore", { id: id(2), kind: "note" }),
  (s) => s.ask("POST /api/notebook/delete", { id: id(2), base: 2 }),
  (s) => s.ask("POST /api/notebook/trash/seal", { id: id(2), body: "CIPHER2" }),
  (s) => s.ask("POST /api/notebook/folder/delete", { id: id(50) }),
  (s) => s.ask("POST /api/notebook/trash/restore", { id: id(50), kind: "folder" }),
  (s) => s.put({ id: id(2), title: "Two", body: "brought back" }, 0),
  (s) => s.ask("PUT /api/notebook/settings", { settings: { sort: "name" } }),
  (s) => s.ask("POST /api/notebook/delete", { id: id(1), base: 5 }),
  (s) => s.ask("POST /api/notebook/trash/empty", { all: true }),
];
// fs with a hand on it: the k-th change to the disk fails (once), or that one and every one after it (the server was stopped)
const CHANGES = ["writeFileSync", "renameSync", "rmSync", "linkSync", "mkdirSync", "fsyncSync", "copyFileSync"];
async function withDisk({ at, stop }, fn) {
  const real = Object.fromEntries(CHANGES.map((k) => [k, fs[k]]));
  let n = 0;
  for (const k of CHANGES) fs[k] = (...a) => {
    if (n++ === at || (stop && n > at)) {
      if (k === "writeFileSync" && n - 1 === at) real[k](a[0], a[1].slice(0, a[1].length >> 1)); // half of it got there
      throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
    }
    return real[k](...a);
  };
  try { await fn(); } catch { /* said no */ } finally { Object.assign(fs, real); }
  return n > at;
}
for (const stop of [true, false]) {
  test(stop ? "stopped at any step of any change, then started again: all of the change is there, or none of it" : "a disk that is full at any step: what was said to be saved is on the disk, and trying again works", async () => {
    const ref = open(mkdir()), seen = [await all(ref)];
    for (const step of steps) { ref.clock.t += SESSION * 2; const r = await step(ref); assert.equal(r.status, 200, `${step}: ${JSON.stringify(r)}`); seen.push(await all(ref)); }
    let tried = 0;
    const before = mkdir();
    for (let i = 0; i < steps.length; i++) {
      for (let at = 0; ; at++) {
        const dir = mkdir(), t = 1_800_000_000_000 + SESSION * 2 * (i + 1);
        fs.cpSync(before, dir, { recursive: true });
        const s = open(dir, { t });
        await s.ask("GET /api/notebook");
        let r = null;
        const hit = await withDisk({ at, stop }, async () => { r = await steps[i](s); });
        const now = await all(open(dir, { t })), where = `change ${i + 1}, disk step ${at}`;
        if (r?.status === 200) assert.deepEqual(now, seen[i + 1], `${where}: said to be saved, and it is`);
        else assert.ok([seen[i], seen[i + 1]].some((x) => JSON.stringify(x) === JSON.stringify(now)), `${where}: whole or not at all`);
        if (!stop) {
          assert.deepEqual(await all(s), now, `${where}: the running server says what the disk has`);
          await steps[i](s);
          assert.deepEqual(await all(open(dir, { t })), seen[i + 1], `${where}: tried again`);
        }
        fs.rmSync(dir, { recursive: true, force: true });
        if (!hit) break;
        tried++;
      }
      const s = open(before, { t: 1_800_000_000_000 + SESSION * 2 * (i + 1) });
      await steps[i](s);
    }
    assert.ok(tried > 100, `${tried} places`);
  });
}

test("a real limit in the middle of a file: an error, the old words stay, nothing is left behind", { skip: process.platform === "win32" }, () => {
  const dir = mkdir(), f = path.join(dir, "x");
  fs.writeFileSync(f, "old");
  const mod = JSON.stringify(path.resolve(import.meta.dirname, "../server/write.js"));
  const r = spawnSync("bash", ["-c", `trap "" XFSZ; ulimit -f 20; exec "$0" --input-type=module -e "$1"`, process.execPath, `const { writeSafe } = await import(${mod}); try { writeSafe(${JSON.stringify(f)}, "a".repeat(60_000)); console.log("saved"); } catch (e) { console.log(e.code); }`], { encoding: "utf8" });
  assert.equal(r.stdout.trim(), "EFBIG", r.stderr);
  assert.equal(fs.readFileSync(f, "utf8"), "old");
  assert.deepEqual(fs.readdirSync(dir), ["x"]);
});

test("the list is missing: the copy beside it is used; with no copy, notes without a list are an error, never none", async () => {
  const dir = mkdir(), s = open(dir);
  await s.put({ id: id(1), title: "a", body: "one" }, 0); await s.put({ id: id(2), title: "b", body: "two" }, 0); await s.put({ id: id(2), title: "b", body: "two!" }, 1);
  const f = path.join(s.me, "index.json");
  fs.rmSync(f);
  const again = open(dir);
  assert.equal((await again.ask("GET /api/notebook")).data.notes.length, 2);
  await again.put({ id: id(3), title: "c", body: "three" }, 0);
  assert.equal((await open(dir).ask("GET /api/notebook")).data.notes.length, 3);
  for (const bad of [null, "null", "{}", "", "[]"]) {
    fs.rmSync(f, { force: true }); fs.rmSync(f + ".bak", { force: true });
    if (bad !== null) fs.writeFileSync(f, bad);
    await assert.rejects(open(dir).ask("GET /api/notebook"), undefined, `${bad}`);
    await assert.rejects(open(dir).put({ id: id(9), title: "x", body: "x" }, 0), undefined, `${bad}`);
    assert.equal(fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null, bad, "left as it was");
  }
  assert.equal(fs.readFileSync(path.join(s.me, "n", id(1) + ".md"), "utf8"), "one");
  assert.deepEqual((await open(mkdir()).ask("GET /api/notebook")).data.notes, [], "a new person has none, and that's no error");
});

test("a note whose file is missing is said to be unreadable, not sent as an empty one; a device that has it puts it back", async () => {
  const s = open(mkdir());
  await s.put({ id: id(1), title: "a", body: "one" }, 0); await s.put({ id: id(2), title: "b", body: "two" }, 0);
  fs.rmSync(path.join(s.me, "n", id(1) + ".md"));
  const r = (await s.ask("POST /api/notebook/read", { ids: [id(1), id(2)] })).data;
  assert.deepEqual(r.unreadable, [id(1)]); assert.deepEqual(r.notes.map((n) => n.body), ["two"]);
  assert.equal((await s.put({ id: id(1), title: "a", body: "one, from a device" }, 7)).status, 200);
  assert.equal((await s.ask("POST /api/notebook/read", { ids: [id(1)] })).data.notes[0].body, "one, from a device");
  await s.ask("POST /api/notebook/delete", { id: id(2), base: 1 });
  const late = await s.put({ id: id(2), title: "b", body: "two, late" }, 1);
  assert.deepEqual([late.status, late.data.note], [409, null], "deleted meanwhile: said so");
  fs.rmSync(path.join(s.me, "t", id(2) + ".md"));
  assert.equal((await s.ask("GET /api/notebook/trash/note", undefined, "?id=" + id(2))).status, 404);
  assert.equal((await s.ask("POST /api/notebook/trash/restore", { id: id(2), kind: "note" })).status, 503);
  assert.ok(!(await s.ask("GET /api/notebook")).data.notes.some((n) => n.id === id(2)));
});

test("an earlier version is kept by when it was made, not by when its words were written or what a device's clock says", async () => {
  const s = open(mkdir()), versions = async (i) => (await s.ask("GET /api/notebook/versions", undefined, "?id=" + id(i))).data.versions;
  await s.put({ id: id(1), title: "Old", body: "last year", at: s.clock.t - 200 * DAY }, 0);
  s.clock.t += DAY;
  await s.put({ id: id(1), title: "Old", body: "today" }, 1);
  s.n.tidy();
  assert.equal((await versions(1)).length, 1, "the note from last year is kept");
  s.clock.t += VERSION_AGE + DAY; s.n.tidy();
  assert.equal((await versions(1)).length, 0, "and goes half a year after it was made");
  // a device whose clock is 20 days behind, typing for a minute
  let rev = (await s.put({ id: id(2), title: "Slow", body: "the real first one", at: s.clock.t - 20 * DAY }, 0)).data.rev;
  s.clock.t += DAY;
  for (let i = 0; i < 60; i++) { s.clock.t += 1000; rev = (await s.put({ id: id(2), title: "Slow", body: "words " + i, at: s.clock.t - 20 * DAY }, rev)).data.rev; }
  assert.deepEqual((await versions(2)).length, 1);
  // pinned first, then written in: still a version
  s.clock.t += DAY; rev = (await s.put({ id: id(2), title: "Slow", body: "words 59", pinned: true }, rev)).data.rev;
  s.clock.t += 1000; await s.put({ id: id(2), title: "Slow", body: "new words", pinned: true }, rev);
  assert.equal((await versions(2)).length, 2);
});

test("a save doesn't look through the other notes' histories", async () => {
  const s = open(mkdir());
  for (let i = 1; i <= 300; i++) { await s.put({ id: id(i), title: "n", body: "a" }, 0); }
  s.clock.t += DAY;
  for (let i = 1; i <= 300; i++) await s.put({ id: id(i), title: "n", body: "b" }, 1);
  const real = { readFileSync: fs.readFileSync, readdirSync: fs.readdirSync };
  let reads = 0;
  for (const k of Object.keys(real)) fs[k] = (...a) => { reads++; return real[k](...a); };
  try { await s.put({ id: id(1), title: "n", body: "c" }, 2); } finally { Object.assign(fs, real); }
  assert.ok(reads <= 4, `${reads} reads`);
});

test("only a real id names a note or folder", async () => {
  const s = open(mkdir());
  await s.put({ id: id(1), title: "a", body: "one" }, 0);
  const was = await all(s);
  for (const odd of ["constructor", "toString", "__proto__", "hasOwnProperty", "", "../x", null, 5, {}, [id(1)], ["constructor"]]) {
    for (const [route, body] of [["PUT /api/notebook/note", { note: { id: odd, title: "x", body: "x" }, base: 0 }], ["PUT /api/notebook/folder", { id: odd, name: "x" }], ["POST /api/notebook/delete", { id: odd, base: 1 }],
      ["POST /api/notebook/folder/delete", { id: odd }], ["POST /api/notebook/trash/restore", { id: odd, kind: "folder" }], ["POST /api/notebook/trash/restore", { id: odd, kind: "note" }], ["POST /api/notebook/trash/seal", { id: odd, body: "x" }],
      ["POST /api/notebook/trash/empty", { id: odd, kind: "note" }], ["POST /api/notebook/trash/empty", { id: odd, kind: "folder" }], ["POST /api/notebook/version/seal", { id: odd, at: 1, body: "x" }], ["POST /api/notebook/read", { ids: [odd] }]]) {
      const r = await s.ask(route, body);
      if (/PUT|restore|seal/.test(route)) assert.ok(r.status >= 400 && r.status < 500, `${route} ${JSON.stringify(odd)}: ${r.status}`);
    }
    if (!Array.isArray(odd)) for (const g of ["versions", "version", "trash/note", "picture", "book"]) assert.ok((await s.ask("GET /api/notebook/" + g, undefined, "?at=1&id=" + encodeURIComponent(String(odd)))).status >= 400);
  }
  assert.deepEqual(await all(s), was);
  // one that an earlier version let in goes when the notebook is opened
  const f = path.join(s.me, "index.json"), db = JSON.parse(fs.readFileSync(f, "utf8"));
  db.folders.constructor = { parent: null }; db.notes.toString = { folder: null, rev: 1 };
  fs.writeFileSync(f, JSON.stringify(db));
  assert.deepEqual(await all(open(path.dirname(path.dirname(s.me)))), was);
});

test("the list is missing and the copy beside it is one save older: a note deleted or put back in that save still has its text", async () => {
  const dir = mkdir(), s = open(dir);
  await s.put({ id: id(1), title: "One", body: "words" }, 0);
  await s.ask("POST /api/notebook/delete", { id: id(1), base: 1 });
  fs.rmSync(path.join(s.me, "index.json"));
  const back = open(dir);
  assert.deepEqual((await all(back)).notes.map((n) => n.body), ["words"]);
  await back.ask("POST /api/notebook/delete", { id: id(1), base: 1 });
  await back.ask("POST /api/notebook/trash/restore", { id: id(1), kind: "note" });
  fs.rmSync(path.join(s.me, "index.json"));
  assert.deepEqual((await all(open(dir))).trash.notes.map((n) => n.body), ["words"]);
});

test("a deleted note written in on another device comes back, and the words it was deleted with are a version", async () => {
  const s = open(mkdir());
  await s.put({ id: id(1), title: "List", body: "milk" }, 0);
  await s.put({ id: id(1), title: "List", body: "milk eggs" }, 1);
  await s.ask("POST /api/notebook/delete", { id: id(1), base: 2 });
  assert.equal((await s.put({ id: id(1), title: "List", body: "milk bread" }, 0)).status, 200);
  const now = await all(s);
  assert.equal(now.notes[0].body, "milk bread"); assert.equal(now.trash.notes.length, 0);
  assert.ok(now.versions[id(1)].some((v) => v.body === "milk eggs"));
  // encrypted when it comes back: no readable version is left, as with any note (its count of changes goes on from before)
  await s.ask("POST /api/notebook/delete", { id: id(1), base: 3 });
  await s.ask("PUT /api/notebook/vault", VAULT); await s.put({ id: id(1), body: "CIPHER", enc: 1 }, 0);
  assert.deepEqual((await all(s)).versions[id(1)], []);
  assert.ok(!/List/.test(fs.readFileSync(path.join(s.me, "index.json.bak"), "utf8")));
});

test("a locked copy of a book stays when the same book, sent before it was locked, arrives after it", async () => {
  const s = open(mkdir()), plain = Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(100, 1)]), locked = Buffer.alloc(plain.length + 28, 2);
  let go; const wait = new Promise((r) => (go = r));
  const slow = Object.assign(Readable.from((async function* () { yield plain.subarray(0, 50); await wait; yield plain.subarray(50); })()), { user: { id: "me" }, headers: {} });
  let said; const first = s.n["POST /api/notebook/book"](slow, {}, new URL(`http://x/?id=${id(9)}&size=${plain.length}`), (r, status) => { said = status; });
  assert.equal((await s.ask("POST /api/notebook/book", locked, `?id=${id(9)}&size=${plain.length}&enc=1`)).status, 200);
  go(); await first;
  assert.equal(said, 200);
  assert.deepEqual(fs.readdirSync(path.join(s.me, "b")), [id(9)]);
  assert.ok(fs.readFileSync(path.join(s.me, "b", id(9))).equals(locked));
});

test("tidying keeps what was saved since, also for a sign-in name that isn't plain letters", async () => {
  for (const who of ["me", "anna b@home", "Zoë"]) {
    const dir = mkdir(), clock = { t: 1_800_000_000_000 }, n = createNotebook(dir, { now: () => clock.t });
    const ask = async (s, route, body, query = "") => { let out; await s[route](Object.assign(Readable.from(body === undefined ? [] : [Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))]), { user: { id: who }, headers: {} }), {}, new URL("http://x/" + query), (r, status, d) => { out = { status, data: d }; }); return out; };
    await ask(n, "POST /api/notebook/picture", png, "?id=" + id(70)); // (in no note: tidying has something to do)
    await ask(n, "PUT /api/notebook/note", { note: { id: id(1), title: "1", body: "one", type: "plain" }, base: 0 });
    n.tidy();
    await ask(n, "PUT /api/notebook/note", { note: { id: id(2), title: "2", body: "two", type: "plain" }, base: 0 });
    clock.t += 2 * DAY; n.tidy();
    for (const s of [n, createNotebook(dir, { now: () => clock.t })]) {
      assert.deepEqual((await ask(s, "GET /api/notebook")).data.notes.map((x) => x.id), [id(1), id(2)], who);
      assert.equal((await ask(s, "GET /api/notebook/picture", undefined, "?id=" + id(70))).status, 404, who);
    }
  }
});

test("after an upgrade, an earlier version goes by when it was made, though the older server only noted when its words were written", async () => {
  const clock = { t: Date.now() }, s = open(mkdir(), clock), dir = path.join(s.me, "v", id(1)), wrote = clock.t - 2 * VERSION_AGE;
  await s.put({ id: id(1), title: "Old", body: "now" }, 0);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "list.json"), JSON.stringify([{ at: wrote, title: "Old", type: "plain", size: 6, pictures: [] }]));
  fs.writeFileSync(path.join(dir, `${wrote}.md`), "before");
  const bodies = async () => (await all(s)).versions[id(1)].map((v) => v.body);
  s.n.tidy(); assert.deepEqual(await bodies(), ["before"]);
  clock.t += VERSION_AGE + DAY; s.n.tidy(); assert.deepEqual(await bodies(), []);
});

// (a file's own time is the real one: the clock given to the server starts there)
const later = (ms) => ({ t: Date.now() + ms });
async function leftovers(dir) {
  const clock = later(0), s = open(dir, clock), v = path.join(s.me, "v", id(1));
  await s.put({ id: id(1), title: "a", body: "one" }, 0); clock.t += SESSION * 2; await s.put({ id: id(1), title: "a", body: "two" }, 1);
  await s.put({ id: id(2), title: "b", body: "gone" }, 0); await s.ask("POST /api/notebook/delete", { id: id(2), base: 1 });
  const named = fs.readdirSync(v), stray = [path.join(v, "123.md"), path.join(s.me, "t", id(9) + ".md"), path.join(s.me, "t", id(1) + ".md")];
  for (const f of stray) fs.writeFileSync(f, "readable words");
  return { stray, kept: [...named.map((f) => path.join(v, f)), path.join(s.me, "t", id(2) + ".md"), path.join(s.me, "n", id(1) + ".md")] };
}
test("a version or deleted text no list names goes when tidying, once it's an hour old", async () => {
  const dir = mkdir(), { stray, kept } = await leftovers(dir);
  const at = (ms) => { const s = open(dir, later(ms)); s.n.tidy(); };
  at(50 * 60_000); assert.ok(stray.every((f) => fs.existsSync(f)), "not within the hour");
  const list = path.join(path.dirname(stray[0]), "list.json"), was = fs.readFileSync(list);
  fs.writeFileSync(list, "{half"); at(2 * 3_600_000);
  assert.ok(fs.existsSync(stray[0]), "a list that can't be read says nothing"); fs.writeFileSync(list, was);
  at(2 * 3_600_000);
  assert.deepEqual(stray.filter((f) => fs.existsSync(f)), [stray[1]], "one of a note the list doesn't know waits 30 days"); assert.deepEqual(kept.filter((f) => !fs.existsSync(f)), []);
  at(KEEP_DELETED + DAY); assert.ok(!fs.existsSync(stray[1]));
});
test("a history whose list is missing or damaged keeps every version, also after the next save and tidying", async () => {
  const locked = Buffer.alloc(90, 7).toString("base64");
  for (const bad of [null, "", "{half", "null", "{}"]) {
    const clock = later(0), dir = mkdir(), s = open(dir, clock), list = path.join(s.me, "v", id(1), "list.json");
    for (let i = 0; i < 5; i++) { assert.equal((await s.put({ id: id(1), title: "Diary", body: `words ${i}` }, i)).status, 200); clock.t += SESSION * 2; }
    const at = (await all(s)).versions[id(1)].map((v) => v.at); assert.equal(at.length, 4);
    if (bad === null) fs.rmSync(list); else fs.writeFileSync(list, bad);
    clock.t += DAY; s.n.tidy();
    const found = (await all(s)).versions[id(1)];
    assert.deepEqual(found.map((v) => [v.at, v.title, v.enc, v.body]), at.map((t, i) => [t, "Diary", 0, `words ${3 - i}`]), `${bad}`);
    await s.put({ id: id(1), title: "Diary", body: "new" }, 5); clock.t += DAY; s.n.tidy();
    assert.deepEqual((await all(open(dir, clock))).versions[id(1)].map((v) => v.body), ["words 4", "words 3", "words 2", "words 1", "words 0"], `${bad}`);
    // one locked on a device is known as that, and the readable ones still go when the note is locked
    fs.writeFileSync(path.join(path.dirname(list), `${at[0]}.md`), locked); fs.rmSync(list);
    await s.ask("PUT /api/notebook/vault", VAULT); await s.put({ id: id(1), body: locked, enc: 1 }, 6);
    assert.deepEqual((await all(s)).versions[id(1)].map((v) => [v.enc, v.body]), [[1, locked]]);
    assert.deepEqual(fs.readdirSync(path.dirname(list)).sort(), [`${at[0]}.md`, "list.json"].sort());
  }
});
test("one long word or a checksum in an earlier version isn't taken for locked when its list is made again", async () => {
  for (const words of ["a".repeat(60), "HA".repeat(40), "0123456789abcdef".repeat(4), "Aa".repeat(30) + "a"]) {
    const clock = later(0), s = open(mkdir(), clock);
    await s.put({ id: id(1), title: "Odd", body: words }, 0); clock.t += SESSION * 2; await s.put({ id: id(1), title: "Odd", body: "now" }, 1);
    fs.rmSync(path.join(s.me, "v", id(1), "list.json"));
    assert.deepEqual((await all(s)).versions[id(1)].map((v) => [v.title, v.enc, v.body]), [["Odd", 0, words]]);
  }
});
test("an older list put back from a backup: notes made, deleted or put back since keep their text for 30 days", async () => {
  const clock = later(0), dir = mkdir(), s = open(dir, clock), f = path.join(s.me, "index.json");
  await s.put({ id: id(1), title: "a", body: "one" }, 0); await s.ask("POST /api/notebook/delete", { id: id(1), base: 1 });
  const backup = fs.readFileSync(f);
  clock.t += 20 * DAY; await s.ask("POST /api/notebook/trash/restore", { id: id(1), kind: "note" });
  await s.put({ id: id(2), title: "b", body: "two" }, 0); clock.t += SESSION * 2; await s.put({ id: id(2), title: "b", body: "two, more" }, 1);
  await s.ask("POST /api/notebook/delete", { id: id(2), base: 2 });
  clock.t = Date.now() + 31 * DAY; fs.writeFileSync(f, backup);
  // (the files' own times are the real ones: as if they were written the day the list was put back)
  const real = fs.statSync, day = clock.t; fs.statSync = (...a) => { const r = real(...a); if (r) { r.mtimeMs = day; r.ctimeMs = day; } return r; };
  const t = (i) => path.join(s.me, "t", id(i) + ".md");
  try {
    clock.t += DAY; open(dir, clock).n.tidy(); open(dir, clock).n.tidy();
    assert.equal(fs.readFileSync(t(2), "utf8"), "two, more"); assert.equal(fs.readdirSync(path.join(s.me, "v", id(2))).length, 2);
    assert.equal(fs.readFileSync(t(1), "utf8"), "one"); assert.deepEqual((await all(open(dir, clock))).trash.notes.map((n) => n.body), ["one"]);
    clock.t += KEEP_DELETED + DAY; const again = open(dir, clock); again.n.tidy(); again.n.tidy();
    assert.ok(![t(1), t(2), path.join(s.me, "v", id(2))].some((x) => fs.existsSync(x)), "and then they go");
  } finally { fs.statSync = real; }
});
test("after a start from the copy of the list nothing unnamed is removed, nor after the next start", async () => {
  const dir = mkdir(), { stray } = await leftovers(dir);
  fs.rmSync(path.join(dir, "notebook", "me", "index.json"));
  const s = open(dir, later(2 * 3_600_000)); await s.put({ id: id(3), title: "c", body: "x" }, 0); s.n.tidy();
  open(dir, later(3 * 3_600_000)).n.tidy();
  // (the deleted one's own text may be back with the notes: the copy of the list is from before)
  assert.ok(fs.existsSync(stray[0]) && fs.existsSync(stray[1]));
});
test("a version made while the server's clock stood at 1970 stays once the clock is right", async () => {
  const dir = mkdir(), clock = later(0), s = open(dir, clock);
  await s.put({ id: id(1), title: "a", body: "one" }, 0); const t = clock.t;
  clock.t = 5_000; await s.put({ id: id(1), title: "a", body: "two", at: t }, 1, { keep: true });
  clock.t = t + DAY; s.n.tidy();
  assert.equal((await s.ask("GET /api/notebook/versions", undefined, "?id=" + id(1))).data.versions.length, 1);
  clock.t = t + VERSION_AGE + DAY; s.n.tidy();
  assert.equal((await s.ask("GET /api/notebook/versions", undefined, "?id=" + id(1))).data.versions.length, 0);
});
test("with a full disk Recently deleted can still be emptied", async () => {
  for (const inTheWay of ["t/" + id(1) + ".md", "index.json.bak"]) {
    const dir = mkdir(), s = open(dir);
    await s.put({ id: id(1), title: "a", body: "one" }, 0); await s.put({ id: id(2), title: "b", body: "stays" }, 0); await s.ask("POST /api/notebook/delete", { id: id(1), base: 1 });
    const real = fs.writeFileSync, f = path.join(s.me, inTheWay);
    assert.ok(fs.existsSync(f));
    fs.writeFileSync = (...a) => { if (fs.existsSync(f)) throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" }); return real(...a); };
    try {
      await assert.rejects(s.put({ id: id(3), title: "c", body: "no room" }, 0), { code: "ENOSPC" });
      assert.equal((await s.ask("POST /api/notebook/trash/empty", { all: true })).status, 200);
    } finally { fs.writeFileSync = real; }
    const again = open(dir);
    assert.equal((await again.ask("GET /api/notebook/trash")).data.notes.length, 0); assert.ok(!fs.existsSync(path.join(s.me, "t", id(1) + ".md")));
    assert.deepEqual((await again.ask("GET /api/notebook")).data.notes.map((n) => n.id), [id(2)]);
  }
});
