// What is locked or encrypted can be opened with its password on every device, whatever is moved, deleted, renamed or
// changed, and wherever it stops halfway.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { world, DAY } from "./lib-devices.js";

const words = (d, id) => d.run((D, id) => { const n = D.S.noteById(id); return n && { title: n.title, body: n.body, sealed: !!n.sealed, shut: D.S.isShut(n), dirty: !!n.dirty }; }, id);
const write = (d, folder, body, more = {}) => d.run(async (D, a) => { const id = D.S.newNote({ folder: a.folder, type: "plain" }); D.S.editNote(id, { title: a.title ?? "A note", body: a.body }); await D.L.settle(320); return id; }, { folder, body, ...more });
const edit = (d, id, body) => d.run(async (D, a) => { D.S.editNote(a.id, { body: a.body }); await D.L.settle(320); }, { id, body });
const folder = (d, name, parent = null) => d.run((D, a) => D.S.saveFolder(a.name, undefined, { parent: a.parent }), { name, parent });
// (a new password needs 8 characters: a shorter one here would lock nothing)
const lock = async (d, id, value, pws) => { const done = await d.run((D, a) => D.withPasswords(a.pws, () => D.Lk.setLock(D.S.notebook.folders.find((f) => f.id === a.id) ?? D.S.noteById(a.id), D.S.noteById(a.id) ? "note" : "folder", a.value)), { id, value, pws }); assert.ok(done || d.stopped || d.stopAt === null && done === undefined, "locked"); };
const sync = (d, n = 3) => d.run((D, n) => D.sync(n), n);
const unlock = (d, pws) => d.run((D, p) => D.unlockAll(p), pws);
const password = (d, pw, all = true) => d.run((D, a) => D.withPasswords([a.pw], () => D.Lk.setUpPassword(), a.all), { pw, all });
const relock = (d) => d.run((D) => { D.V.relockAll(); return D.L.settle(60); });
const readable = (w, text) => w.files().filter(([, s]) => s.includes(text)).map(([f]) => f);

for (const alone of [true, false]) {
  const where = alone ? "without a server" : "with a server";
  test(`a note moved into a shut folder keeps its words (${where})`, async (t) => {
    const w = world(t), a = await w.device({ alone });
    const f = await folder(a, "Shut"), id = await write(a, null, "words that stay");
    await lock(a, f, "own", ["folder pw"]); if (!alone) await sync(a);
    await relock(a);
    await a.run(async (D, x) => { D.S.editNote(x.id, { folder: x.f }, { touch: false }); await D.L.settle(320); }, { id, f });
    const other = await write(a, null, "written later");
    if (!alone) await sync(a);
    await a.restart();
    await unlock(a, ["folder pw"]); if (!alone) await sync(a);
    assert.equal((await words(a, id)).body, "words that stay");
    const kept = JSON.stringify(await a.run((D) => D.L.idbDump().then((x) => Object.values(x)[0].notes)));
    assert.ok(!kept.includes("words that stay"), "locked on this device once the password was given");
    if (!alone) {
      const b = await w.device(); await sync(b); await unlock(b, ["folder pw"]);
      assert.equal((await words(b, id)).body, "words that stay"); assert.equal((await words(b, other)).body, "written later");
    }
  });
  test(`a locked folder deleted, or a subfolder taken out of it: its notes still open (${where})`, async (t) => {
    const w = world(t), a = await w.device({ alone });
    const f = await folder(a, "Shut"), sub = await folder(a, "Inside", f);
    const one = await write(a, f, "first secret"), two = await write(a, sub, "second secret");
    await lock(a, f, "own", ["folder pw"]); if (!alone) await sync(a);
    await relock(a);
    await a.run((D, x) => { D.S.saveFolder(null, x.sub, { parent: null }); D.S.deleteFolder(x.f); return D.L.settle(200); }, { f, sub });
    if (!alone) await sync(a);
    w.later(40 * DAY); if (!alone) w.server.tidy();
    await a.restart(); if (!alone) await sync(a);
    assert.equal((await words(a, one)).sealed, true);
    await unlock(a, ["folder pw"]);
    assert.equal((await words(a, one)).body, "first secret"); assert.equal((await words(a, two)).body, "second secret");
    if (!alone) { const b = await w.device(); await sync(b); await unlock(b, ["folder pw"]); assert.equal((await words(b, one)).body, "first secret"); assert.equal((await words(b, two)).body, "second secret"); }
  });
}
test("a locked folder deleted while it's open: its notes go to the server as they are kept now", async (t) => {
  const w = world(t), a = await w.device(), f = await folder(a, "Shut"), id = await write(a, f, "open again");
  await lock(a, f, "own", ["folder pw"]); await sync(a);
  await a.run((D, f) => D.S.deleteFolder(f), f); await sync(a);
  assert.equal(await a.run((D) => D.S.notebook.state), "saved");
  const b = await w.device(); await sync(b);
  assert.equal((await words(b, id)).body, "open again");
});
test("words typed just before locking are kept, and no readable copy stays in memory", async (t) => {
  for (const alone of [true, false]) {
    const w = world(t), a = await w.device({ alone }), f = await folder(a, "Shut"), id = await write(a, f, "first");
    await lock(a, f, "own", ["folder pw"]); if (!alone) await sync(a);
    await a.run((D, id) => { D.S.editNote(id, { body: "first and the last words" }); D.V.relockAll(); return D.L.settle(100); }, id);
    if (!alone) await sync(a);
    assert.ok(!(await a.run((D, id) => JSON.stringify(D.S.notebook.notes.find((n) => n.id === id)), id)).includes("last words"));
    await a.restart(); await unlock(a, ["folder pw"]);
    assert.equal((await words(a, id)).body, "first and the last words");
  }
});
test("pictures follow their note's lock: readable, encrypted, with a password of its own, and back", async (t) => {
  const w = world(t), a = await w.device(), f = await folder(a, "Trip");
  await password(a, "notes pw", false);
  const pic = await a.run(async (D) => (await D.S.addPicture(new File([D.PNG], "dot.png", { type: "image/png" }))).slice(11));
  const id = await write(a, f, `![dot](note-image:${pic})`);
  await sync(a);
  const seen = async (pws) => { const b = await w.device(); await sync(b); await unlock(b, pws); const n = await b.run(async (D, p) => (await D.S.pictureBlob(p))?.size ?? 0, pic); await b.stop(); return n; };
  const encrypt = (v) => a.run(async (D, x) => { D.S.saveFolder(null, x.f, { set: { encrypt: x.v } }); D.S.relocked((n) => n.folder === x.f); await D.sync(3); }, { f, v });
  const all = ["notes pw", "folder pw"];
  assert.equal(await seen(all), 69, "readable");
  await encrypt(true); assert.equal(await seen(all), 69, "encrypted");
  await encrypt(false); assert.equal(await seen([]), 69, "readable again");
  await encrypt(true); await lock(a, f, "own", ["folder pw"]); await sync(a); assert.equal(await seen(["folder pw"]), 69, "a password of its own");
  await lock(a, f, null, ["folder pw"]); await sync(a); assert.equal(await seen(["notes pw"]), 69, "encrypted once more");
  await a.run((D) => D.withPasswords(["notes pw"], () => D.Lk.turnOffPassword())); await a.stop();
  assert.equal(await seen([]), 69, "the Notes password turned off");
  assert.ok(id);
});
test("a folder renamed offline on another device keeps the password it got meanwhile", async (t) => {
  const w = world(t), a = await w.device(), f = await folder(a, "Diary"), id = await write(a, f, "dear diary"); await sync(a);
  const b = await w.device(); await sync(b);
  await b.run((D) => { D.L.net.down = true; });
  await lock(a, f, "own", ["folder pw"]); await sync(a);
  await b.run(async (D, f) => { D.S.saveFolder("Journal", f); await D.L.settle(200); D.L.net.down = false; await D.sync(3); }, f);
  await sync(a);
  for (const d of [a, b]) {
    const x = await d.run((D, f) => { const g = D.S.notebook.folders.find((y) => y.id === f); return { name: g.name, lock: g.set.lock, rec: !!g.lock }; }, f);
    assert.deepEqual(x, { name: "Journal", lock: "own", rec: true });
  }
  await a.restart(); await unlock(a, ["folder pw"]);
  assert.equal((await words(a, id)).body, "dear diary");
});
test("an app that doesn't say what it changed in a folder never takes its lock off", async (t) => {
  const w = world(t), a = await w.device(), f = await folder(a, "Diary"); await sync(a);
  await lock(a, f, "own", ["folder pw"]); await sync(a);
  await w.ask("PUT", "/api/notebook/folder", JSON.stringify({ id: f, name: "Journal", parent: null, set: {}, lock: null }));
  const got = JSON.parse((await w.ask("GET", "/api/notebook")).body).folders[0];
  assert.equal(got.name, "Journal"); assert.equal(got.set.lock, "own"); assert.ok(got.lock);
});
test("a note locked on one device and written in on another stays locked", async (t) => {
  const w = world(t), a = await w.device(); await password(a, "notes pw", false);
  const id = await write(a, null, "one"); await sync(a);
  const b = await w.device(); await sync(b); await unlock(b, ["notes pw"]);
  await b.run((D) => { D.L.net.down = true; }); await edit(b, id, "one and two");
  await lock(a, id, "app", ["notes pw"]); await sync(a);
  await b.run(async (D) => { D.L.net.down = false; await D.sync(3); }); await sync(a);
  assert.equal(await a.run((D, id) => D.S.noteById(id).set.lock, id), "app");
  assert.equal((await words(a, id)).body, "one and two");
  assert.deepEqual(readable(w, "one and two"), []);
});
test("a note that waits for its password doesn't hold up the others", async (t) => {
  const w = world(t), a = await w.device(), id = await write(a, null, "one"); await sync(a);
  const b = await w.device(); await sync(b);
  await b.run((D) => { D.L.net.down = true; }); await edit(b, id, "one and two"); const other = await write(b, null, "another note");
  await lock(a, id, "own", ["note pw 1"]); await sync(a);
  await b.run(async (D) => { D.L.net.down = false; await D.sync(3); }); await sync(a);
  assert.equal((await words(a, other))?.body, "another note");
  assert.ok((await b.run((D) => D.S.toasts.map((x) => x.title))).some((x) => /waits for its password/.test(x)));
  await unlock(b, ["note pw 1"]);
  await b.run((D) => { const x = D.S.toasts.find((y) => /waits/.test(y.title)); return D.withPasswords(["note pw 1"], () => x.action.run()); });
  await sync(b); await sync(a);
  assert.equal((await words(a, id)).body, "one and two");
});
test("the Notes password turned off: deleted notes and earlier versions open on a new device, wherever it stopped", async (t) => {
  for (const k of [0, 1, 2, 4, 7, 11, 16, 22]) {
    const w = world(t), a = await w.device(); await password(a, "notes pw");
    const id = await write(a, null, "first sitting"), gone = await write(a, null, "deleted words"); await sync(a);
    w.later(20 * 60_000); await edit(a, id, "second sitting"); await sync(a);
    await a.run((D, g) => D.S.deleteNote(g), gone); await sync(a);
    a.stopAt = k ? { in: k, applied: k % 2 === 0 } : null;
    await a.run((D) => D.withPasswords(["notes pw"], () => D.Lk.turnOffPassword()));
    if (a.stopped) { await a.restart(); await unlock(a, ["notes pw"]); await sync(a, 8); }
    assert.equal(await a.run((D) => D.S.notebook.vault), null, `stopped at ${k}`);
    await a.stop();
    const b = await w.device(); await sync(b);
    assert.equal((await words(b, id)).body, "second sitting");
    const got = await b.run(async (D, x) => { const n = D.S.noteById(x.id), v = (await D.S.versionList(n))[0]; const t0 = (await D.S.trashList()).notes[0]; await D.S.restoreTrash({ ...t0, kind: "note" }); return { v: (await D.S.versionOf(n, v.at)).body, back: D.S.noteById(x.gone)?.body }; }, { id, gone });
    assert.deepEqual(got, { v: "first sitting", back: "deleted words" }, `stopped at ${k}`);
    await b.stop();
  }
});
test("a note with earlier versions gets a password of its own: it's sent, and its versions are locked with it", async (t) => {
  const w = world(t), a = await w.device(), id = await write(a, null, "first sitting"); await sync(a);
  w.later(20 * 60_000); await edit(a, id, "second sitting"); await sync(a);
  await lock(a, id, "own", ["note pw 1"]); await sync(a, 2);
  assert.equal(await a.run((D) => D.S.notebook.state), "saved");
  assert.deepEqual([...readable(w, "first sitting"), ...readable(w, "second sitting")], []);
  const b = await w.device(); await sync(b); await unlock(b, ["note pw 1"]);
  assert.equal(await b.run(async (D, id) => { const n = D.S.noteById(id), v = (await D.S.versionList(n))[0]; return (await D.S.versionOf(n, v.at)).body; }, id), "first sitting");
});
test("a folder's password changed, then taken off: versions and deleted notes still open", async (t) => {
  const w = world(t), a = await w.device(), f = await folder(a, "Shut"), id = await write(a, f, "first sitting"), gone = await write(a, f, "deleted words");
  await lock(a, f, "own", ["first pw"]); await sync(a);
  w.later(20 * 60_000); await edit(a, id, "second sitting"); await sync(a);
  await a.run((D, g) => D.S.deleteNote(g), gone); await sync(a);
  const check = async (pws) => {
    const b = await w.device(); await sync(b); await unlock(b, pws);
    const got = await b.run(async (D, x) => { const n = D.S.noteById(x.id), v = (await D.S.versionList(n)).at(-1); return { now: n.body, v: (await D.S.versionOf(n, v.at)).body, bin: (await D.S.trashList()).notes.map((y) => y.start) }; }, { id });
    await b.stop();
    assert.deepEqual(got, { now: "second sitting", v: "first sitting", bin: ["deleted words"] });
  };
  await check(["first pw"]);
  // (stopped as soon as the folder's new password is on the server: the new one opens everything already)
  await a.run((D, x) => D.withPasswords(["first pw"], () => D.Lk.openLock(D.S.lockOf({ folder: x, set: {} }), "it")), f);
  await lock(a, f, "own", ["second pw"]);
  a.stopAt = { in: 2, applied: true }; await sync(a); if (!a.stopped) await a.stop();
  await check(["second pw"]);
  await a.restart(); await unlock(a, ["second pw"]); await sync(a, 4); await check(["second pw"]);
  await lock(a, f, null, ["second pw"]); await sync(a, 4); await check([]);
});
test("a picture only an earlier version shows is kept without a server", async (t) => {
  const w = world(t), a = await w.device({ alone: true });
  const pic = await a.run(async (D) => (await D.S.addPicture(new File([D.PNG], "dot.png", { type: "image/png" }))).slice(11));
  const id = await write(a, null, `![dot](note-image:${pic})`);
  w.later(20 * 60_000); await edit(a, id, "no picture now");
  w.later(2 * DAY); await a.restart(); await a.run((D) => D.L.settle(150));
  assert.ok(await a.run(async (D, p) => (await D.S.pictureBlob(p))?.size, pic));
});
test("a locked note deleted before its last words were sent, and changed on another device: every word is still there", async (t) => {
  const w = world(t), a = await w.device(), id = await write(a, null, "one"); await lock(a, id, "own", ["note pw 1"]); await sync(a);
  const b = await w.device(); await sync(b); await unlock(b, ["note pw 1"]);
  await b.run((D) => { D.L.net.down = true; }); await edit(b, id, "one\nfrom b");
  await edit(a, id, "one\nfrom a"); await sync(a);
  b.stopAt = { in: 0, applied: false }; await b.restart(); // (shut again: only its locked copy is here)
  await b.run(async (D, id) => { D.S.deleteNote(id); await D.L.settle(50); }, id); await sync(b);
  await b.run((D) => D.unlockAll(["note pw 1"])); await b.run(async (D) => { for (const x of D.S.toasts.filter((y) => /waits/.test(y.title))) await D.withPasswords(["note pw 1"], () => x.action.run()); });
  await sync(b); await sync(a);
  const all = await b.run(async (D) => { let s = D.S.liveNotes().map((n) => n.body).join("\n"); for (const n of (await D.S.trashList()).notes) { let x = await D.S.trashNote(n); if (x.enc) { await D.withPasswords(["note pw 1"], () => D.Lk.openShut(x)); x = await D.S.trashNote(n); } s += `\n${x.body}`; } return s; });
  assert.match(all, /from a/); assert.match(all, /from b/);
});
test("a note deleted on one device and locked on another: the words it was deleted with are an earlier version, locked too", async (t) => {
  const w = world(t), a = await w.device(), id = await write(a, null, "one"); await sync(a);
  const b = await w.device(); await sync(b);
  await b.run((D) => { D.L.net.down = true; }); await lock(b, id, "own", ["note pw 1"]); await edit(b, id, "one\nfrom b");
  await edit(a, id, "one\nfrom a"); await a.run((D, id) => D.S.deleteNote(id), id); await sync(a);
  await b.run((D) => { D.L.net.down = false; }); await sync(b, 4);
  const old = await b.run(async (D, id) => { const n = D.S.noteById(id), out = []; for (const v of await D.S.versionList(n)) out.push((await D.S.versionOf(n, v.at)).body); return [n.body, ...out]; }, id);
  assert.equal(old[0], "one\nfrom b"); assert.ok(old.includes("one\nfrom a"));
  assert.deepEqual(readable(w, "from"), []);
});
test("the Notes password changed on two devices at once: one change holds, and everything opens with it", async (t) => {
  const w = world(t), a = await w.device(); await password(a, "notes pw"); const id = await write(a, null, "one"); await sync(a);
  const b = await w.device(); await sync(b); await unlock(b, ["notes pw"]);
  // (b has typed the password it has now when a's change arrives)
  await b.run(async (D) => { globalThis.going = D.Lk.changePassword(); await new Promise((r) => setTimeout(r, 20)); D.A.asking.input = "notes pw"; await D.A.submit(); });
  await a.run((D) => D.withPasswords(["pw of a", "notes pw"], () => D.Lk.changePassword())); await edit(a, id, "one\ntwo"); await sync(a);
  await sync(b); await b.run((D) => D.withPasswords(["pw of b"], () => globalThis.going)); await sync(b); await sync(a);
  const c = await w.device(); await sync(c); await unlock(c, ["pw of b", "pw of a"]);
  assert.equal((await words(c, id)).body, "one\ntwo");
});
test("a note deleted, back again with new words, and written in on a third device: every word is there", async (t) => {
  const w = world(t), a = await w.device(), id = await write(a, null, "one"); await sync(a);
  const b = await w.device(), c = await w.device(); await sync(b); await sync(c);
  for (const d of [b, c]) await d.run((D) => { D.L.net.down = true; });
  await edit(b, id, "one\nfrom b"); await edit(c, id, "one\nfrom c");
  await a.run((D, id) => D.S.deleteNote(id), id); await sync(a);
  for (const d of [b, c]) { await d.run((D) => { D.L.net.down = false; }); await sync(d); }
  await sync(a);
  const all = await a.run((D) => D.S.liveNotes().map((n) => n.body).join("\n"));
  assert.match(all, /from b/); assert.match(all, /from c/);
});
test("a locked note written in and deleted offline, and Notes opened again still locked: its last words are in Recently deleted", async (t) => {
  const w = world(t), a = await w.device(), id = await write(a, null, "one"); await lock(a, id, "own", ["note pw 1"]); await sync(a);
  await a.run((D) => { D.L.net.down = true; }); await edit(a, id, "one\ntwo");
  await a.run(async (D, id) => { D.S.deleteNote(id); await D.L.settle(320); }, id); await a.restart(); await sync(a);
  const b = await w.device(); await sync(b);
  const body = await b.run(async (D, id) => { let x = await D.S.trashNote({ id }); await D.withPasswords(["note pw 1"], () => D.Lk.openShut(x)); x = await D.S.trashNote({ id }); return x.body; }, id);
  assert.equal(body, "one\ntwo");
});
test("a folder's own password swapped for the Notes password on a device that hasn't typed that one: its notes still open", async (t) => {
  const w = world(t), a = await w.device(), f = await folder(a, "Shut"); await password(a, "notes pw", false); await sync(a);
  const b = await w.device(); await sync(b);
  await lock(b, f, "own", ["folder pw"]); const id = await write(b, f, "secret words"); await sync(b);
  await b.run((D) => { D.L.net.down = true; }); await edit(b, id, "secret words, more");
  await lock(b, f, "app", ["folder pw"]); await b.run((D) => { D.L.net.down = false; }); await sync(b);
  await unlock(b, ["notes pw", "folder pw"]); await sync(b);
  const c = await w.device(); await sync(c); await unlock(c, ["notes pw", "folder pw"]);
  assert.equal((await words(c, id)).body, "secret words, more");
});
test("a note deleted while its last words are on their way, and changed on another device: the words are still there", async (t) => {
  const w = world(t), a = await w.device(), id = await write(a, null, "one"); await sync(a);
  const b = await w.device(); await sync(b); await b.run((D) => { D.L.net.down = true; }); await edit(b, id, "one\nfrom b");
  await edit(a, id, "one\nfrom a"); await sync(a);
  // (deleted just as the answer comes)
  await b.run(async (D, id) => { D.L.net.down = false; const real = globalThis.fetch; globalThis.fetch = async (u, o) => { const r = await real(u, o); if (/notebook\/note$/.test(String(u)) && o?.method === "PUT") { globalThis.fetch = real; D.S.deleteNote(id); } return r; }; await D.sync(3); }, id);
  await sync(a);
  const all = await a.run(async (D) => { let s = D.S.liveNotes().map((n) => n.body).join("\n"); for (const n of (await D.S.trashList()).notes) s += `\n${(await D.S.trashNote(n)).body}`; return s; });
  assert.match(all, /from a/); assert.match(all, /from b/);
});

for (const sent of [true, false]) test(`Undo of deleting a folder puts a note still shut under its own password back in it, locked (deletion ${sent ? "already sent" : "not yet sent"})`, async (t) => {
  const w = world(t), a = await w.device(), f = await folder(a, "Trips"), id = await write(a, f, "my secret"), open = await write(a, f, "plain words");
  await lock(a, id, "own", ["note password"]); await sync(a); await relock(a);
  await a.run(async (D, x) => {
    const dirs = JSON.parse(JSON.stringify(D.S.notebook.folders.filter((y) => y.id === x.f))), was = x.ids.map((i) => ({ ...D.S.noteById(i) }));
    for (const i of x.ids) D.S.deleteNote(i);
    D.S.deleteFolder(x.f); if (x.sent) await D.sync(2);
    await D.S.reviveDeleted(dirs, was); await D.sync(3);
  }, { f, ids: [id, open], sent });
  const b = await w.device(); await sync(b);
  for (const d of [a, b]) {
    for (const i of [id, open]) assert.equal(await d.run((D, i) => D.S.noteById(i)?.folder, i), f);
    assert.equal((await words(d, id)).sealed, true);
    await unlock(d, ["note password"]); assert.equal((await words(d, id)).body, "my secret");
  }
});
test("a version from a list made again opens, though the note has had another kind of lock since", async (t) => {
  const w = world(t), a = await w.device();
  await password(a, "notes password"); const id = await write(a, null, "the first words"); await sync(a);
  w.later(3_600_000); await edit(a, id, "the second words"); await sync(a);
  const dir = path.join(w.data, "notebook", fs.readdirSync(path.join(w.data, "notebook"))[0], "v", id), locked = fs.readdirSync(dir).find((f) => f.endsWith(".md")), before = fs.readFileSync(path.join(dir, locked));
  await lock(a, id, "own", ["note password"]); await sync(a);
  // (one that was still locked as before, and its list is lost)
  fs.writeFileSync(path.join(dir, locked), before); fs.rmSync(path.join(dir, "list.json")); w.restartServer();
  const got = await a.run(async (D, id) => { const n = D.S.noteById(id), [v] = await D.S.versionList(n); return D.S.versionOf(n, v.at); }, id);
  assert.equal(got.body, "the first words");
});
