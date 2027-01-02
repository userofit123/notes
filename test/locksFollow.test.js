// Locks stay true wherever they're changed: the Notes password turned off or made new while another device is away, an
// update in between, Lock now without a connection, a deletion taken back, an earlier version put back. Nothing becomes
// unreadable for who has the password, and nothing readable for who hasn't.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { world, DAY, words, write, edit, folder, lock, sync, unlock, password, relock, readable, net, turnOff, index, said, keptReadable, beforeUpdate } from "./lib-devices.js";

const OLD = process.env.NOTES_OLD_APP;
const picture = (d) => d.run(async (D) => (await D.S.addPicture(new File([D.PNG], "dot.png", { type: "image/png" }))).slice(11));
const pictureSize = (d, id) => d.run(async (D, x) => { const p = D.S.noteById(x).body.match(/note-image:([0-9a-f-]{36})/)?.[1]; return (await D.S.pictureBlob(p).catch(() => null))?.size ?? 0; }, id);
const versions = (d, id) => d.run(async (D, x) => { const n = D.S.noteById(x), out = []; for (const v of await D.S.versionList(n)) { const o = await D.S.versionOf(n, v.at); out.push(o.shut ? "shut" : o.body); } return out; }, id);
const ASKED = "Encryption was turned off on another device. Is that right?";
const SITTING = 20 * 60_000;

// ---- the Notes password turned off while another device is away ----
for (const root of [undefined, ...(OLD ? [OLD] : [])]) test(`the Notes password turned off while another device writes offline: its words are readable everywhere${root ? " (an earlier app)" : ""}`, async (t) => {
  const w = world(t), a = await w.device(); await password(a, "notes pw"); const id = await write(a, null, "one"); await sync(a);
  const b = await w.device({ root }); await sync(b); await unlock(b, ["notes pw"]); await net(b, true);
  const made = await write(b, null, "written offline"); await edit(b, id, "one and two"); await folder(b, "Made offline");
  await turnOff(a, ["notes pw"]); assert.equal((await index(w)).vault, null);
  await net(b, false);
  if (!root) { await b.run((D) => { D.agrees = false; }); await sync(b, 2); assert.ok((await said(b)).includes(ASKED)); await b.run((D) => { D.agrees = true; }); }
  await sync(b, 5);
  const c = await w.device(); await sync(c);
  assert.equal((await words(c, made)).body, "written offline"); assert.equal((await words(c, id)).body, "one and two");
  const f = (await index(w)).folders.find((x) => x.name === "Made offline"); assert.ok(f && !f.enc, "the folder's name too");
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
// (the device never had the Notes password, so it can't read the folder's name: its change of the lock waits for that password)
for (const renamed of [false, true]) test(`a folder's lock changed where its name can't be read, and the Notes password turned off elsewhere: what's written in it is sent${renamed ? " (renamed there too)" : ""}`, async (t) => {
  const w = world(t), a = await w.device(); await password(a, "notes pw", false);
  const f = await folder(a, "Plans"); await lock(a, f, "own", ["folder pw"]); await sync(a);
  const b = await w.device(); await sync(b);
  const there = () => b.run((D, id) => { const x = D.S.notebook.folders.find((y) => y.id === id); return { name: x.name, dirty: !!x.dirty, shut: !!x.sealedName }; }, f);
  assert.deepEqual(await there(), { name: "Encrypted folder", dirty: false, shut: true });
  await lock(b, f, "app", ["folder pw"]); if (renamed) await b.run((D, id) => { D.S.saveFolder("Trips", id); }, f);
  const id = await write(b, f, "written meanwhile"); await sync(b);
  // while there is a Notes password it waits for it, and says so; nothing goes readable
  assert.deepEqual(readable(w, "written meanwhile"), []); assert.equal(await b.run((D, x) => D.S.waitsOn(D.S.noteById(x)), id), "password");
  await turnOff(a, ["notes pw"]); assert.equal((await index(w)).vault, null);
  // nor before the person here says that turning it off was right
  await b.run((D) => { D.agrees = false; }); await sync(b, 3);
  assert.ok((await said(b)).includes(ASKED)); assert.deepEqual(readable(w, "written meanwhile"), []);
  await b.restart(); await sync(b, 5);
  assert.deepEqual(await there(), { name: renamed ? "Trips" : "Plans", dirty: false, shut: false }); assert.equal((await words(b, id)).dirty, false);
  const c = await w.device(); await sync(c);
  assert.equal((await words(c, id)).body, "written meanwhile"); assert.equal((await index(w)).folders.find((x) => x.id === f).name, renamed ? "Trips" : "Plans");
});

test("turned off by something that hasn't got the password: nothing goes readable, and the person is asked", async (t) => {
  for (const off of [1, "bm90IHRoZSBrZXk="]) {
    const w = world(t), a = await w.device(); await a.run((D) => { D.agrees = false; }); await password(a, "notes pw"); await write(a, null, "very private words"); await sync(a);
    const { vault } = await index(w);
    await w.ask("PUT", "/api/notebook/vault", JSON.stringify({ vault: { ...vault, off }, old: vault.check }));
    await sync(a, 4); assert.deepEqual(readable(w, "very private words"), []);
    const now = (await index(w)).vault; await w.ask("PUT", "/api/notebook/vault", JSON.stringify({ vault: null, old: now.check }));
    await sync(a, 4); const id = await write(a, null, "private and new"); await sync(a, 4);
    assert.deepEqual([...readable(w, "very private words"), ...readable(w, "private and new")], []);
    assert.ok((await said(a)).includes(ASKED));
    assert.equal(await a.run((D, x) => D.S.waitsOn(D.S.noteById(x)), id), "answer");
    // kept on: the password is there again, and the words go encrypted
    await a.run((D) => D.answerOff("keep"));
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

// ---- a file that several notes show ----
const pictures = (d, id) => d.run(async (D, x) => { const out = []; for (const [, p] of D.S.noteById(x).body.matchAll(/note-image:([^)]*)/g)) out.push(/^[0-9a-f-]{36}$/.test(p) ? (await D.S.pictureBlob(p).catch(() => null))?.size ?? 0 : p); return out; }, id);
const withOnly = async (w, pws) => { const c = await w.device(); await sync(c); await unlock(c, pws); await sync(c, 2); return c; };
test("a shared picture pasted again, before or after the one that's there: both show, on every device", async (t) => {
  for (const before of [true, false]) {
    const w = world(t), a = await w.device(); await password(a, "notes pw"); const p = await picture(a), img = `![x](note-image:${p})`;
    const one = await write(a, null, `A ${img}`); await write(a, null, `B ${img}`); await sync(a); await lock(a, one, "own", ["note pw 1"]); await sync(a, 4);
    const now = (await words(a, one)).body; await edit(a, one, before ? `A ${img} ${now.slice(2)}` : `${now} ${img}`); await sync(a, 4);
    const c = await withOnly(w, ["note pw 1"]);
    for (const d of [a, c]) { const got = await pictures(d, one); assert.equal(got.length, 2); assert.ok(got.every((x) => x > 0), String(got)); await d.stop(); }
  }
});
test("a picture a deleted note shows too, moved to another lock by a device that hasn't the file: each opens with its own", async (t) => {
  const w = world(t), a = await w.device(); await password(a, "notes pw"); const f = await folder(a, "Trip"), p = await picture(a);
  const live = await write(a, f, `L ![x](note-image:${p})`), gone = await write(a, f, `T ![x](note-image:${p})`); await sync(a); await lock(a, f, "own", ["folder pw"]); await sync(a, 4);
  await a.run((D, x) => D.S.deleteNote(x), gone); await sync(a); await a.stop();
  const b = await withOnly(w, ["notes pw", "folder pw"]); await b.run(async (D, x) => { D.S.editNote(x, { folder: null }, { touch: false }); await D.L.settle(300); }, live); await sync(b, 4);
  const c = await withOnly(w, ["notes pw"]); assert.ok(await pictureSize(c, live)); await c.stop();
  await b.run((D, x) => D.S.restoreTrash({ id: x, kind: "note" }), gone); await sync(b); await b.stop();
  const e = await withOnly(w, ["folder pw"]); assert.ok(await pictureSize(e, gone), "the deleted one, back again");
});
test("a picture that is only in another note's earlier version stays when the first note gets a lock and goes for good", async (t) => {
  const w = world(t), a = await w.device(); await password(a, "notes pw"); const p = await picture(a);
  const one = await write(a, null, `A ![x](note-image:${p})`), two = await write(a, null, `B ![x](note-image:${p})`); await sync(a); w.later(SITTING); await edit(a, two, "B without"); await sync(a);
  await lock(a, one, "own", ["note pw 1"]); await sync(a, 4); await a.run((D, x) => D.S.deleteNote(x), one); await sync(a); await a.run((D, x) => D.S.forgetTrash({ id: x, kind: "note" }), one); await sync(a);
  for (let k = 0; k < 2; k++) { w.later(2 * DAY); w.server.tidy(); }
  const c = await withOnly(w, ["notes pw"]); assert.match((await versions(c, two))[0], /^B !/);
  assert.ok(await c.run(async (D, p) => (await D.S.pictureBlob(p))?.size, p)); assert.equal(w.files().filter(([x]) => x.includes(p)).length, 1, "one copy, as one lock shows it");
});
test("one book file in two notes with different locks: each opens it with its own password alone", async (t) => {
  const w = world(t), a = await w.device(); await password(a, "notes pw"); const one = await addBook(a, null); await sync(a); await a.run((D) => D.L.settle(800));
  const two = await a.run((D, x) => D.S.addNote({ title: "Again", body: D.S.noteById(x).body, type: "book" }), one); await sync(a); await lock(a, one, "own", ["note pw 1"]); await sync(a, 4); await a.run((D) => D.L.settle(800)); await sync(a);
  for (const [pw, id] of [["notes pw", two], ["note pw 1", one]]) { const c = await withOnly(w, [pw]); assert.equal(await bookOpens(c, id), "%PDF-1.4", pw); await c.stop(); }
});
test("a backup put back after a book was renamed: still one book, with its new name", async (t) => {
  const w = world(t), a = await w.device(), id = await addBook(a, null), root = path.resolve(import.meta.dirname, ".."); await sync(a);
  const got = await a.run(async (D, [id, root]) => {
    const B = await import(`file://${root}/src/core/backup.js`), { data } = await B.makeBackup();
    D.S.editNote(id, { title: "Another name" }); await D.L.settle(300);
    const { added, same } = await B.putBack(JSON.parse(data)); return { added, same, names: D.S.liveNotes().map((n) => n.title) };
  }, [id, root]);
  assert.deepEqual(got, { added: 0, same: 1, names: ["Another name"] });
});
test("a picture's name that was written as \"undefined\": the note shows its picture again", async (t) => {
  const w = world(t), a = await w.device(), p = await picture(a); await write(a, null, `B ![x](note-image:${p})`);
  const id = await write(a, null, "A ![x](note-image:undefined)"); await sync(a);
  // (the copy the note had, as it was named: from the picture, the note and the lock)
  const h = crypto.createHash("sha256").update(`${p}:${id}:0`).digest("hex"), name = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
  await a.run(async (D, x) => D.S.putPicture(x, new Blob([D.PNG], { type: "image/png" })), name); await a.restart(); await sync(a, 3);
  assert.equal((await words(a, id)).body, `A ![x](note-image:${name})`);
  const c = await w.device(); await sync(c); assert.deepEqual((await pictures(c, id)).map((x) => x > 0), [true]);
});
test("the server's earlier record of the Notes password, put back: it isn't taken, and the newer one goes back there", async (t) => {
  const w = world(t), a = await w.device(); await password(a, "notes pw"); await write(a, null, "private words"); await sync(a); let seen; const real = w.ask;
  w.ask = async (m, u, b, ...r) => { if (m === "PUT" && /vault$/.test(u)) { const v = JSON.parse(Buffer.from(b)).vault; if (v?.off) seen = v; if (!v) return { status: 503, headers: {}, body: Buffer.from("{}") }; } return real(m, u, b, ...r); };
  await turnOff(a, ["notes pw"]); w.ask = real; await a.run((D) => D.withPasswords(["newer pw", "notes pw"], () => D.Lk.changePassword())); await sync(a, 4);
  const now = (await index(w)).vault; assert.ok(seen.off && now.gen > seen.gen);
  assert.equal((await w.ask("PUT", "/api/notebook/vault", JSON.stringify({ vault: seen, old: now.check }))).status, 409);
  const file = w.files().find(([f]) => /index\.json$/.test(f))[0], db = JSON.parse(fs.readFileSync(path.join(w.data, file), "utf8")); fs.writeFileSync(path.join(w.data, file), JSON.stringify({ ...db, vault: seen })); w.restartServer();
  await sync(a, 4); assert.equal((await index(w)).vault.gen, now.gen); assert.deepEqual(readable(w, "private words"), []);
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
  // (as an app up to 0.1.27 left it: the note is readable, and its file is here only locked)
  await a.run((D) => D.L.net.down = true); await lock(a, f, "none", ["folder pw"]);
  const real = w.ask; w.ask = async (m, u, ...r) => (m === "POST" && /notebook\/book\?/.test(u) ? { status: 503, headers: {}, body: Buffer.from("{}") } : real(m, u, ...r));
  await net(a, false); await sync(a, 4); await a.stop(); w.ask = real;
  assert.ok(locked.length > 24); assert.deepEqual((await index(w)).need.map((x) => [x.kind, x.id, x.as]), [["book", file, "0"]]);
  await a.restart(); await sync(a); await a.run((D) => D.L.settle(400)); await sync(a);
  assert.equal((await index(w)).need, undefined);
  const c = await w.device(); await sync(c); assert.equal(await bookOpens(c, id), "%PDF-1.4");
});

test("a book the server refuses, as the Notes password changed just then: it still waits here, and goes later", async (t) => {
  const w = world(t), a = await w.device(), real = w.ask; let refused = 0;
  w.ask = async (m, u, ...r) => (m === "POST" && /notebook\/book\?/.test(u) ? (refused++, { status: 409, headers: {}, body: Buffer.from('{"error":"no-vault"}') }) : real(m, u, ...r));
  const id = await addBook(a, null); await sync(a); await a.run((D) => D.L.settle(500)); assert.ok(refused);
  assert.equal(await a.run(async (D) => Object.values(await D.L.idbDump())[0].books[0].sent), false);
  w.ask = real; await sync(a); await a.run((D) => D.L.settle(500)); await sync(a);
  const c = await w.device(); await sync(c); assert.equal(await bookOpens(c, id), "%PDF-1.4");
});
test("a locked book's second, readable note, and the device stops before the server's answer: the note gets its file all the same", async (t) => {
  const w = world(t), a = await w.device(), f = await folder(a, "Shelf"); await lock(a, f, "own", ["folder pw"]); const id = await addBook(a, f); await sync(a); await a.run((D) => D.L.settle(800)); await sync(a);
  // (a device without the file itself)
  const b = await w.device(); await sync(b); await unlock(b, ["folder pw"]);
  const real = w.ask; let stopped; w.ask = async (m, u, ...r) => { const got = await real(m, u, ...r); if (m === "PUT" && /notebook\/note$/.test(u)) { stopped ??= b.stop(); await stopped; } return got; };
  const second = b.run(async (D, x) => { const n = D.S.addNote({ title: "again", body: D.S.noteById(x).body, type: "book", folder: null }); await D.L.settle(300); return n; }, id);
  while (!stopped) await new Promise((ok) => setTimeout(ok, 50));
  await stopped; w.ask = real; void second;
  await b.restart(); await sync(b, 4); await unlock(b, ["folder pw"]); await sync(b, 4); await b.run((D) => D.L.settle(500)); await sync(b);
  const c = await w.device(); await sync(c); const open = await c.run((D) => D.S.liveNotes().find((n) => !n.sealed && n.type === "book")?.id);
  assert.equal(await bookOpens(c, open), "%PDF-1.4");
});

test("a note another device moved to a folder whose own password just went, pinned here meanwhile: it's never sent under a lock it doesn't have", async (t) => {
  const w = world(t), a = await w.device(), g = await folder(a, "Encrypted"), f = await folder(a, "Shelf"); await password(a, "notes pw"); await lock(a, g, "app", ["notes pw"]); await lock(a, f, "own", ["folder pw", "notes pw"]);
  const id = await write(a, g, "the words"); await sync(a);
  const b = await w.device(); await sync(b); await unlock(b, ["notes pw"]); await net(b, true);
  await b.run(async (D, x) => { D.S.editNote(x, { pinned: true }, { touch: false }); await D.L.settle(300); }, id);
  await lock(a, f, "app", ["folder pw", "notes pw"]);
  await a.run(async (D, x) => { D.S.editNote(x.id, { folder: x.f }, { touch: false }); await D.L.settle(300); }, { id, f }); await sync(a, 4);
  await net(b, false); await sync(b, 3); await sync(a, 2); await sync(b, 2);
  const c = await w.device(); await sync(c); await unlock(c, ["notes pw", "folder pw"]); assert.match((await words(c, id)).body, /^the words/); assert.equal(await c.run((D, x) => D.S.noteById(x).pinned, id), true);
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

// ---- files that could be left behind (stopped half-way, never sent, an older server) ----
for (const [value, ks] of [["none", [0, 1, 2, 3, 4, 5, 6, 8, 10, 12]], ["app", [1, 3, 5, 8]], [null, [1, 3, 5, 8]]]) for (const k of ks) test(`a folder's own password taken off (now: ${value}) on a device without its files, stopped ${k} requests later: that device ends it by itself, also when a note of it was deleted meanwhile, and nobody is asked for the earlier password`, async (t) => {
  const w = world(t), a = await w.device(); if (value === "app") await password(a, "notes pw");
  const f = await folder(a, "Shelf"), p = await picture(a), id = await write(a, f, `one ![x](note-image:${p})`), book = await addBook(a, f);
  await lock(a, f, "own", ["folder pw"]); await sync(a, 4); await a.run((D) => D.L.settle(500)); await sync(a, 2); await a.stop();
  const b = await w.device(); await sync(b); await unlock(b, ["folder pw", "notes pw"]); await sync(b, 2); b.stopAt = { in: k, applied: true };
  await lock(b, f, value, ["folder pw", "notes pw"]).catch(() => {}); await sync(b, 3); await b.stopping; if (!b.stopped) await b.stop();
  const e = await w.device(); await sync(e); await unlock(e, ["notes pw"]); await e.run((D, x) => { if (D.S.noteById(x)) D.S.deleteNote(x); }, book); await sync(e, 2); await e.stop();
  await b.restart(); await sync(b, 3); const again = await w.device(); await sync(again); await again.run((D, x) => D.S.restoreTrash({ id: x, kind: "note" }).catch(() => {}), book); await again.stop();
  await sync(b, 4); await b.run((D) => D.L.settle(400)); await sync(b, 2);
  assert.ok(!(await said(b)).some((x) => /wait for their password/.test(x)), "the device that took it off has its key");
  const c = await w.device(); await sync(c); await unlock(c, ["notes pw"]); assert.ok(await pictureSize(c, id)); assert.equal(await bookOpens(c, book), "%PDF-1.4");
  assert.equal(await b.run(async (D) => (await D.L.dumpDevice()).keys.some(([x]) => x.endsWith(":left"))), false, "kept no longer than needed"); assert.deepEqual((await index(w)).under ?? [], []);
});
test("a folder's own password taken off on a device that never comes back: another one asks for it, and everything opens again", async (t) => {
  const w = world(t), a = await w.device(), f = await folder(a, "Shelf"), p = await picture(a), id = await write(a, f, `one ![x](note-image:${p})`), book = await addBook(a, f);
  await lock(a, f, "own", ["folder pw"]); await sync(a, 4); await a.run((D) => D.L.settle(500)); await sync(a, 2); await a.stop();
  const gone = await w.device(), real = w.ask; await sync(gone); await unlock(gone, ["folder pw"]); w.ask = async (m, u, ...r) => (m === "POST" && /notebook\/(picture|book)\?/.test(u) ? { status: 503, headers: {}, body: Buffer.from("{}") } : real(m, u, ...r));
  await lock(gone, f, "none", ["folder pw"]); await sync(gone, 3); await gone.stop(); w.ask = real;
  const b = await w.device(); await sync(b, 3); await b.run((D) => D.L.settle(300)); assert.ok((await said(b)).some((x) => /wait for their password/.test(x)));
  await b.run(async (D) => { for (const x of D.S.toasts.filter((y) => /wait for their password/.test(y.title))) await D.withPasswords(["folder pw"], () => x.action.run()); });
  await sync(b, 4); await b.run((D) => D.L.settle(300)); await sync(b, 2);
  assert.ok(!(await said(b)).some((x) => /wait for their password/.test(x)), "asked no longer than needed");
  const c = await w.device(); await sync(c); assert.ok(await pictureSize(c, id)); assert.equal(await bookOpens(c, book), "%PDF-1.4");
});
test("a book put in a readable note while its other note is locked, stopped before its file went, and the note deleted and brought back: it opens without that password", async (t) => {
  const w = world(t), a = await w.device(), real = w.ask, id = await addBook(a, null); await lock(a, id, "own", ["note pw 1"]); await sync(a, 4); await a.run((D) => D.L.settle(600)); await sync(a, 2);
  const b = await w.device(); await sync(b); await unlock(b, ["note pw 1"]); w.ask = async (m, u, ...r) => (m === "POST" && /notebook\/book\?/.test(u) ? { status: 503, headers: {}, body: Buffer.from("{}") } : real(m, u, ...r));
  const two = await b.run(async (D, x) => { const y = D.S.addNote({ title: "Again", body: D.S.noteById(x).body, type: "book", folder: null }); await D.L.settle(300); return y; }, id); await sync(b, 2); await b.stop(); w.ask = real;
  await sync(a, 2); await a.run((D, x) => D.S.deleteNote(x), two); await sync(a, 2); await a.stop(); await b.restart(); await sync(b, 2);
  const e = await w.device(); await sync(e); await e.run((D, x) => D.S.restoreTrash({ id: x, kind: "note" }), two); await e.stop(); await sync(b, 2); await unlock(b, ["note pw 1"]); await sync(b, 4); await b.run((D) => D.L.settle(300));
  const c = await w.device(); await sync(c); assert.equal(await bookOpens(c, two), "%PDF-1.4");
});
test("a password taken off on one device: a note that was shut on another is open there, and what's written in it is sent", async (t) => {
  const w = world(t), a = await w.device(), f = await folder(a, "Shelf"), id = await write(a, f, "the words"); await lock(a, f, "own", ["folder pw"]); await sync(a, 4);
  const b = await w.device(); await sync(b, 2); assert.equal((await words(b, id)).sealed, true);
  await lock(a, f, "none", ["folder pw"]); await sync(a, 4); await sync(b, 3); assert.deepEqual(await words(b, id), { title: "A note", body: "the words", sealed: false, shut: false, dirty: false });
  await edit(b, id, "the words, and more"); await sync(b, 3); await sync(a, 3); assert.equal((await words(b, id)).dirty, false); assert.equal((await words(a, id)).body, "the words, and more");
});
test("the key of a password taken off, kept until all has followed, never waits open once the folder is locked again", async (t) => {
  const w = world(t), a = await w.device(), real = w.ask, f = await folder(a, "Shelf"); await picture(a).then((p) => write(a, f, `one ![x](note-image:${p})`)); await lock(a, f, "own", ["folder pw"]); await sync(a, 4);
  w.ask = async (m, u, ...r) => (m === "POST" && /notebook\/picture\?/.test(u) ? { status: 503, headers: {}, body: Buffer.from("{}") } : real(m, u, ...r));
  const left = () => a.run(async (D) => (await D.L.dumpDevice()).keys.find(([x]) => x.endsWith(":left"))?.[1].map((x) => x.tag) ?? []);
  await lock(a, f, "none", ["folder pw"]); await sync(a, 3); assert.deepEqual(await left(), ["0"]);
  await lock(a, f, "own", ["another pw"]); await sync(a, 3); assert.ok((await left()).every((x) => x.startsWith("2:"))); w.ask = real; await sync(a, 5); assert.deepEqual(await left(), []);
});
test("the record of an earlier password stays as long as a file is under it, also once its folder is gone for good", async (t) => {
  const w = world(t), a = await w.device(), f = await folder(a, "Shelf"), p = await picture(a), id = await write(a, f, `one ![x](note-image:${p})`); await lock(a, f, "own", ["folder pw"]); await sync(a, 4); await a.stop();
  const b = await w.device(); await sync(b); await unlock(b, ["folder pw"]); const real = w.ask; w.ask = async (m, u, ...r) => (m === "POST" && /notebook\/picture\?/.test(u) ? { status: 503, headers: {}, body: Buffer.from("{}") } : real(m, u, ...r));
  await b.run(async (D, x) => { D.S.editNote(x, { folder: null }, { touch: false }); await D.L.settle(300); }, id); await sync(b, 2); await b.run((D, x) => D.S.deleteFolder(x), f); await sync(b, 2); await b.run((D) => D.S.forgetTrash("all")); await b.stop(); w.ask = real;
  const c = await w.device(); await sync(c, 3); await c.run((D) => D.L.settle(200));
  await c.run(async (D) => { for (const x of D.S.toasts.filter((y) => /wait for their password/.test(y.title))) await D.withPasswords(["folder pw"], () => x.action.run()); }); await sync(c, 3);
  const d = await w.device(); await sync(d); assert.ok(await pictureSize(d, id));
});
test("a book that never went, its note deleted on another device and brought back days later: its file is still there, and the note says it waits", async (t) => {
  const w = world(t), a = await w.device(), b = await w.device(), real = w.ask; const stop = () => { w.ask = async (m, u, ...r) => (m === "POST" && /notebook\/book\?/.test(u) ? { status: 503, headers: {}, body: Buffer.from("{}") } : real(m, u, ...r)); }; stop();
  const id = await addBook(b, null); await sync(b, 2); await b.run((D) => D.L.settle(300)); await sync(a, 2);
  assert.equal(await b.run((D, x) => D.S.bookWaits(D.S.noteById(x)), id), true); assert.equal(await a.run((D, x) => D.S.bookWaits(D.S.noteById(x)), id), false);
  await a.run((D, x) => D.S.deleteNote(x), id); await sync(a, 2); await sync(b, 2); await b.stop(); w.later(2 * DAY); await b.restart(); await sync(b, 2); await b.stop(); w.later(20 * DAY); await b.restart(); await sync(b); await b.stop();
  await a.run((D, x) => D.S.restoreTrash({ id: x, kind: "note" }), id); await sync(a, 2); w.ask = real; await b.restart(); await sync(b, 4); await b.run((D) => D.L.settle(600)); await sync(b, 2);
  assert.equal(await b.run((D, x) => D.S.bookWaits(D.S.noteById(x)), id), false);
  const c = await w.device(); await sync(c); assert.equal(await bookOpens(c, id), "%PDF-1.4");
});
test("an older server that hands out a locked book as a readable one: those bytes are never taken, kept or sent", async (t) => {
  const w = world(t), a = await w.device(); await password(a, "notes pw"); const id = await addBook(a, null); await sync(a, 3); await a.run((D) => D.L.settle(800)); await a.stop();
  const b = await w.device(); await sync(b); await unlock(b, ["notes pw"]); const real = w.ask;
  w.ask = async (m, u, ...r) => { const got = await real(m, u, ...r); if (m === "GET" && /notebook\/book\?/.test(u)) { for (const h of ["x-file-form", "x-file-v", "x-file-have"]) delete got.headers[h]; got.headers["x-book-enc"] = "0"; } return got; };
  await b.run(async (D, x) => { await D.S.bookFile(D.S.noteById(x)).catch(() => {}); await D.L.settle(300); }, id); w.ask = real;
  assert.equal(await bookOpens(b, id), "%PDF-1.4"); await lock(b, id, "own", ["note pw 1"]); await sync(b, 4); await b.run((D) => D.L.settle(800)); await sync(b, 2);
  const c = await w.device(); await sync(c); await unlock(c, ["note pw 1", "notes pw"]); assert.equal(await bookOpens(c, id), "%PDF-1.4");
});
test("what an earlier server goes by is kept beside each file; and a list it saved meanwhile is read with care", async (t) => {
  const w = world(t), a = await w.device(); await password(a, "notes pw"); const f = await folder(a, "Own"), p = await picture(a), one = await write(a, null, `one ![x](note-image:${p})`), two = await write(a, f, `two ![x](note-image:${p})`), id = await addBook(a, null);
  await lock(a, f, "own", ["own pw 12"]); await sync(a, 4); await a.run((D) => D.L.settle(800)); await sync(a, 2); await a.stop();
  const file = path.join(w.data, w.files().find(([x]) => /index\.json$/.test(x))[0]), list = JSON.parse(fs.readFileSync(file, "utf8"));
  const book = Object.values(list.books)[0], pic = list.pictures[p]; assert.equal(book.enc, 1); assert.ok(book.stored > book.size); assert.equal(pic.type, "application/octet-stream"); assert.equal(pic.forms.length, 2);
  // (an earlier server writes a picture's line anew when it's sent again, without its forms)
  const { sum, ...rest } = list; list.pictures[p] = { type: "application/octet-stream", size: pic.size }; fs.writeFileSync(file, JSON.stringify({ ...rest, pictures: list.pictures, sum })); w.restartServer();
  const c = await w.device(); await sync(c); await unlock(c, ["own pw 12", "notes pw"]); await sync(c, 3); for (const n of [one, two]) assert.ok(await pictureSize(c, n)); assert.equal(await bookOpens(c, id), "%PDF-1.4");
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).pictures[p].forms.length, 2);
});
test("a backup with one book in two notes, put back on an empty account: both notes come back", async (t) => {
  const w = world(t), v = world(t), a = await w.device(), id = await addBook(a, null), root = path.resolve(import.meta.dirname, "..");
  const data = await a.run(async (D, [id, root]) => { D.S.addNote({ title: "Second name", body: D.S.noteById(id).body, type: "book", folder: null }); await D.L.settle(300); return (await (await import(`file://${root}/src/core/backup.js`)).makeBackup()).data; }, [id, root]);
  const put = (d) => d.run(async (D, [data, root]) => { const { added, same } = await (await import(`file://${root}/src/core/backup.js`)).putBack(JSON.parse(data)); return [added, same, D.S.liveNotes().map((n) => n.title).sort()]; }, [data, root]), b = await v.device();
  assert.deepEqual(await put(b), [2, 0, ["Book", "Second name"]]); assert.deepEqual(await put(b), [0, 2, ["Book", "Second name"]]);
});
test("a note the server has readable though its folder has a password by now: a device with that password locks it there", async (t) => {
  const w = world(t), a = await w.device(), f = await folder(a, "Shelf"), p = await picture(a), id = await write(a, f, `the words ![x](note-image:${p})`); await lock(a, f, "own", ["folder pw"]); await sync(a, 4);
  // (as two devices that change both at the same time can leave it)
  const at = (x) => path.join(w.data, w.files().find(([y]) => y.endsWith(x))[0]), list = JSON.parse(fs.readFileSync(at("index.json"), "utf8")), { sum: _, ...rest } = list;
  Object.assign(rest.notes[id], { enc: 0, lock: null, title: "A note", rev: rest.notes[id].rev + 1 }); fs.writeFileSync(at("index.json"), JSON.stringify(rest)); fs.writeFileSync(at(`${id}.md`), `the words ![x](note-image:${p})`); w.restartServer();
  await sync(a, 4); await a.run((D) => D.L.settle(300)); await sync(a, 2);
  assert.deepEqual(readable(w, "the words"), []);
  const c = await w.device(); await sync(c); await unlock(c, ["folder pw"]); assert.match((await words(c, id)).body, /^the words/); assert.ok(await pictureSize(c, id));
});
