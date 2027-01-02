// Locks stay true wherever they're changed: the Notes password turned off or made new while another device is away, an
// update in between, Lock now without a connection, a deletion taken back, an earlier version put back. Nothing becomes
// unreadable for who has the password, and nothing readable for who hasn't.
import { test } from "node:test";
import assert from "node:assert/strict";
import { world, DAY, words, write, edit, folder, lock, sync, unlock, password, relock, readable, net, turnOff, index, said, keptReadable, beforeUpdate } from "./lib-devices.js";

const OLD = process.env.NOTES_OLD_APP;
const picture = (d) => d.run(async (D) => (await D.S.addPicture(new File([D.PNG], "dot.png", { type: "image/png" }))).slice(11));
const pictureSize = (d, id) => d.run(async (D, x) => { const p = D.S.noteById(x).body.match(/note-image:([0-9a-f-]{36})/)?.[1]; return (await D.S.pictureBlob(p).catch(() => null))?.size ?? 0; }, id);
const versions = (d, id) => d.run(async (D, x) => { const n = D.S.noteById(x), out = []; for (const v of await D.S.versionList(n)) { const o = await D.S.versionOf(n, v.at); out.push(o.shut ? "shut" : o.body); } return out; }, id);
const SITTING = 20 * 60_000;

// ---- the Notes password turned off while another device is away ----
for (const root of [undefined, ...(OLD ? [OLD] : [])]) test(`the Notes password turned off while another device writes offline: its words are readable everywhere${root ? " (an earlier app)" : ""}`, async (t) => {
  const w = world(t), a = await w.device(); await password(a, "notes pw"); const id = await write(a, null, "one"); await sync(a);
  const b = await w.device({ root }); await sync(b); await unlock(b, ["notes pw"]); await net(b, true);
  const made = await write(b, null, "written offline"); await edit(b, id, "one and two"); await folder(b, "Made offline");
  await turnOff(a, ["notes pw"]); assert.equal((await index(w)).vault, null);
  await net(b, false); await sync(b, 5);
  const c = await w.device(); await sync(c);
  assert.equal((await words(c, made)).body, "written offline"); assert.equal((await words(c, id)).body, "one and two");
  const f = (await index(w)).folders.find((x) => x.name === "Made offline"); assert.ok(f && !f.enc, "the folder's name too");
  if (!root) assert.ok((await said(b)).includes("The Notes password was turned off on another device"));
});
test("the Notes password turned off and a new one made while another device is away: its words open with the new one", async (t) => {
  const w = world(t), a = await w.device(); await password(a, "notes pw"); await sync(a);
  const b = await w.device(); await sync(b); await unlock(b, ["notes pw"]); await net(b, true); const id = await write(b, null, "weeks old words");
  await turnOff(a, ["notes pw"]); await password(a, "other pw"); await sync(a); w.later(40 * DAY);
  await net(b, false); await b.restart(); await sync(b, 4); await unlock(b, ["other pw", "notes pw"]); await sync(b, 4);
  const c = await w.device(); await sync(c); await unlock(c, ["other pw"]);
  assert.equal((await words(c, id)).body, "weeks old words");
});
test("without a Notes password the server takes nothing encrypted with it, and keeps the record of the last one", async (t) => {
  const w = world(t), a = await w.device(); await password(a, "notes pw"); const { vault } = await index(w); await turnOff(a, ["notes pw"]);
  assert.equal((await index(w)).retired[0].salt, vault.salt);
  const put = async (what, body) => { const r = await w.ask("PUT", `/api/notebook/${what}`, JSON.stringify(body)); return [r.status, JSON.parse(r.body).error]; };
  const note = { id: crypto.randomUUID(), title: "", body: "Q0lQSEVS", enc: 1, type: "plain", at: Date.now() }, f = { id: crypto.randomUUID(), name: "Q0lQSEVS", enc: 1, at: Date.now() };
  assert.deepEqual(await put("note", { note, base: 0 }), [409, "no-vault"]);
  assert.deepEqual(await put("folder", { ...f, folder: f, key: vault.salt }), [409, "no-vault"]);
  // (an earlier app goes on after this answer, and sends the name readable the next time)
  assert.deepEqual(await put("folder", { ...f, folder: f }), [409, "too-many"]);
});

test("a Notes password that couldn't be saved, and one made on another device then: this device takes that one, and goes on", async (t) => {
  const w = world(t), a = await w.device(), b = await w.device(); await sync(b);
  const real = w.ask; w.ask = async (m, u, ...r) => (/vault$/.test(u) ? { status: 503, headers: {}, body: Buffer.from("{}") } : real(m, u, ...r));
  await password(a, "notes pw").catch(() => {}); w.ask = real;
  await password(b, "other pw"); await sync(a); const id = await write(a, null, "words"); await sync(a); await unlock(a, ["other pw"]); await sync(a, 4);
  assert.ok(await a.run((D) => !!D.S.notebook.vault)); assert.equal((await words(a, id)).dirty, false);
  const c = await w.device(); await sync(c); await unlock(c, ["other pw"]); assert.equal((await words(c, id)).body, "words");
});

// ---- who turned it off ----
test("turned off by something that hasn't got the password: nothing goes readable, and the person is asked", async (t) => {
  for (const off of [1, "bm90IHRoZSBrZXk="]) {
    const w = world(t), a = await w.device(); await password(a, "notes pw"); await write(a, null, "very private words"); await sync(a);
    const { vault } = await index(w);
    await w.ask("PUT", "/api/notebook/vault", JSON.stringify({ vault: { ...vault, off }, old: vault.check }));
    await sync(a, 4); assert.deepEqual(readable(w, "very private words"), []);
    const now = (await index(w)).vault; await w.ask("PUT", "/api/notebook/vault", JSON.stringify({ vault: null, old: now.check }));
    await sync(a, 4); const id = await write(a, null, "private and new"); await sync(a, 4);
    assert.deepEqual([...readable(w, "very private words"), ...readable(w, "private and new")], []);
    assert.ok((await said(a)).includes("Was the Notes password turned off?"));
    assert.equal(await a.run((D, x) => D.S.waitsOn(D.S.noteById(x)), id), "answer");
    // kept on: the password is there again, and the words go encrypted
    await a.run(async (D) => { const p = D.Lk.settleOff(); while (!D.A.asking.open) await D.L.settle(5); D.A.answer(true); await p; });
    await sync(a, 4);
    assert.ok((await index(w)).vault); assert.deepEqual(readable(w, "private and new"), []);
    const c = await w.device(); await sync(c); await unlock(c, ["notes pw"]); assert.equal((await words(c, id)).body, "private and new");
    for (const d of [a, c]) await d.stop();
  }
});

// ---- an update in between ----
for (const how of ["off", "own"]) test(`after an update, the first change of a lock takes the versions, the picture and the book along (${how === "off" ? "turned off" : "a folder's own password"})`, async (t) => {
  const w = world(t); let a = await w.device(); await password(a, "notes pw");
  const f = await folder(a, "Trip"), p = await picture(a), id = await write(a, f, `first ![x](note-image:${p})`);
  const book = await a.run(async (D, f) => { const b = await D.S.addBook(new File(["%PDF-1.4 book bytes here"], "Book.pdf"), { folder: f, kind: "pdf" }); await D.L.settle(1200); return b.id; }, f);
  await sync(a); w.later(SITTING); await edit(a, id, `second ![x](note-image:${p})`); await sync(a);
  await a.stop(); a = await w.device({ state: beforeUpdate(a.state) }); await sync(a);
  if (how === "off") await turnOff(a, ["notes pw"]); else await lock(a, f, "own", ["folder pw"]);
  await sync(a, 4); await a.run((D) => D.L.settle(800)); await sync(a);
  const c = await w.device(); await sync(c); await unlock(c, how === "off" ? [] : ["folder pw"]);
  assert.match((await words(c, id)).body, /^second/); assert.match((await versions(c, id))[0], /^first/); assert.ok(await pictureSize(c, id));
  assert.equal(await c.run(async (D, x) => (await D.S.bookFile(D.S.noteById(x), { keep: false })).slice(0, 8).text(), book), "%PDF-1.4");
});

// ---- Lock now ----
test("Lock now without a connection: the words that weren't sent are nowhere readable, and go once the password is given", async (t) => {
  const w = world(t), a = await w.device(), f = await folder(a, "Shut"), id = await write(a, f, "first"); await lock(a, f, "own", ["folder pw"]); await sync(a);
  await net(a, true); await a.run(async (D, x) => { D.S.editNote(x, { title: "zebra", body: "quokka ".repeat(4) }); await D.L.settle(400); await D.S.syncNotebook(); D.V.relockAll(); await D.L.settle(400); }, id);
  const live = await a.run((D, x) => JSON.stringify([D.S.noteById(x), D.S.notebook]), id);
  assert.ok(!/quokka|zebra/.test(live), "not in what Notes holds"); assert.equal(await keptReadable(a, "quokka"), false);
  assert.equal((await words(a, id)).sealed, true);
  await a.restart(); await net(a, false); await sync(a); await unlock(a, ["folder pw"]); await sync(a);
  const c = await w.device(); await sync(c); await unlock(c, ["folder pw"]);
  const got = await words(c, id); assert.equal(got.title, "zebra"); assert.match(got.body, /quokka/);
});
for (const alone of [false, true]) test(`a deletion taken back after Lock now brings the note back locked, with its words (${alone ? "without" : "with"} a server)`, async (t) => {
  const w = world(t), a = await w.device({ alone }), f = await folder(a, "Shut"), id = await write(a, f, "undone secret"); await lock(a, f, "own", ["folder pw"]); if (!alone) await sync(a);
  await a.run(async (D, x) => { const was = (D.S.forUndo ?? ((n) => JSON.parse(JSON.stringify(n))))(D.S.noteById(x)); D.S.deleteNote(x); await D.L.settle(300); await D.sync(2); D.V.relockAll(); await D.L.settle(100); D.S.undelete(was); await D.L.settle(400); await D.sync(2); }, id);
  assert.equal((await words(a, id)).body, ""); assert.equal(await keptReadable(a, "undone secret"), false); assert.deepEqual(readable(w, "undone secret"), []);
  await unlock(a, ["folder pw"]); assert.equal((await words(a, id)).body, "undone secret");
});

// ---- one picture, two locks ----
test("a picture in two notes: each opens it with its own password, in the note, its version and after deletion", async (t) => {
  const w = world(t), a = await w.device(); await password(a, "notes pw"); const p = await picture(a);
  const one = await write(a, null, `A first ![x](note-image:${p})`), two = await write(a, null, `B ![x](note-image:${p})`); await sync(a);
  w.later(SITTING); await edit(a, one, `A ![x](note-image:${p})`); await sync(a);
  await lock(a, one, "own", ["note pw 1"]); await sync(a, 4);
  for (const [pws, id] of [[["notes pw"], two], [["note pw 1"], one]]) { const c = await w.device(); await sync(c); await unlock(c, pws); assert.ok(await pictureSize(c, id), `with ${pws[0]}`); if (id === one) assert.match((await versions(c, one))[0], /^A first/); await c.stop(); }
  await a.run((D, x) => D.S.deleteNote(x), one); await sync(a);
  const c = await w.device(); await sync(c); await unlock(c, ["notes pw"]); assert.ok(await pictureSize(c, two));
  await c.run(async (D, x) => D.S.restoreTrash({ id: x, kind: "note" }), one); await sync(c); await unlock(c, ["note pw 1"]);
  assert.ok(await pictureSize(c, one), "the deleted one, back again");
});

test("a picture added offline to a note that is sent locked: it goes once the password is given", async (t) => {
  const w = world(t), a = await w.device(), id = await write(a, null, "one"); await lock(a, id, "own", ["note pw 1"]); await sync(a);
  await net(a, true); const p = await picture(a); await edit(a, id, `one ![x](note-image:${p})`); await relock(a); await a.restart(); await net(a, false); await sync(a);
  assert.equal((await words(a, id)).sealed, true);
  await unlock(a, ["note pw 1"]); await sync(a);
  const c = await w.device(); await sync(c); await unlock(c, ["note pw 1"]); assert.ok(await pictureSize(c, id));
});

// ---- words that wait for a password ----
test("words that wait for a folder's password: said at each start, with Unlock, until it's given", async (t) => {
  const w = world(t), a = await w.device(), f = await folder(a, "Shut"); await sync(a);
  const b = await w.device(); await sync(b); await net(b, true); const id = await write(b, f, "typed offline", { title: "Garden plan" }); await lock(a, f, "own", ["folder pw"]); await sync(a);
  await net(b, false); await sync(b, 1);
  const told = () => b.run((D) => D.S.toasts.filter((x) => x.title === "A note in “Shut” waits for its password").map((x) => [x.message, x.action?.label]));
  for (let k = 0; k < 3; k++) {
    const [[message, label]] = await told(); assert.match(message, /can still be read on this device/); assert.equal(label, "Unlock");
    w.later(30 * DAY); await b.restart(); await sync(b, 2);
  }
  assert.equal(await b.run((D, x) => D.S.waitsOn(D.S.noteById(x)), id), "password");
  // (its button closes the pop-up)
  await b.run((D) => { const k = D.S.toasts.findIndex((x) => /waits for its password/.test(x.title)), [x] = D.S.toasts.splice(k, 1); return D.withPasswords(["folder pw"], () => x.action.run()); }); await sync(b, 3);
  assert.deepEqual(await told(), []); assert.equal(await keptReadable(b, "typed offline"), false); assert.deepEqual(readable(w, "typed offline"), []);
  const c = await w.device(); await sync(c); await unlock(c, ["folder pw"]); assert.equal((await words(c, id)).body, "typed offline");
});

// ---- earlier versions ----
test("an earlier version put back while the newest words can't be sent: they aren't lost", async (t) => {
  const w = world(t), a = await w.device(), id = await write(a, null, "first sitting"); await sync(a); w.later(SITTING); await edit(a, id, "second sitting"); await sync(a);
  const real = w.ask; w.ask = async (m, u, ...r) => (m === "PUT" && /note$/.test(u) ? { status: 503, headers: {}, body: Buffer.from("{}") } : real(m, u, ...r));
  await edit(a, id, "second sitting and newest");
  const back = () => a.run(async (D, x) => { const n = D.S.noteById(x), v = await D.S.versionOf(n, (await D.S.versionList(n)).at(-1).at); const r = await D.S.restoreVersion(n, v); await D.L.settle(300); return r; }, id);
  await back(); w.ask = real; await sync(a, 4); await back(); await sync(a, 4);
  assert.ok([(await words(a, id)).body, ...(await versions(a, id))].includes("second sitting and newest"));
  assert.equal((await words(a, id)).body, "first sitting");
});
test("without a server: earlier versions are locked with their note, and go with it on Delete forever", async (t) => {
  const w = world(t), a = await w.device({ alone: true }), id = await write(a, null, "first secret"); w.later(SITTING); await edit(a, id, "second secret");
  assert.deepEqual(await versions(a, id), ["first secret"]);
  await lock(a, id, "own", ["note pw 1"]); w.later(SITTING); await edit(a, id, "third secret"); await a.run((D) => D.L.settle(200));
  assert.equal(await keptReadable(a, "secret"), false);
  await a.restart(); await unlock(a, ["note pw 1"]); assert.deepEqual((await versions(a, id)).sort(), ["first secret", "second secret"]);
  await a.run(async (D, x) => { D.S.deleteNote(x); await D.L.settle(100); await D.S.forgetTrash({ id: x, kind: "note" }); await D.L.settle(200); }, id);
  assert.deepEqual(await a.run(async (D) => Object.values(await D.L.idbDump())[0].versions), []);
});

// ---- books ----
const addBook = (d, f, long = 0) => d.run(async (D, [f, long]) => { const b = await D.S.addBook(new File(["%PDF-1.4 book bytes here", "x".repeat(long)], "Book.pdf"), { folder: f, kind: "pdf" }); return b.id; }, [f, long]);
const bookOpens = (d, id) => d.run(async (D, x) => (await D.S.bookFile(D.S.noteById(x), { keep: false })).slice(0, 8).text(), id);
test("a book whose folder's lock changes while its file is on its way: the file has the new lock", async (t) => {
  const w = world(t), a = await w.device(), f = await folder(a, "Shelf"); await lock(a, f, "own", ["folder pw"]); await sync(a);
  const real = w.ask; let let_go, there, held = new Promise((ok) => { let_go = ok; }); const came = new Promise((ok) => { there = ok; });
  w.ask = async (m, u, ...r) => { if (m === "POST" && /notebook\/book\?/.test(u) && held) { there(); await held; held = null; } return real(m, u, ...r); };
  const id = await addBook(a, f); await sync(a); await came;
  await lock(a, f, "none", ["folder pw"]); await sync(a, 4); let_go(); await a.run((D) => D.L.settle(500)); await sync(a);
  const c = await w.device(); await sync(c); assert.equal(await bookOpens(c, id), "%PDF-1.4");
});
test("a book left locked though its note is readable: the device that has the file puts it right", async (t) => {
  const w = world(t), a = await w.device(), f = await folder(a, "Shelf"); await lock(a, f, "own", ["folder pw"]); const id = await addBook(a, f); await sync(a); await a.run((D) => D.L.settle(800));
  const file = await a.run((D, x) => JSON.parse(JSON.stringify(D.S.noteById(x))).body.match(/[0-9a-f-]{36}/)[0], id);
  const locked = w.files().find(([x]) => x.includes(file))[1];
  await lock(a, f, "none", ["folder pw"]); await sync(a, 4);
  await w.ask("POST", `/api/notebook/book?id=${file}&size=24&enc=1&rekey=1&relock=1`, Buffer.from(locked, "latin1"));
  assert.deepEqual((await index(w)).lockedBooks, [file]);
  await a.restart(); await sync(a); await a.run((D) => D.L.settle(400)); await sync(a);
  assert.equal((await index(w)).lockedBooks, undefined);
  const c = await w.device(); await sync(c); assert.equal(await bookOpens(c, id), "%PDF-1.4");
});

test("a folder moved here just as it was deleted on another device: it stays deleted, and the rest still goes", async (t) => {
  const w = world(t), a = await w.device(), f = await folder(a, "Gone"), into = await folder(a, "Other"); await sync(a);
  const b = await w.device(); await sync(b); await b.run((D, x) => D.S.deleteFolder(x), f); await sync(b); await sync(a);
  await a.run((D, x) => D.S.saveFolder(null, x.f, { parent: x.into }), { f, into }); const id = await write(a, null, "written after"); await sync(a);
  assert.equal((await words(a, id)).dirty, false); assert.deepEqual((await index(w)).folders.map((x) => x.name), ["Other"]);
});
test("a book locked on another device while it's read here: its locked bytes are never taken for the book", async (t) => {
  const w = world(t), a = await w.device(), f = await folder(a, "Shelf"), id = await addBook(a, f, 600000); await sync(a); await a.run((D) => D.L.settle(800));
  const b = await w.device(); await sync(b);
  await b.run(async (D, x) => { globalThis.opened = await D.S.bookFile(D.S.noteById(x), { keep: false }); }, id);
  await lock(a, f, "own", ["folder pw"]); await sync(a, 4);
  assert.equal(await b.run(() => globalThis.opened.slice(-8).text().catch((e) => e.changed)), true);
});
test("a picture sent just before the Notes password was turned off and a new one made: it opens with the new one", async (t) => {
  const w = world(t), a = await w.device(); await password(a, "notes pw"); await sync(a);
  const b = await w.device(); await sync(b); await unlock(b, ["notes pw"]);
  const real = w.ask; w.ask = async (m, u, ...r) => (m === "PUT" && /note$/.test(u) ? { status: 503, headers: {}, body: Buffer.from("{}") } : real(m, u, ...r));
  const p = await picture(b), id = await write(b, null, `one ![x](note-image:${p})`); await sync(b); await net(b, true); w.ask = real;
  await turnOff(a, ["notes pw"]); await password(a, "other pw"); await sync(a);
  await net(b, false); await sync(b); await unlock(b, ["other pw"]); await sync(b, 4);
  const c = await w.device(); await sync(c); await unlock(c, ["other pw"]); assert.match((await words(c, id)).body, /^one/); assert.ok(await pictureSize(c, id));
});
test("a book whose folder's lock went to another and back: its file has the one it has now", async (t) => {
  const w = world(t), a = await w.device(), f = await folder(a, "Shelf"); await password(a, "notes pw"); await lock(a, f, "own", ["folder pw"]);
  const id = await addBook(a, f); await sync(a); await a.run((D) => D.L.settle(800)); await sync(a); await a.run((D) => D.L.settle(300));
  const c = await w.device(); await sync(c); await unlock(c, ["notes pw", "folder pw"]);
  await c.run(async (D, x) => { D.S.editNote(x, { folder: null }, { touch: false }); await D.L.settle(300); }, id); await sync(c, 4); await sync(a);
  // (the file still has another lock than its note)
  const file = await a.run((D, x) => D.S.noteById(x).body.match(/[0-9a-f-]{36}/)[0], id), other = Buffer.alloc(24 + 28, 7);
  await c.run(async (D, [x, f]) => { D.S.editNote(x, { folder: f }, { touch: false }); await D.L.settle(300); }, [id, f]); await sync(c, 4);
  await w.ask("POST", `/api/notebook/book?id=${file}&size=24&enc=1&rekey=1&relock=1`, other);
  await sync(a); await a.run((D) => D.L.settle(500)); await sync(a); await a.run((D) => D.L.settle(500));
  const d = await w.device(); await sync(d); await unlock(d, ["notes pw", "folder pw"]); assert.equal(await bookOpens(d, id), "%PDF-1.4");
});
